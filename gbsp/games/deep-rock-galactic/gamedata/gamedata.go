// Package gamedata reads, from Deep Rock Galactic's packages, what names the identifiers in a
// player's save and the tables that turn its numbers into levels.
//
// It finds each kind of thing by the shape of its properties, not by where it is kept, so that
// an update that moves an asset does not lose it.
package gamedata

import (
	"bytes"
	"errors"
	"fmt"
	"path"
	"path/filepath"
	"slices"
	"strings"

	"gbsp/games/deep-rock-galactic/gvas"
	"gbsp/games/deep-rock-galactic/pak"
	"gbsp/games/deep-rock-galactic/uasset"
)

type Data struct {
	// Classes are the playable classes, in the game's order.
	Classes []Class
	// Unplayable are the characters a save keeps that are not classes, such as a drone.
	Unplayable map[gvas.Guid]bool
	// LevelXP is the XP each class level takes to finish, from level 1; the last level takes 0.
	LevelXP    []int
	Resources  map[gvas.Guid]Resource
	Seasons    map[gvas.Guid]Season
	SeasonXP   int
	Challenges map[gvas.Guid]Challenge
}

type Class struct {
	ID   gvas.Guid
	Name string
	// Object is the name of the class's asset, which a save names the last played class by.
	Object string
}

type Resource struct {
	Name     string
	Crafting bool
	// Color is the colour the game gives the resource, as #RRGGBB, or "".
	Color string
}

type Season struct {
	Name           string
	Number, Levels int
}

// Challenge is a season challenge: a text with {wins} and {stat1name}, {stat2name} … in it, and
// the names of the stats a challenge's variants pick from.
type Challenge struct {
	Text  string
	Stats []string
}

// Paks are the game's packages under its install folder, sorted. Packages of more than one
// project folder are refused.
func Paks(install string) ([]string, error) {
	paks, err := filepath.Glob(filepath.Join(install, "*", "Content", "Paks", "*.pak"))
	if err != nil || len(paks) == 0 {
		return nil, errors.New("no packages in the install folder")
	}
	project := filepath.Base(filepath.Dir(filepath.Dir(filepath.Dir(paks[0]))))
	for _, p := range paks {
		if filepath.Base(filepath.Dir(filepath.Dir(filepath.Dir(p)))) != project {
			return nil, errors.New("packages of more than one project")
		}
	}
	slices.Sort(paks)
	return paks, nil
}

// markers are the property names an asset this package reads holds one of; any other asset is
// passed over without being parsed.
var markers = [][]byte{[]byte("SaveGameID"), []byte("SavegameID"), []byte("CharacterXPLevels"), []byte("XPPerLevel")}

type loader struct {
	files   map[string]*pak.Pak
	project string
	tables  map[string]map[string]string
	data    Data
	heroes  []string
	ids     map[string]Class
	// dups are identifiers two assets of one kind claim, which name nothing for certain.
	dups map[gvas.Guid]bool
}

// Load reads paks, a later one's files winning over an earlier one's, calling progress with the
// share of files read so far.
func Load(paks []string, progress func(float64)) (Data, error) {
	l := &loader{files: map[string]*pak.Pak{}, tables: map[string]map[string]string{}, ids: map[string]Class{}, dups: map[gvas.Guid]bool{}}
	l.data = Data{Unplayable: map[gvas.Guid]bool{}, Resources: map[gvas.Guid]Resource{}, Seasons: map[gvas.Guid]Season{}, Challenges: map[gvas.Guid]Challenge{}}
	for _, name := range paks {
		p, err := pak.Open(name)
		if err != nil {
			return Data{}, err
		}
		defer p.Close()
		for _, f := range p.Files() {
			l.files[f] = p
		}
		l.project = filepath.Base(filepath.Dir(filepath.Dir(filepath.Dir(name))))
	}
	var assets []string
	for f := range l.files {
		if strings.HasSuffix(f, ".uasset") && strings.HasPrefix(f, l.project+"/") {
			assets = append(assets, f)
		}
	}
	slices.Sort(assets)
	for i, f := range assets {
		if i%500 == 0 && progress != nil {
			progress(float64(i) / float64(len(assets)))
		}
		if err := l.asset(f); err != nil {
			return Data{}, fmt.Errorf("%s: %w", f, err)
		}
	}
	return l.finish()
}

func (l *loader) read(name string) ([]byte, error) {
	p, ok := l.files[name]
	if !ok {
		return nil, fmt.Errorf("%s is not in the packages", name)
	}
	return p.Read(name)
}

