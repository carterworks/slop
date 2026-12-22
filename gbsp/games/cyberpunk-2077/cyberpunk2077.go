// Package cyberpunk2077 is the hub side of the Cyberpunk 2077 game plugin. Its saves tier reads
// the player's save folders and game settings, and the game's own archives and TweakDB. Its live
// tier is the state file of the adapter, a Lua script that Cyber Engine Tweaks runs in the game,
// which writes where V is, what V is tracking and the player's waypoint about once a second.
package cyberpunk2077

import (
	"cmp"
	"embed"
	"errors"
	"hash/maphash"
	"io/fs"
	"log"
	"net/url"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"gbsp/core"
	"gbsp/games/cyberpunk-2077/citymap"
	"gbsp/games/cyberpunk-2077/journal"
	"gbsp/games/cyberpunk-2077/perks"
	"gbsp/games/cyberpunk-2077/questlog"
	"gbsp/games/cyberpunk-2077/save"
)

// client/dist is build output, so a fresh clone holds only its tracked .gitignore (hence all:).
//
//go:embed all:client/dist
var embedded embed.FS

var Game = core.Game{
	ID:         "cyberpunk-2077",
	Name:       "Cyberpunk 2077",
	Launchers:  core.Launchers{Steam: 1091500, GOG: 1423049311},
	Client:     core.BuiltClient(embedded),
	StateFiles: live,
	Adapter:    adapter,
	NewReader: func() core.Reader {
		return newReader(journal.Load, journal.Resolve, citymap.Get, citymap.Building, func(install, lang string) (perks.Tables, error) {
			return perks.Load(install, lang, journal.Resolve)
		})
	},
	Tiers: core.Tiers{
		Saves: "The journal, V's build with perk trees, and a map of where you saved.",
		Live:  "Where V is on the map now, the tracked objective and how far it is.",
	},
	Owner:   "Carter McBride",
	Checked: core.Checked{Date: "2026-11-19", Build: "Steam build 26161058"},
}

const savesPath = "Saved Games/CD Projekt Red/Cyberpunk 2077"

// tableMaxAge is how long the names table is trusted, so that a game update or a new mod shows
// up without a restart. Reloading is cheap while the archives are unchanged: the table has a disk
// cache.
var tableMaxAge = time.Minute

// loadRetry is how long a failed load is remembered, so that waiting and following requests do not
// each re-read the archives.
var loadRetry = 5 * time.Second

// cityMaxAge is how long tile requests trust the map they last saw, because citymap.Get re-stats
// every archive.
var cityMaxAge = 5 * time.Second

type plugin struct {
	load     func(install, lang string) (journal.Table, error)
	resolve  func(install, lang string, keys []string) (map[string]journal.Text, error)
	city     func(install string) (citymap.Map, error)
	progress func() (float64, bool)
	tables   func(install, lang string) (perks.Tables, error)

	// places is apart from mu so that a summary never waits for the names table to load.
	placesMu      sync.Mutex
	places        map[string]journal.Text
	placesAsked   []string
	placesInstall string
	placesUntil   time.Time
	placesFailed  bool

	cityMu      sync.Mutex
	cityMap     citymap.Map
	cityInstall string
	cityAt      time.Time

	charactersMu sync.Mutex
	characters   map[logKey]save.Character

	// tablesMu is held while the perk tables load, so that waiting requests share one load.
	tablesMu      sync.Mutex
	perkTables    perks.Tables
	tablesErr     error
	tablesInstall string
	tablesLang    string
	tablesUntil   time.Time

	mu            sync.Mutex
	table         journal.Table
	install       string
	loadedAt      time.Time
	loadErr       error
	failedInstall string
	retryAt       time.Time
	tableID       uint64
	// logs holds what the table with tableID built.
	logs map[logKey]questlog.Log
}

type logKey struct {
	dir  string
	time time.Time
	male bool
}

func keyOf(s save.Save) logKey { return logKey{s.Dir, s.Time, maleVoiced(s)} }

// maleVoiced picks the wording by V's voice, brainGender, rather than bodyGender: the variants
// differ in how others address V, which the game ties to the voice.
func maleVoiced(s save.Save) bool { return s.BrainGender == "Male" }

