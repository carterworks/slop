// Package noita is the hub side of the Noita game plugin. Its saves tier reads the player's save
// folder, which records what has been discovered and the language the game is set to, and the
// game's own data archive and translations, which name and draw what the saves refer to by id.
// Its live tier serves the run in progress, which the adapter, a Lua script the game runs itself
// as a mod, writes about once a second.
package noita

import (
	"embed"
	"log"
	"net/url"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"gbsp/core"
)

// client/dist is build output, so a fresh clone holds only its tracked .gitignore (hence all:).
//
//go:embed all:client/dist
var embedded embed.FS

var Game = core.Game{
	ID:         "noita",
	Name:       "Noita",
	Launchers:  core.Launchers{Steam: 881100},
	Client:     core.BuiltClient(embedded),
	NewReader:  func() core.Reader { return newReader(loadGameData) },
	StateFiles: live,
	Adapter:    adapter,
	Owner:      "Carter McBride",
	Checked:    core.Checked{Date: "2026-11-19", Build: "Steam build 17130612"},
	Tiers: core.Tiers{
		Live:  "The run in progress: wands, spells, perks, flasks and what is on offer.",
		Saves: "What you have discovered.",
	},
}

// loadRetry is how long a failure to read the game's data is remembered, so that every poll does
// not read the archive again.
var loadRetry = 10 * time.Second

type plugin struct {
	load func(install, lang string) (gameData, error)

	mu       sync.Mutex
	data     gameData
	dataKey  string
	failKey  string
	failedAt time.Time

	lastMu       sync.Mutex
	lastProgress map[string]progressDoc
}

func newReader(load func(install, lang string) (gameData, error)) core.Reader {
	p := &plugin{load: load, lastProgress: map[string]progressDoc{}}
	return core.Reader{Documents: map[string]core.Read{"progress": p.progress}}
}

// gameData returns the game's lists in lang, read again whenever the archive or translations
// change.
func (p *plugin) gameData(install, lang string) (gameData, error) {
	key, err := core.Fingerprint(map[string]string{
		"archive":      filepath.Join(install, filepath.FromSlash(archivePath)),
		"translations": filepath.Join(install, filepath.FromSlash(translationsPath)),
	}, install, lang)
	if err != nil {
		log.Printf("noita: %v", err)
		return gameData{}, core.Unavailable("Noita's data files were not found in its install folder.")
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	switch {
	case key == p.dataKey:
		return p.data, nil
	case key == p.failKey && time.Since(p.failedAt) < loadRetry:
		return gameData{}, core.Unavailable("Noita's data files could not be read.")
	}
	d, err := p.load(install, lang)
	if err != nil {
		log.Printf("noita: reading the game's data: %v", err)
		p.failKey, p.failedAt = key, time.Now()
		return gameData{}, core.Unavailable("Noita's data files could not be read.")
	}
	p.data, p.dataKey = d, key
	return d, nil
}

// save is the folder of the one save the game keeps progress in.
func save(profile string) string {
	return filepath.Join(profile, filepath.FromSlash(savesPath), "save00")
}

func folders(f core.Folders) error {
	switch {
	case f.Install == "":
		return core.Unavailable("Noita's install folder was not found.")
	case f.Profile == "":
		return core.Unavailable("Noita's profile folder was not found.")
	}
	return nil
}

type progressDoc struct {
	// Titles are the game's own words for the Progress screen's parts, in its language.
	Titles     map[string]string `json:"titles"`
	SpellTypes []spellType       `json:"spellTypes"`
	Spells     []progressSpell   `json:"spells"`
	Perks      []progressPerk    `json:"perks"`
	// Unlisted counts what the save records that the game's lists do not hold, such as a spell
	// a mod added, so that a client can say some are not shown.
	Unlisted unlisted `json:"unlisted"`
	// Unnamed counts entries of the game's lists left out because its translations do not name
	// them.
	Unnamed int `json:"unnamed"`
	// Updated is when the game last recorded a discovery.
	Updated time.Time `json:"updated,omitzero"`
}

type unlisted struct {
	Spells int `json:"spells"`
	Perks  int `json:"perks"`
}

type progressSpell struct {
	spell
	Discovered bool `json:"discovered"`
}

type progressPerk struct {
	perk
	Discovered bool `json:"discovered"`
}

// The game names a discovery's flag for the spell or perk's id, in lowercase.
const (
	spellFlag = "action_"
	perkFlag  = "perk_picked_"
)

func (p *plugin) progress(f core.Folders, _ url.Values) (any, error) {
	if err := folders(f); err != nil {
		return nil, err
	}
	d, err := p.gameData(f.Install, language(f.Profile))
	if err != nil {
		return nil, err
	}
	dir := save(f.Profile)
	set, updated, err := flags(dir)
	if err == nil {
		doc := joinProgress(d, set)
		doc.Updated = updated.UTC()
		p.lastMu.Lock()
		p.lastProgress[dir] = doc
		p.lastMu.Unlock()
		return doc, nil
	}
	log.Printf("noita: reading progress: %v", err)
	p.lastMu.Lock()
	defer p.lastMu.Unlock()
	if doc, ok := p.lastProgress[dir]; ok {
		return doc, nil
	}
	return nil, core.Unavailable("Noita's progress could not be read; the game may be writing it.")
}

func joinProgress(d gameData, set map[string]bool) progressDoc {
	doc := progressDoc{Titles: d.titles, SpellTypes: d.spellTypes, Unnamed: len(d.unnamed)}
	listed := map[string]bool{}
	for _, flag := range d.unnamed {
		listed[flag] = true
	}
	for _, s := range d.spells {
		flag := spellFlag + strings.ToLower(s.ID)
		listed[flag] = true
		doc.Spells = append(doc.Spells, progressSpell{s, set[flag]})
	}
	for _, k := range d.perks {
		flag := perkFlag + strings.ToLower(k.ID)
		listed[flag] = true
		doc.Perks = append(doc.Perks, progressPerk{k, set[flag]})
	}
	for flag := range set {
		switch {
		case listed[flag]:
		case strings.HasPrefix(flag, spellFlag):
			doc.Unlisted.Spells++
		case strings.HasPrefix(flag, perkFlag):
			doc.Unlisted.Perks++
		}
	}
	return doc
}