func (l *loader) asset(name string) error {
	a, err := l.read(name)
	if err != nil {
		return err
	}
	if !slices.ContainsFunc(markers, func(m []byte) bool { return bytes.Contains(a, m) }) {
		return nil
	}
	e, err := l.read(strings.TrimSuffix(name, ".uasset") + ".uexp")
	if err != nil {
		return err
	}
	pkg, err := uasset.Read(a, e)
	if err != nil {
		return err
	}
	for i, ex := range pkg.Exports {
		ps, err := pkg.Properties(i, gvas.Options{})
		if err != nil {
			// Exports of classes this package does not read, such as a level's, can hold properties
			// it cannot parse. What a save names from one it would read stays unnamed.
			continue
		}
		if err := l.export(pkg, ex, ps); err != nil {
			return fmt.Errorf("%s: %w", ex.ObjectName, err)
		}
	}
	return nil
}

func guidOf(ps gvas.Properties, names ...string) (gvas.Guid, bool) {
	for _, n := range names {
		if v, ok := ps.Get(n); ok {
			if s, ok := v.(gvas.Struct); ok {
				if g, ok := s.Value.(gvas.Guid); ok {
					return g, true
				}
			}
		}
	}
	return gvas.Guid{}, false
}

func intOf(ps gvas.Properties, name string) (int, bool) {
	v, ok := ps.Get(name)
	if !ok {
		return 0, false
	}
	n, ok := v.(gvas.Int)
	return int(n), ok
}

func (l *loader) export(pkg uasset.Package, ex uasset.Export, ps gvas.Properties) error {
	id, hasID := guidOf(ps, "SaveGameID")
	resourceID, isResource := guidOf(ps, "SavegameID")
	_, isSettings := ps.Get("PlayerCharacterIDs")
	_, hasLevels := ps.Get("CharacterXPLevels")
	switch {
	case isSettings && hasLevels:
		return l.settings(pkg, ps)
	case isResource:
		l.resource(resourceID, ps)
		return nil
	case !hasID:
		if xp, ok := intOf(ps, "XPPerLevel"); ok {
			if _, ok := ps.Get("CurrentSeasonIndex"); ok {
				if l.data.SeasonXP != 0 {
					return errors.New("the season settings are there twice")
				}
				l.data.SeasonXP = xp
			}
		}
		return nil
	}
	if v, ok := ps.Get("AssetName"); ok {
		if name, ok := v.(gvas.Name); ok {
			if _, dup := l.ids[ex.ObjectName]; dup {
				return fmt.Errorf("two classes are called %s", ex.ObjectName)
			}
			l.ids[ex.ObjectName] = Class{ID: id, Name: string(name), Object: ex.ObjectName}
		}
		return nil
	}
	if v, ok := ps.Get("SeasonName"); ok {
		name, err := l.text(v)
		if err != nil {
			return nil
		}
		number, _ := intOf(ps, "SeasonNumber")
		s := Season{Name: name, Number: number}
		if v, ok := ps.Get("Levels"); ok {
			if a, ok := v.(gvas.Array); ok {
				s.Levels = len(a.Items)
			}
		}
		if s.Levels > 0 {
			put(l.data.Seasons, l.dups, id, s)
		}
		return nil
	}
	if v, ok := ps.Get("ChallengeText"); ok {
		text, err := l.text(v)
		if err != nil {
			return nil
		}
		c := Challenge{Text: text}
		if v, ok := ps.Get("TrackedStats"); ok {
			a, ok := v.(gvas.Array)
			if !ok {
				return errors.New("its tracked stats are not a list")
			}
			for _, it := range a.Items {
				s, _ := it.(gvas.Struct)
				fields, _ := s.Value.(gvas.Properties)
				name, ok := fields.Get("Name")
				if !ok {
					return errors.New("a tracked stat has no name")
				}
				n, err := l.text(name)
				if err != nil {
					return nil
				}
				c.Stats = append(c.Stats, n)
			}
		}
		put(l.data.Challenges, l.dups, id, c)
	}
	return nil
}