func newReader(
	load func(install, lang string) (journal.Table, error),
	resolve func(install, lang string, keys []string) (map[string]journal.Text, error),
	city func(install string) (citymap.Map, error), progress func() (float64, bool),
	tables func(install, lang string) (perks.Tables, error),
) core.Reader {
	p := &plugin{
		load: load, resolve: resolve, city: city, progress: progress, tables: tables,
		logs: map[logKey]questlog.Log{}, characters: map[logKey]save.Character{},
	}
	return core.Reader{
		Documents: map[string]core.Read{"playthroughs": p.playthroughs, "quests": p.quests, "character": p.character, "map": p.mapInfo},
		Tiles:     p.tiles,
	}
}

type position struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
	Z float64 `json:"z"`
}

type saveSummary struct {
	Folder     string    `json:"folder"`
	Time       time.Time `json:"time"`
	Level      float64   `json:"level"`
	StreetCred float64   `json:"streetCred"`
	LifePath   string    `json:"lifePath"`
	Difficulty string    `json:"difficulty"`
	PlayTime   float64   `json:"playTime"`
	Position   position  `json:"position"`
	Location   string    `json:"location,omitempty"`
}

func summarize(s save.Save, places map[string]journal.Text) saveSummary {
	place := places[s.LocationName]
	location := place.Female
	if maleVoiced(s) && place.Male != "" {
		location = place.Male
	}
	return saveSummary{
		Folder:     filepath.Base(s.Dir),
		Time:       s.Time.UTC(),
		Level:      s.Level,
		StreetCred: s.StreetCred,
		LifePath:   s.LifePath,
		Difficulty: s.Difficulty,
		PlayTime:   s.PlayTime,
		Position:   position(s.PlayerPosition),
		Location:   location,
	}
}

// placeNames names the places the saves were made at, as far as it can: a place it cannot name
// costs only its summary's location. The answer is trusted, like the names table, for tableMaxAge
// unless a save names a place not asked for yet.
func (p *plugin) placeNames(f core.Folders, saves []save.Save) map[string]journal.Text {
	if f.Install == "" {
		return nil
	}
	var keys []string
	for _, s := range saves {
		if s.LocationName != "" && !slices.Contains(keys, s.LocationName) {
			keys = append(keys, s.LocationName)
		}
	}
	p.placesMu.Lock()
	defer p.placesMu.Unlock()
	asked := !slices.ContainsFunc(keys, func(k string) bool { return !slices.Contains(p.placesAsked, k) })
	if p.placesInstall == f.Install && time.Now().Before(p.placesUntil) && (asked || p.placesFailed) {
		return p.places
	}
	if p.placesInstall != f.Install {
		p.places, p.placesAsked = nil, nil
	}
	p.placesInstall = f.Install
	got, err := p.resolve(f.Install, journal.Language(f.Profile), keys)
	if err != nil {
		log.Printf("cyberpunk-2077: places: %v", err)
		p.placesFailed, p.placesUntil = true, time.Now().Add(loadRetry)
		return p.places
	}
	p.places, p.placesAsked = got, keys
	p.placesFailed, p.placesUntil = false, time.Now().Add(tableMaxAge)
	return got
}

// writing is a save that cannot be read right now: the game overwrites its save folders in place.
type writing struct{ error }

func (e writing) Unwrap() error { return e.error }

func beingWritten(message string) error { return writing{core.Unavailable(message)} }

func listSaves(f core.Folders) ([]save.Save, []save.Skipped, error) {
	if f.Profile == "" {
		return nil, nil, core.Unavailable("the game's profile folder was not found")
	}
	saves, skipped, err := save.List(filepath.Join(f.Profile, savesPath))
	// The game makes its saves folder with its first save.
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil, nil
	}
	if err != nil {
		log.Printf("cyberpunk-2077: saves: %v", err)
		return nil, nil, core.Unavailable("cannot read the saves folder")
	}
	return saves, skipped, nil
}

func (p *plugin) playthroughs(f core.Folders, _ url.Values) (any, error) {
	saves, skipped, err := listSaves(f)
	if err != nil {
		return nil, err
	}
	type playthrough struct {
		ID    string        `json:"id"`
		Saves []saveSummary `json:"saves"`
	}
	places := p.placeNames(f, saves)
	groups := []playthrough{}
	for _, g := range save.Playthroughs(saves) {
		out := playthrough{ID: g.ID}
		for _, s := range g.Saves {
			out.Saves = append(out.Saves, summarize(s, places))
		}
		groups = append(groups, out)
	}
	return map[string]any{"playthroughs": groups, "skipped": len(skipped)}, nil
}

