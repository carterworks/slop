package noita

import (
	"bytes"
	"cmp"
	"encoding/base64"
	"errors"
	"fmt"
	"image/png"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"gbsp/games/noita/luatable"
	"gbsp/games/noita/wak"
)

// gameData is what the game's own data files say exists, in the player's language. It holds no
// state of a player's: progress and runs are joined with it.
type gameData struct {
	titles     map[string]string
	spellTypes []spellType
	spells     []spell
	perks      []perk
	// unnamed holds the flags of entries of the game's lists that its translations do not name,
	// which are left out.
	unnamed []string
}

type spellType struct {
	Name  string `json:"name"`
	Frame string `json:"frame,omitempty"`
}

type spell struct {
	// ID is the game's, as the adapter's state names a spell.
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Icon        string `json:"icon,omitempty"`
	Type        int    `json:"type"`
}

type perk struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Icon        string `json:"icon,omitempty"`
}

const (
	archivePath      = "data/data.wak"
	translationsPath = "data/translations/common.csv"
	spellsScript     = "data/scripts/gun/gun_actions.lua"
	spellTypesScript = "data/scripts/gun/gun_enums.lua"
	perksScript      = "data/scripts/perks/perk_list.lua"
)

// The limits on what is read from the game's data, which a damaged archive or a mod could make as
// large as it liked, each a few times what the game's own data needs.
const (
	maxScript       = 2 << 20
	maxTranslations = 8 << 20
	maxIcon         = 64 << 10
	maxIcons        = 4 << 20
	// maxIconSide bounds an icon's width and height in pixels.
	maxIconSide = 64
)

// source reads a game data file from the archive, or loose under the install folder's data
// folder, where the game keeps its translations.
type source struct {
	install string
	archive *wak.Archive
	// iconBytes counts the icons read so far, against maxIcons.
	iconBytes int64
}

func (s *source) readUpTo(name string, limit int64) ([]byte, error) {
	if size, ok := s.archive.Size(name); ok && size > limit {
		return nil, fmt.Errorf("%s is too large", name)
	}
	data, err := s.archive.ReadFile(name)
	if !errors.Is(err, fs.ErrNotExist) {
		return data, err
	}
	if !fs.ValidPath(name) || strings.ContainsAny(name, `\:`) {
		return nil, fmt.Errorf("%q: %w", name, fs.ErrNotExist)
	}
	f, err := os.Open(filepath.Join(s.install, filepath.FromSlash(name)))
	if err != nil {
		return nil, err
	}
	defer f.Close()
	data, err = io.ReadAll(io.LimitReader(f, limit+1))
	if err == nil && int64(len(data)) > limit {
		err = fmt.Errorf("%s is too large", name)
	}
	return data, err
}

// icon returns the PNG at name as a data URL, or "" when there is no such PNG within the limits.
func (s *source) icon(name string) string {
	if s.iconBytes > maxIcons {
		return ""
	}
	data, err := s.readUpTo(name, maxIcon)
	if err != nil {
		return ""
	}
	header, err := png.DecodeConfig(bytes.NewReader(data))
	if err != nil || header.Width < 1 || header.Height < 1 || header.Width > maxIconSide || header.Height > maxIconSide {
		return ""
	}
	s.iconBytes += int64(len(data))
	return "data:image/png;base64," + base64.StdEncoding.EncodeToString(data)
}