func (l *loader) settings(pkg uasset.Package, ps gvas.Properties) error {
	if l.heroes != nil {
		return errors.New("the class settings are there twice")
	}
	v, _ := ps.Get("CharacterXPLevels")
	levels, ok := v.(gvas.Array)
	if !ok || levels.Inner != "IntProperty" {
		return errors.New("the class levels are not a list of numbers")
	}
	for _, it := range levels.Items {
		l.data.LevelXP = append(l.data.LevelXP, int(it.(gvas.Int)))
	}
	v, _ = ps.Get("PlayerCharacterIDs")
	ids, ok := v.(gvas.Array)
	if !ok {
		return errors.New("the classes are not a list")
	}
	l.heroes = []string{}
	for _, it := range ids.Items {
		i, ok := it.(gvas.PackageIndex)
		if !ok || i >= 0 || -int64(i) > int64(len(pkg.Imports)) {
			return errors.New("a class is not an imported asset")
		}
		l.heroes = append(l.heroes, pkg.Imports[-i-1].ObjectName)
	}
	return nil
}

// text reads a text property: its source text, or its entry in a string table.
func (l *loader) text(v gvas.Value) (string, error) {
	t, ok := v.(gvas.Text)
	if !ok {
		return "", fmt.Errorf("a %s where a text was expected", v.Type())
	}
	switch t.History {
	case -1:
		if t.Invariant == nil {
			return "", nil
		}
		return *t.Invariant, nil
	case 0:
		return t.Source, nil
	case 11:
		entries, err := l.table(t.Table)
		if err != nil {
			return "", err
		}
		s, ok := entries[t.Key]
		if !ok {
			return "", fmt.Errorf("no entry %s in the string table %s", t.Key, t.Table)
		}
		return s, nil
	}
	return "", fmt.Errorf("a text of kind %d", t.History)
}

// table reads a string table by its object path, such as /Game/Text/Words.Words, kept in the
// project's Content folder.
func (l *loader) table(object string) (map[string]string, error) {
	if t, ok := l.tables[object]; ok {
		return t, nil
	}
	pkgPath, _, _ := strings.Cut(object, ".")
	rest, ok := strings.CutPrefix(pkgPath, "/Game/")
	if !ok || strings.Contains(rest, "..") {
		return nil, fmt.Errorf("a string table outside the game: %s", object)
	}
	file := path.Join(l.project, "Content", rest)
	a, err := l.read(file + ".uasset")
	if err != nil {
		return nil, err
	}
	e, err := l.read(file + ".uexp")
	if err != nil {
		return nil, err
	}
	pkg, err := uasset.Read(a, e)
	if err != nil {
		return nil, err
	}
	for i, ex := range pkg.Exports {
		if ex.Class == "StringTable" {
			t, err := pkg.StringTable(i)
			if err != nil {
				return nil, err
			}
			l.tables[object] = t
			return t, nil
		}
	}
	return nil, fmt.Errorf("%s holds no string table", object)
}

func (l *loader) finish() (Data, error) {
	switch {
	case l.heroes == nil:
		return Data{}, errors.New("no class settings")
	case len(l.data.LevelXP) == 0:
		return Data{}, errors.New("no class levels")
	}
	for _, object := range l.heroes {
		c, ok := l.ids[object]
		if !ok {
			return Data{}, fmt.Errorf("the class %s was not found", object)
		}
		l.data.Classes = append(l.data.Classes, c)
	}
	for id := range l.dups {
		delete(l.data.Resources, id)
		delete(l.data.Seasons, id)
		delete(l.data.Challenges, id)
	}
	for object, c := range l.ids {
		if !slices.Contains(l.heroes, object) {
			l.data.Unplayable[c.ID] = true
		}
	}
	return l.data, nil
}

// resource keeps a resource the game names; one whose title cannot be read stays unnamed.
func (l *loader) resource(id gvas.Guid, ps gvas.Properties) {
	title, ok := ps.Get("Title")
	if !ok {
		return
	}
	name, err := l.text(title)
	if err != nil {
		return
	}
	r := Resource{Name: name}
	if v, ok := ps.Get("IsCraftingMaterial"); ok {
		r.Crafting = v == gvas.Bool(true)
	}
	if v, ok := ps.Get("Color"); ok {
		if s, ok := v.(gvas.Struct); ok {
			if c, ok := s.Value.(gvas.Color); ok {
				r.Color = fmt.Sprintf("#%02X%02X%02X", c.R, c.G, c.B)
			}
		}
	}
	put(l.data.Resources, l.dups, id, r)
}

func put[V any](m map[gvas.Guid]V, dups map[gvas.Guid]bool, id gvas.Guid, v V) {
	if _, ok := m[id]; ok {
		dups[id] = true
	}
	m[id] = v
}