func (p *plugin) quests(f core.Folders, query url.Values) (any, error) {
	chosen, saves, log, err := chooseSave(f, query, func(s save.Save, listed []save.Save) (questlog.Log, error) {
		return p.questLog(f, s, listed)
	})
	if err != nil {
		return nil, err
	}
	return map[string]any{"save": summarize(chosen, p.placeNames(f, saves)), "quests": log}, nil
}

// chooseSave reads the save the query names or, with none named, the newest save that read can
// read: the newest may be one the game is writing.
func chooseSave[T any](f core.Folders, query url.Values, read func(s save.Save, listed []save.Save) (T, error)) (save.Save, []save.Save, T, error) {
	var none T
	saves, _, err := listSaves(f)
	if err != nil {
		return save.Save{}, nil, none, err
	}
	if len(saves) == 0 {
		return save.Save{}, nil, none, core.NotFound("no saves")
	}
	candidates := saves
	if name := query.Get("save"); name != "" {
		i := indexOfFolder(saves, name)
		if i < 0 {
			return save.Save{}, nil, none, core.NotFound("no such save")
		}
		candidates = saves[i : i+1]
	}
	for _, chosen := range candidates {
		got, err := read(chosen, saves)
		if errors.As(err, new(writing)) && len(candidates) > 1 {
			continue
		}
		if err != nil {
			return save.Save{}, nil, none, err
		}
		return chosen, saves, got, nil
	}
	return save.Save{}, nil, none, beingWritten("no save can be read: every save is being written")
}

func indexOfFolder(saves []save.Save, name string) int {
	for i, s := range saves {
		if filepath.Base(s.Dir) == name {
			return i
		}
	}
	return -1
}

// questLog holds p.mu throughout so that concurrent requests wait for one load and one parse
// instead of repeating them.
func (p *plugin) questLog(f core.Folders, s save.Save, listed []save.Save) (questlog.Log, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if err := p.refreshTable(f); err != nil {
		return questlog.Log{}, err
	}
	forgetUnlisted(p.logs, listed)
	key := keyOf(s)
	if log, ok := p.logs[key]; ok {
		return log, nil
	}
	j, err := s.Journal()
	if err != nil {
		return questlog.Log{}, beingWritten(filepath.Base(s.Dir) + " is being written")
	}
	log := questlog.Build(j, p.table, key.male)
	p.logs[key] = log
	return log, nil
}

// forgetUnlisted bounds a cache by what is on disk: a save that was deleted or overwritten in place
// gets a new key, and the old one would otherwise stay for as long as the process runs.
func forgetUnlisted[V any](cache map[logKey]V, listed []save.Save) {
	for key := range cache {
		if !slices.ContainsFunc(listed, func(s save.Save) bool { return key == keyOf(s) }) {
			delete(cache, key)
		}
	}
}

type character struct {
	Level           int     `json:"level"`
	StreetCred      int     `json:"streetCred"`
	AttributePoints int     `json:"attributePoints"`
	PerkPoints      int     `json:"perkPoints"`
	Skills          []skill `json:"skills"`
	Perks           []perk  `json:"perks"`
	// Trees is null when the game's tables cannot be read, and TreesUnavailable says why.
	Trees            []tree `json:"trees"`
	TreesUnavailable string `json:"treesUnavailable,omitempty"`
}

type skill struct {
	ID                string `json:"id"`
	Name              string `json:"name,omitempty"`
	Level             int    `json:"level"`
	Experience        int    `json:"experience"`
	ExperienceForNext int    `json:"experienceForNext,omitempty"`
}

type perk struct {
	ID   string `json:"id"`
	Rank int    `json:"rank"`
}

type tree struct {
	Attribute   string `json:"attribute"`
	Name        string `json:"name"`
	Description string `json:"description"`
	Level       int    `json:"level"`
	MaxLevel    int    `json:"maxLevel"`
	Tiers       []tier `json:"tiers"`
}

type tier struct {
	Requires int        `json:"requires"`
	Name     string     `json:"name,omitempty"`
	Perks    []treePerk `json:"perks"`
}

type treePerk struct {
	ID       string     `json:"id"`
	Name     string     `json:"name"`
	Rank     int        `json:"rank"`
	MaxRank  int        `json:"maxRank"`
	Large    bool       `json:"large"`
	Requires []string   `json:"requires"`
	Levels   []perkRank `json:"levels"`
}

type perkRank struct {
	Description string `json:"description"`
}