// loadGameData reads the lists of spells and perks from the game in install. The ids are
// the game's own, as its saves name them.
func loadGameData(install, lang string) (gameData, error) {
	archive, err := wak.Open(filepath.Join(install, filepath.FromSlash(archivePath)))
	if err != nil {
		return gameData{}, err
	}
	defer archive.Close()
	src := &source{install: install, archive: archive}
	csv, err := src.readUpTo(translationsPath, maxTranslations)
	if err != nil {
		return gameData{}, err
	}
	tr, err := parseTranslations(csv, lang)
	if err != nil {
		return gameData{}, fmt.Errorf("%s: %w", translationsPath, err)
	}

	d := gameData{titles: map[string]string{}}
	for name, key := range map[string]string{
		"progress": "menu_progress", "spells": "progress_actions", "perks": "progress_perks",
	} {
		if text, ok := tr[key]; ok {
			d.titles[name] = text
		}
	}
	if d.spellTypes, d.spells, err = loadSpells(src, tr, &d.unnamed); err != nil {
		return gameData{}, err
	}
	if d.perks, err = loadPerks(src, tr, &d.unnamed); err != nil {
		return gameData{}, err
	}
	if src.iconBytes > maxIcons {
		return gameData{}, fmt.Errorf("the icons come to %d bytes, more than %d", src.iconBytes, maxIcons)
	}
	return d, nil
}

func records(src *source, script, global string) ([]luatable.Record, error) {
	data, err := src.readUpTo(script, maxScript)
	if err != nil {
		return nil, err
	}
	rs, err := luatable.Records(data, global)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", script, err)
	}
	return rs, nil
}

// typePrefix starts the name of each spell type's constant; the rest of the name, lowercased,
// names the type's frame image and, without underscores, its translation key.
const typePrefix = "ACTION_TYPE_"

func loadSpells(src *source, tr translations, unnamed *[]string) ([]spellType, []spell, error) {
	enums, err := src.readUpTo(spellTypesScript, maxScript)
	if err != nil {
		return nil, nil, err
	}
	values, err := luatable.Numbers(enums)
	if err != nil {
		return nil, nil, fmt.Errorf("%s: %w", spellTypesScript, err)
	}
	var constants []string
	for c := range values {
		if strings.HasPrefix(c, typePrefix) {
			constants = append(constants, c)
		}
	}
	slices.SortFunc(constants, func(a, b string) int { return cmp.Compare(values[a], values[b]) })
	types := make([]spellType, len(constants))
	typeOf := map[string]int{}
	for i, c := range constants {
		suffix := strings.ToLower(strings.TrimPrefix(c, typePrefix))
		name, _ := tr.text("$inventory_actiontype_" + strings.ReplaceAll(suffix, "_", ""))
		types[i] = spellType{Name: name, Frame: src.icon("data/ui_gfx/inventory/item_bg_" + suffix + ".png")}
		typeOf[c] = i
	}

	rs, err := records(src, spellsScript, "actions")
	if err != nil {
		return nil, nil, err
	}
	var spells []spell
	for _, r := range rs {
		id := r.Strings["id"]
		t, typed := typeOf[r.Names["type"]]
		if id == "" || !typed {
			return nil, nil, fmt.Errorf("%s: a spell has no id or no known type: %v", spellsScript, r.Strings["id"])
		}
		name, ok := tr.text(r.Strings["name"])
		if !ok {
			*unnamed = append(*unnamed, spellFlag+strings.ToLower(id))
			continue
		}
		desc, _ := tr.text(r.Strings["description"])
		spells = append(spells, spell{ID: id, Name: name, Description: desc, Icon: src.icon(r.Strings["sprite"]), Type: t})
	}
	return types, spells, nil
}

func loadPerks(src *source, tr translations, unnamed *[]string) ([]perk, error) {
	rs, err := records(src, perksScript, "perk_list")
	if err != nil {
		return nil, err
	}
	var perks []perk
	for _, r := range rs {
		id := r.Strings["id"]
		if id == "" {
			return nil, fmt.Errorf("%s: a perk has no id", perksScript)
		}
		name, ok := tr.text(r.Strings["ui_name"])
		if !ok {
			*unnamed = append(*unnamed, perkFlag+strings.ToLower(id))
			continue
		}
		desc, _ := tr.text(r.Strings["ui_description"])
		perks = append(perks, perk{ID: id, Name: name, Description: desc, Icon: src.icon(r.Strings["ui_icon"])})
	}
	return perks, nil
}