func (p *plugin) character(f core.Folders, query url.Values) (any, error) {
	chosen, saves, got, err := chooseSave(f, query, p.build)
	if err != nil {
		return nil, err
	}
	c := characterOf(got)
	if t, err := p.tablesOf(f); err != nil {
		c.TreesUnavailable = err.Error()
	} else if joined, fits := withTables(c, got, t, maleVoiced(chosen)); fits {
		c = joined
	} else {
		c.TreesUnavailable = "this save's perks do not fit the game's perk tables"
	}
	return map[string]any{"save": summarize(chosen, p.placeNames(f, saves)), "character": c}, nil
}

// build holds charactersMu throughout so that concurrent requests read a save once.
func (p *plugin) build(s save.Save, listed []save.Save) (save.Character, error) {
	p.charactersMu.Lock()
	defer p.charactersMu.Unlock()
	forgetUnlisted(p.characters, listed)
	key := keyOf(s)
	if c, ok := p.characters[key]; ok {
		return c, nil
	}
	got, err := s.Character()
	if errors.Is(err, save.ErrNoBuild) {
		log.Printf("cyberpunk-2077: %s: %v", filepath.Base(s.Dir), err)
		return save.Character{}, core.Unavailable("V's build cannot be read from " + filepath.Base(s.Dir))
	}
	if err != nil {
		return save.Character{}, beingWritten(filepath.Base(s.Dir) + " is being written")
	}
	p.characters[key] = got
	return got, nil
}

func characterOf(c save.Character) character {
	out := character{
		Level: c.Level, StreetCred: c.StreetCred, AttributePoints: c.AttributePoints, PerkPoints: c.PerkPoints,
		Skills: []skill{}, Perks: []perk{},
	}
	for _, s := range c.Skills {
		out.Skills = append(out.Skills, skill{ID: s.ID, Level: s.Level, Experience: s.Experience, ExperienceForNext: s.ExperienceForNext})
	}
	for _, k := range c.Perks {
		out.Perks = append(out.Perks, perk(k))
	}
	return out
}

// withTables names the save's unnamed perk and skill, keeps and names only the current skills, and
// adds the trees of the attributes the save holds, in the tables' order. It reports false when the
// trees do not hold every perk V owns at the rank V has: a save from another version of the game,
// whose trees would show V's build wrongly.
func withTables(c character, s save.Character, t perks.Tables, male bool) (character, bool) {
	text := func(tx journal.Text) string {
		if male && tx.Male != "" {
			return tx.Male
		}
		return tx.Female
	}
	ranks, placed := map[string]int{}, 0
	c.Perks = slices.Clone(c.Perks)
	for i := range c.Perks {
		c.Perks[i].ID = cmp.Or(c.Perks[i].ID, t.FirstPerk)
		ranks[c.Perks[i].ID] = c.Perks[i].Rank
	}
	skills := []skill{}
	for _, k := range c.Skills {
		k.ID = cmp.Or(k.ID, t.FirstSkill)
		if i := slices.IndexFunc(t.Skills, func(s perks.Skill) bool { return s.ID == k.ID }); i >= 0 {
			k.Name = text(t.Skills[i].Name)
			skills = append(skills, k)
		}
	}
	c.Skills = skills
	c.Trees = []tree{}
	for _, pt := range t.Trees {
		level, held := s.Attributes[pt.Attribute]
		if !held {
			continue
		}
		out := tree{Attribute: pt.Attribute, Name: text(pt.Name), Description: text(pt.Description), Level: level, MaxLevel: pt.Max, Tiers: []tier{}}
		for _, pr := range pt.Tiers {
			ti := tier{Requires: pr.Requires, Name: text(pr.Name), Perks: []treePerk{}}
			for _, k := range pr.Perks {
				tp := treePerk{
					ID: k.ID, Name: text(k.Name), Rank: ranks[k.ID], MaxRank: len(k.Levels), Large: k.Large,
					Requires: append([]string{}, k.Requires...), Levels: []perkRank{},
				}
				for _, l := range k.Levels {
					tp.Levels = append(tp.Levels, perkRank{text(l)})
				}
				if tp.Rank > tp.MaxRank {
					return character{}, false
				}
				if tp.Rank > 0 {
					placed++
				}
				ti.Perks = append(ti.Perks, tp)
			}
			out.Tiers = append(out.Tiers, ti)
		}
		c.Trees = append(c.Trees, out)
	}
	return c, placed == len(ranks)
}

// tablesOf returns the perk tables, trusted like the names table for tableMaxAge. A failed reload
// keeps serving the tables it has; a failed first load is remembered for loadRetry. Its errors
// are the sentences the document carries.
func (p *plugin) tablesOf(f core.Folders) (perks.Tables, error) {
	if f.Install == "" {
		return perks.Tables{}, errors.New("the game's install folder was not found")
	}
	lang := journal.Language(f.Profile)
	p.tablesMu.Lock()
	defer p.tablesMu.Unlock()
	same := p.tablesInstall == f.Install && p.tablesLang == lang
	if same && time.Now().Before(p.tablesUntil) {
		return p.perkTables, p.tablesErr
	}
	t, err := p.tables(f.Install, lang)
	if err != nil {
		// The error can hold the install path, which stays on the hub.
		log.Printf("cyberpunk-2077: perk tables: %v", err)
		p.tablesUntil = time.Now().Add(loadRetry)
		if !same || p.tablesErr != nil {
			p.perkTables, p.tablesErr = perks.Tables{}, errors.New("the game's perk tables could not be read")
			p.tablesInstall, p.tablesLang = f.Install, lang
		}
		return p.perkTables, p.tablesErr
	}
	p.perkTables, p.tablesErr = t, nil
	p.tablesInstall, p.tablesLang, p.tablesUntil = f.Install, lang, time.Now().Add(tableMaxAge)
	return t, nil
}

var fingerprintSeed = maphash.MakeSeed()

// fingerprint is order-independent because journal.Load returns a fresh map and exposes no key. A
// different table whose entries sum to the same 64-bit hash would go unnoticed.
func fingerprint(t journal.Table) uint64 {
	var sum uint64
	for hash, e := range t {
		sum += maphash.Comparable(fingerprintSeed, struct {
			Hash  uint32
			Entry journal.Entry
		}{hash, e})
	}
	return sum
}

// refreshTable must be called with p.mu held. A failed reload keeps serving the table it has.
func (p *plugin) refreshTable(f core.Folders) error {
	if f.Install == "" {
		return core.Unavailable("the game's install folder was not found")
	}
	if p.loadErr != nil && p.failedInstall == f.Install && time.Now().Before(p.retryAt) {
		return p.loadErr
	}
	if p.table != nil && p.install == f.Install && time.Since(p.loadedAt) < tableMaxAge {
		return nil
	}
	table, err := p.load(f.Install, journal.Language(f.Profile))
	if err != nil {
		if p.table != nil && p.install == f.Install {
			p.loadedAt = time.Now()
			return nil
		}
		log.Printf("cyberpunk-2077: archives: %v", err)
		p.loadErr = core.Unavailable("cannot read the game's archives")
		p.failedInstall, p.retryAt = f.Install, time.Now().Add(loadRetry)
		return p.loadErr
	}
	p.table, p.install, p.loadedAt = table, f.Install, time.Now()
	p.loadErr = nil
	if id := fingerprint(table); id != p.tableID {
		p.tableID = id
		clear(p.logs)
	}
	return nil
}

func (p *plugin) mapInfo(f core.Folders, _ url.Values) (any, error) {
	if f.Install == "" {
		return nil, core.Unavailable("the game's install folder was not found")
	}
	m, err := p.lookUpMap(f.Install, 0)
	switch {
	case err == nil:
		return m.Info, nil
	case errors.Is(err, citymap.ErrBuilding):
		progress, _ := p.progress()
		return nil, core.Building(progress)
	default:
		// The error can hold the install path, which stays on the hub.
		log.Printf("cyberpunk-2077: map: %v", err)
		return nil, core.Unavailable("the map could not be built")
	}
}

// lookUpMap returns the map last seen for the install unless it is older than maxAge.
func (p *plugin) lookUpMap(install string, maxAge time.Duration) (citymap.Map, error) {
	p.cityMu.Lock()
	defer p.cityMu.Unlock()
	if p.cityInstall == install && p.cityMap.Version != "" && time.Since(p.cityAt) < maxAge {
		return p.cityMap, nil
	}
	m, err := p.city(install)
	if err != nil {
		return citymap.Map{}, err
	}
	p.cityMap, p.cityInstall, p.cityAt = m, install, time.Now()
	return m, nil
}

func (p *plugin) tiles(f core.Folders, version string) string {
	if f.Install == "" {
		return ""
	}
	m, err := p.lookUpMap(f.Install, cityMaxAge)
	if err != nil {
		return ""
	}
	if dir, ok := m.Sibling(version); ok {
		return dir
	}
	return ""
}
