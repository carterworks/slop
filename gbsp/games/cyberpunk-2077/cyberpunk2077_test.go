package cyberpunk2077

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/png"
	"io"
	"io/fs"
	"log"
	"maps"
	"math"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"gbsp/core"
	"gbsp/core/coretest"
	"gbsp/games/cyberpunk-2077/citymap"
	"gbsp/games/cyberpunk-2077/journal"
	"gbsp/games/cyberpunk-2077/perks"
	"gbsp/games/cyberpunk-2077/save"
	"gbsp/games/cyberpunk-2077/save/savetest"
)

const (
	mainPath  = "quests/main_quest/made_main"
	sidePath  = "quests/side_quest/made_side"
	oldFolder = "AutoSave-1"
	midFolder = "AutoSave-2"
	newFolder = "Other-1"
)

type fixture struct {
	folders core.Folders
	loads   atomic.Int32
	server  *httptest.Server

	failLoad  atomic.Bool
	loadDelay atomic.Int64
	table     atomic.Pointer[journal.Table]

	cityCalls atomic.Int32
	city      atomic.Pointer[func() (citymap.Map, error)]

	resolveMu   sync.Mutex
	resolved    [][]string
	failResolve bool

	tableLoads atomic.Int32
	perkTables atomic.Pointer[perks.Tables]
	failTables atomic.Bool
}

func places() map[string]journal.Text {
	return map[string]journal.Text{"LocKey#3": {Female: "Lantern Quay"}, "LocKey#4": {Female: "Her place", Male: "His place"}}
}

func names() journal.Table {
	return journal.Table{
		save.Hash(mainPath): {Path: mainPath, Kind: journal.Quest, QuestType: journal.DefaultQuestType, Text: "The Long Errand"},
		save.Hash(sidePath): {Path: sidePath, Kind: journal.Quest, QuestType: "ErrandQuest", Text: "Side job"},
	}
}

func madeUpTables() perks.Tables {
	tx := func(s string) journal.Text { return journal.Text{Female: s} }
	return perks.Tables{
		Trees: []perks.Tree{
			{Attribute: "Knitting", Name: tx("Spying"), Max: 20, Tiers: []perks.Tier{{Perks: []perks.Perk{
				{ID: "Spy_Big", Name: tx("Spy"), Large: true, Levels: []journal.Text{tx("Spies.")}},
			}}}},
			{Attribute: "Grit", Name: tx("Grit"), Max: 20, Tiers: []perks.Tier{{Requires: 4, Perks: []perks.Perk{
				{ID: "Tree_C_Big", Name: tx("Big C"), Large: true, Levels: []journal.Text{tx("Does C.")}},
			}}}},
			{Attribute: "Swiftness", Name: tx("Swiftness"), Description: tx("Quick."), Max: 20, Tiers: []perks.Tier{
				{Requires: 4, Perks: []perks.Perk{
					{ID: "Tree_A_Big", Name: tx("Big A"), Large: true, Levels: []journal.Text{tx("Does A.")}},
					{ID: "Tree_A_Small", Name: tx("Small A"), Requires: []string{"Tree_A_Big"}, Levels: []journal.Text{tx("Helps A.")}},
				}},
				{Requires: 9, Name: journal.Text{Female: "Lofty", Male: "Loftier"}, Perks: []perks.Perk{
					{ID: "Tree_B_Big", Name: tx("Big B"), Large: true, Requires: []string{"Tree_A_Big"}, Levels: []journal.Text{
						tx("-20% cost."), {Female: "Unlocks herself.", Male: "Unlocks himself."},
					}},
					{ID: "Tree_B_Small", Name: tx("Small B"), Requires: []string{"Tree_B_Big"}, Levels: []journal.Text{tx("Helps B.")}},
					{ID: "Tree_B_Far", Name: tx("Far B"), Requires: []string{"Tree_B_Small", "Tree_A_Small"}, Levels: []journal.Text{tx("Bridges.")}},
				}},
			}},
		},
		Skills:    []perks.Skill{{ID: "Tumbling", Name: tx("Tumbler")}, {ID: "Whistling", Name: journal.Text{Female: "Whistleress", Male: "Whistler"}}},
		FirstPerk: "Tree_A_Big", FirstSkill: "Abacus",
	}
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	f := &fixture{}
	load := func(install, lang string) (journal.Table, error) {
		f.loads.Add(1)
		time.Sleep(10*time.Millisecond + time.Duration(f.loadDelay.Load()))
		if f.failLoad.Load() {
			return nil, errors.New("archives unreadable")
		}
		if t := f.table.Load(); t != nil {
			return maps.Clone(*t), nil
		}
		return names(), nil
	}
	city := func(string) (citymap.Map, error) {
		f.cityCalls.Add(1)
		if fn := f.city.Load(); fn != nil {
			return (*fn)()
		}
		return citymap.Map{}, citymap.ErrBuilding
	}
	resolve := func(install, lang string, keys []string) (map[string]journal.Text, error) {
		f.resolveMu.Lock()
		defer f.resolveMu.Unlock()
		f.resolved = append(f.resolved, keys)
		if f.failResolve {
			return nil, errors.New("archives unreadable")
		}
		out := map[string]journal.Text{}
		for _, k := range keys {
			if tx, ok := places()[k]; ok {
				out[k] = tx
			}
		}
		return out, nil
	}
	progress := func() (float64, bool) { return 0.25, true }
	tables := func(install, lang string) (perks.Tables, error) {
		f.tableLoads.Add(1)
		if f.failTables.Load() {
			return perks.Tables{}, errors.New("tables unreadable")
		}
		if t := f.perkTables.Load(); t != nil {
			return *t, nil
		}
		return madeUpTables(), nil
	}
	g := Game
	g.NewReader = func() core.Reader { return newReader(load, resolve, city, progress, tables) }
	f.server = serve(t, g, func() core.Folders { return f.folders })
	return f
}

func serve(t *testing.T, g core.Game, folders func() core.Folders) *httptest.Server {
	t.Helper()
	h, err := g.Handler(folders, os.DirFS("client"))
	if err != nil {
		t.Fatal(err)
	}
	server := httptest.NewServer(h)
	t.Cleanup(server.Close)
	return server
}

func (f *fixture) install(t *testing.T) {
	t.Helper()
	f.folders = core.Folders{Install: t.TempDir(), Profile: t.TempDir()}
	root := filepath.Join(f.folders.Profile, "Saved Games", "CD Projekt Red", "Cyberpunk 2077")
	mainActive := []savetest.Record{
		{Hash: save.Hash(mainPath), State: uint32(save.Active), Timestamp: 100},
		{Hash: save.Hash(sidePath), State: uint32(save.Succeeded), Timestamp: 200},
	}
	mainFailed := savetest.SavWith([]savetest.Record{{Hash: save.Hash(mainPath), State: uint32(save.Failed), Timestamp: 100}}, 0, smallBuild().Node())
	at := func(h int) time.Time { return time.Date(2024, 1, 1, h, 0, 0, 0, time.UTC) }
	savetest.Write(t, root, oldFolder, savetest.Sidecar(oldFolder, "", "aaaa", mainPath), savetest.Sav(mainActive, save.Hash(mainPath)), at(1))
	savetest.Write(t, root, midFolder, savetest.Sidecar(midFolder, "", "aaaa", mainPath), mainFailed, at(2))
	savetest.Write(t, root, newFolder, savetest.Sidecar(newFolder, "", "bbbb", mainPath),
		savetest.SavWith(mainActive, save.Hash(mainPath), bigBuild().Node()), at(3))
	savetest.Write(t, root, "half", `{"Data":{"metadata":{"name":"half`, mainFailed, at(4))
}

func attributes(grit, swiftness int) []savetest.Attribute {
	return []savetest.Attribute{{Name: "Daring"}, {Name: "Grit", Value: grit}, {Name: "Swiftness", Value: swiftness}}
}

func bigBuild() savetest.Build {
	return savetest.Build{
		Skills: []savetest.Skill{
			{Level: 1}, {Type: "Level", Level: 21, Exp: 548}, {Type: "Tumbling", Level: 15, Exp: 3},
			{Type: "StreetCred", Level: 25, Exp: 1640}, {Type: "Whistling", Level: 2, Exp: 403, ExpToLevel: 530},
		},
		Attributes: attributes(11, 14),
		Points:     []savetest.Points{{Spent: 19, Unspent: 1}, {Type: "Spare"}, {Type: "Primary", Spent: 28, Unspent: 3}},
		Trees: []savetest.Tree{
			{Perks: []savetest.Perk{{Level: 1}, {Type: "Tree_A_Small"}}},
			{Type: "TreeB", Perks: []savetest.Perk{{Type: "Tree_B_Big", Level: 2}, {Type: "Tree_B_Small", Level: 1}}},
		},
	}
}

func smallBuild() savetest.Build {
	return savetest.Build{
		Skills:     []savetest.Skill{{Type: "Level", Level: 3}, {Type: "Tumbling", Level: 1}},
		Attributes: attributes(3, 4),
		Points:     []savetest.Points{{Unspent: 2}},
		Trees:      []savetest.Tree{{}},
	}
}

func (f *fixture) get(t *testing.T, path string) (int, http.Header, map[string]any) {
	t.Helper()
	res, err := coretest.GetTwice(f.server.URL + path)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	var doc map[string]any
	if err := json.Unmarshal(body, &doc); err != nil {
		t.Fatalf("GET %s: %v in %q", path, err, body)
	}
	return res.StatusCode, res.Header, doc
}

func folderNames(saves any) []string {
	var out []string
	for _, s := range saves.([]any) {
		out = append(out, s.(map[string]any)["folder"].(string))
	}
	return out
}

func titles(quests any) []string {
	var out []string
	for _, q := range quests.([]any) {
		out = append(out, q.(map[string]any)["title"].(string))
	}
	return out
}

func TestPlaythroughsAreNewestFirst(t *testing.T) {
	f := newFixture(t)
	f.install(t)
	status, header, doc := f.get(t, "/playthroughs")
	if status != 200 || header.Get("Cache-Control") != "no-store" {
		t.Fatalf("status %d, Cache-Control %q", status, header.Get("Cache-Control"))
	}
	groups := doc["playthroughs"].([]any)
	if len(groups) != 2 || groups[0].(map[string]any)["id"] != "bbbb" || groups[1].(map[string]any)["id"] != "aaaa" {
		t.Fatalf("groups = %v", groups)
	}
	if got := folderNames(groups[1].(map[string]any)["saves"]); len(got) != 2 || got[0] != midFolder || got[1] != oldFolder {
		t.Fatalf("saves of aaaa = %v", got)
	}
	newest := groups[0].(map[string]any)["saves"].([]any)[0].(map[string]any)
	want := map[string]any{
		"folder": newFolder, "time": "2024-01-01T03:00:00Z", "level": 11.0, "streetCred": 6.0, "lifePath": "MadeUpPath",
		"difficulty": "MadeUpDifficulty", "playTime": 12.5, "position": map[string]any{"x": 1.5, "y": -2.5, "z": 3.0},
		"location": "Lantern Quay",
	}
	if b, _ := json.Marshal(newest); string(b) != mustJSON(want) {
		t.Fatalf("summary = %s\nwant      %s", b, mustJSON(want))
	}
	if doc["skipped"] != 1.0 {
		t.Fatalf("skipped = %v, want the half-written save", doc["skipped"])
	}
	if f.loads.Load() != 0 {
		t.Fatal("playthroughs loaded the names table")
	}
}

func locations(doc map[string]any) map[string]any {
	out := map[string]any{}
	for _, g := range doc["playthroughs"].([]any) {
		for _, s := range g.(map[string]any)["saves"].([]any) {
			s := s.(map[string]any)
			out[s["folder"].(string)] = s["location"]
		}
	}
	return out
}

func TestSummariesNameWhereEachSaveWasMade(t *testing.T) {
	f := newFixture(t)
	f.install(t)
	f.editSidecar(t, midFolder, map[string]any{"locationName": "LocKey#77"})
	f.editSidecar(t, oldFolder, map[string]any{"locationName": nil})
	extra := filepath.Join(f.folders.Profile, savesPath)
	at := time.Date(2024, 1, 1, 0, 0, 0, 0, time.UTC)
	savetest.Write(t, extra, "male", savetest.Sidecar("male", "", "cccc", mainPath), savetest.Sav(nil, 0), at)
	f.editSidecar(t, "male", map[string]any{"locationName": "LocKey#4", "brainGender": "Male"})

	_, _, doc := f.get(t, "/playthroughs")
	want := map[string]any{newFolder: "Lantern Quay", midFolder: nil, oldFolder: nil, "male": "His place"}
	if got := locations(doc); mustJSON(got) != mustJSON(want) {
		t.Fatalf("locations = %v, want %v", got, want)
	}
	_, _, doc = f.get(t, "/quests")
	if got := doc["save"].(map[string]any)["location"]; got != "Lantern Quay" {
		t.Errorf("quests' save location = %v", got)
	}
	f.get(t, "/quests?save="+midFolder)
	f.get(t, "/playthroughs")

	f.resolveMu.Lock()
	defer f.resolveMu.Unlock()
	if len(f.resolved) != 1 {
		t.Fatalf("resolved %d times for four requests: %v", len(f.resolved), f.resolved)
	}
	if got := f.resolved[0]; len(got) != 3 || slices.Contains(got, "") {
		t.Errorf("asked for %v, want each save's key once", got)
	}
}

func TestANewPlaceIsResolvedAndAFailureIsRememberedUntilRetryTime(t *testing.T) {
	setForTest(t, &loadRetry, 200*time.Millisecond)
	log.SetOutput(io.Discard)
	t.Cleanup(func() { log.SetOutput(os.Stderr) })
	f := newFixture(t)
	f.install(t)
	f.get(t, "/playthroughs")
	f.editSidecar(t, midFolder, map[string]any{"locationName": "LocKey#4"})
	f.resolveMu.Lock()
	f.failResolve = true
	f.resolveMu.Unlock()

	for range 3 {
		status, _, doc := f.get(t, "/playthroughs")
		if got := locations(doc); status != 200 || got[newFolder] != "Lantern Quay" || got[midFolder] != nil {
			t.Fatalf("while resolving fails: status %d, %v", status, got)
		}
	}
	f.resolveMu.Lock()
	f.failResolve = false
	calls := len(f.resolved)
	f.resolveMu.Unlock()
	if calls != 2 {
		t.Fatalf("resolved %d times, want once more for the new key and no retry before the retry time", calls)
	}
	time.Sleep(200 * time.Millisecond)
	if _, _, doc := f.get(t, "/playthroughs"); locations(doc)[midFolder] != "Her place" {
		t.Fatalf("after the retry time: %v", locations(doc))
	}
}

func mustJSON(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return string(b)
}

func TestQuestsOfNewestAndOfNamedSave(t *testing.T) {
	f := newFixture(t)
	f.install(t)

	status, header, doc := f.get(t, "/quests")
	if status != 200 || header.Get("Cache-Control") != "no-store" {
		t.Fatalf("status %d, Cache-Control %q", status, header.Get("Cache-Control"))
	}
	if doc["save"].(map[string]any)["folder"] != newFolder {
		t.Fatalf("default save = %v", doc["save"])
	}
	quests := doc["quests"].(map[string]any)
	if got := titles(quests["active"]); len(got) != 1 || got[0] != "The Long Errand" {
		t.Fatalf("active = %v", got)
	}
	if got := titles(quests["succeeded"]); len(got) != 1 || got[0] != "Side job" {
		t.Fatalf("succeeded = %v", got)
	}

	_, _, doc = f.get(t, "/quests?save="+midFolder)
	if doc["save"].(map[string]any)["folder"] != midFolder {
		t.Fatalf("named save = %v", doc["save"])
	}
	quests = doc["quests"].(map[string]any)
	if got := titles(quests["failed"]); len(got) != 1 || got[0] != "The Long Errand" || len(quests["active"].([]any)) != 0 {
		t.Fatalf("quests of %s = %v", midFolder, quests)
	}
}

func TestActiveQuestsCarryTheirDescription(t *testing.T) {
	f := newFixture(t)
	f.install(t)
	table := names()
	for quest, text := range map[string]string{mainPath: "Get in, get out.", sidePath: "A favour."} {
		path := quest + "/description"
		table[save.Hash(path)] = journal.Entry{Path: path, Kind: journal.Description, Parent: save.Hash(quest), Text: text}
	}
	f.table.Store(&table)
	sav := savetest.Sav([]savetest.Record{
		{Hash: save.Hash(mainPath), State: uint32(save.Active), Timestamp: 100},
		{Hash: save.Hash(mainPath + "/description"), State: uint32(save.Active), Timestamp: 100},
		{Hash: save.Hash(sidePath), State: uint32(save.Succeeded), Timestamp: 200},
		{Hash: save.Hash(sidePath + "/description"), State: uint32(save.Active), Timestamp: 150},
	}, save.Hash(mainPath))
	f.overwriteSav(t, newFolder, sav)

	_, _, doc := f.get(t, "/quests")
	quests := doc["quests"].(map[string]any)
	if got := quests["active"].([]any)[0].(map[string]any)["description"]; got != "Get in, get out." {
		t.Errorf("active quest's description = %v", got)
	}
	if got, ok := quests["succeeded"].([]any)[0].(map[string]any)["description"]; ok {
		t.Errorf("succeeded quest has a description: %v", got)
	}
}

// editSidecar sets fields of a save's metadata, deleting those set to nil.
func (f *fixture) editSidecar(t *testing.T, folder string, fields map[string]any) {
	t.Helper()
	file := filepath.Join(f.folders.Profile, savesPath, folder, "metadata.9.json")
	raw, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		RootType string
		Data     struct {
			Metadata map[string]any `json:"metadata"`
		}
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	for k, v := range fields {
		if v == nil {
			delete(doc.Data.Metadata, k)
		} else {
			doc.Data.Metadata[k] = v
		}
	}
	if err := os.WriteFile(file, []byte(mustJSON(doc)), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestWordingFollowsVsVoice(t *testing.T) {
	f := newFixture(t)
	f.install(t)
	table := names()
	table[save.Hash(mainPath)] = journal.Entry{Path: mainPath, Kind: journal.Quest, QuestType: journal.DefaultQuestType, Text: "Find her", MaleText: "Find him"}
	f.table.Store(&table)
	f.editSidecar(t, newFolder, map[string]any{"bodyGender": "Female", "brainGender": "Male"})
	f.editSidecar(t, midFolder, map[string]any{"bodyGender": "Male", "brainGender": "Female"})
	f.overwriteSav(t, midFolder, savetest.Sav([]savetest.Record{{Hash: save.Hash(mainPath), State: uint32(save.Active), Timestamp: 100}}, 0))

	for folder, want := range map[string]string{newFolder: "Find him", midFolder: "Find her"} {
		_, _, doc := f.get(t, "/quests?save="+folder)
		if got := titles(doc["quests"].(map[string]any)["active"]); len(got) != 1 || got[0] != want {
			t.Errorf("%s: active = %v, want %q", folder, got, want)
		}
	}
}

func TestUnknownSaveIs404(t *testing.T) {
	f := newFixture(t)
	f.install(t)
	for _, document := range []string{"/quests", "/character"} {
		for _, name := range []string{"nope", "../" + newFolder, "..", ".", newFolder + "/", "%2e%2e%2f" + newFolder, "half"} {
			if status, _, doc := f.get(t, document+"?save="+name); status != 404 || doc["error"] == nil {
				t.Errorf("%s?save=%s: status %d, %v", document, name, status, doc)
			}
		}
	}
}

func TestCharacterOfNewestAndNamedSave(t *testing.T) {
	log.SetOutput(io.Discard)
	t.Cleanup(func() { log.SetOutput(os.Stderr) })
	f := newFixture(t)
	f.failTables.Store(true)
	f.install(t)
	status, header, doc := f.get(t, "/character")
	if status != 200 || header.Get("Cache-Control") != "no-store" {
		t.Fatalf("status %d, Cache-Control %q, %v", status, header.Get("Cache-Control"), doc)
	}
	_, _, quests := f.get(t, "/quests")
	if mustJSON(doc["save"]) != mustJSON(quests["save"]) {
		t.Errorf("save = %v, want the summary quests gives: %v", doc["save"], quests["save"])
	}
	want := `{"attributePoints":1,` +
		`"level":21,"perkPoints":3,"perks":[{"id":"","rank":1},{"id":"Tree_B_Big","rank":2},{"id":"Tree_B_Small","rank":1}],` +
		`"skills":[{"experience":0,"id":"","level":1},{"experience":3,"id":"Tumbling","level":15},` +
		`{"experience":403,"experienceForNext":530,"id":"Whistling","level":2}],"streetCred":25,` +
		`"trees":null,"treesUnavailable":"the game's perk tables could not be read"}`
	if got := mustJSON(doc["character"]); got != want {
		t.Errorf("character = %s\nwant        %s", got, want)
	}

	_, _, doc = f.get(t, "/character?save="+midFolder)
	want = `{"attributePoints":2,` +
		`"level":3,"perkPoints":0,"perks":[],"skills":[{"experience":0,"id":"Tumbling","level":1}],"streetCred":0,` +
		`"trees":null,"treesUnavailable":"the game's perk tables could not be read"}`
	if got := mustJSON(doc["character"]); doc["save"].(map[string]any)["folder"] != midFolder || got != want {
		t.Errorf("%s: %v, character = %s\nwant %s", midFolder, doc["save"], got, want)
	}
}

func TestCharacterCarriesThePerkTreesOfTheGamesTables(t *testing.T) {
	f := newFixture(t)
	f.install(t)
	f.editSidecar(t, newFolder, map[string]any{"bodyGender": "Female", "brainGender": "Male"})
	status, _, doc := f.get(t, "/character")
	if status != 200 {
		t.Fatalf("status %d, %v", status, doc)
	}
	c := doc["character"].(map[string]any)
	// The save's unnamed perk and skill are the tables' first; Abacus is a skill of old.
	if got, want := mustJSON(c["perks"]), `[{"id":"Tree_A_Big","rank":1},{"id":"Tree_B_Big","rank":2},{"id":"Tree_B_Small","rank":1}]`; got != want {
		t.Errorf("perks = %s\nwant    %s", got, want)
	}
	if got, want := mustJSON(c["skills"]), `[{"experience":3,"id":"Tumbling","level":15,"name":"Tumbler"},`+
		`{"experience":403,"experienceForNext":530,"id":"Whistling","level":2,"name":"Whistler"}]`; got != want {
		t.Errorf("skills = %s\nwant     %s", got, want)
	}
	// Trees follow the tables' order, and only those the save holds; Knitting is not one.
	want := `[{"attribute":"Grit","description":"","level":11,"maxLevel":20,"name":"Grit","tiers":[{"perks":[` +
		`{"id":"Tree_C_Big","large":true,"levels":[{"description":"Does C."}],"maxRank":1,"name":"Big C","rank":0,"requires":[]}],"requires":4}]},` +
		`{"attribute":"Swiftness","description":"Quick.","level":14,"maxLevel":20,"name":"Swiftness","tiers":[` +
		`{"perks":[` +
		`{"id":"Tree_A_Big","large":true,"levels":[{"description":"Does A."}],"maxRank":1,"name":"Big A","rank":1,"requires":[]},` +
		`{"id":"Tree_A_Small","large":false,"levels":[{"description":"Helps A."}],"maxRank":1,"name":"Small A","rank":0,"requires":["Tree_A_Big"]}` +
		`],"requires":4},{"name":"Loftier","perks":[` +
		`{"id":"Tree_B_Big","large":true,"levels":[{"description":"-20% cost."},{"description":"Unlocks himself."}],"maxRank":2,"name":"Big B","rank":2,"requires":["Tree_A_Big"]},` +
		`{"id":"Tree_B_Small","large":false,"levels":[{"description":"Helps B."}],"maxRank":1,"name":"Small B","rank":1,"requires":["Tree_B_Big"]},` +
		`{"id":"Tree_B_Far","large":false,"levels":[{"description":"Bridges."}],"maxRank":1,"name":"Far B","rank":0,"requires":["Tree_B_Small","Tree_A_Small"]}` +
		`],"requires":9}]}]`
	if got := mustJSON(c["trees"]); got != want {
		t.Errorf("trees = %s\nwant    %s", got, want)
	}
	if _, ok := c["treesUnavailable"]; ok {
		t.Errorf("treesUnavailable = %v with the tables read", c["treesUnavailable"])
	}

	_, _, doc = f.get(t, "/character?save="+midFolder)
	if got := mustJSON(doc["character"].(map[string]any)["trees"].([]any)[1].(map[string]any)["tiers"].([]any)[1].(map[string]any)["perks"].([]any)[0]); !strings.Contains(got, "Unlocks herself.") {
		t.Errorf("%s, voiced female: %s", midFolder, got)
	}
}

// Trees that do not fit the save would show a perk V owns as not owned, or at a rank it does not
// have, so none are served.
func TestCharacterWhosePerksDoNotFitTheTablesHasNoTrees(t *testing.T) {
	for name, edit := range map[string]func(*perks.Tables){
		"an owned perk in no tree":       func(t *perks.Tables) { t.Trees[2].Tiers[1].Perks = t.Trees[2].Tiers[1].Perks[:1] },
		"a rank above the perk's levels": func(t *perks.Tables) { t.Trees[2].Tiers[1].Perks[0].Levels = t.Trees[2].Tiers[1].Perks[0].Levels[:1] },
	} {
		f := newFixture(t)
		tables := madeUpTables()
		edit(&tables)
		f.perkTables.Store(&tables)
		f.install(t)
		status, _, doc := f.get(t, "/character")
		if status != 200 {
			t.Fatalf("%s: status %d, %v", name, status, doc)
		}
		c := doc["character"].(map[string]any)
		if c["trees"] != nil || c["treesUnavailable"] != "this save's perks do not fit the game's perk tables" {
			t.Errorf("%s: trees = %v, treesUnavailable = %v", name, c["trees"], c["treesUnavailable"])
		}
		if got := mustJSON(c["perks"]); !strings.Contains(got, `{"id":"","rank":1}`) {
			t.Errorf("%s: perks = %s, want them as the save spells them", name, got)
		}
	}
}

func TestPerkTablesAreLoadedOnceAndAFailureIsRememberedUntilRetryTime(t *testing.T) {
	setForTest(t, &loadRetry, 300*time.Millisecond)
	log.SetOutput(io.Discard)
	t.Cleanup(func() { log.SetOutput(os.Stderr) })
	f := newFixture(t)
	f.install(t)
	var wg sync.WaitGroup
	for range 10 {
		wg.Go(func() { f.get(t, "/character") })
	}
	wg.Wait()
	f.get(t, "/character?save="+midFolder)
	if n := f.tableLoads.Load(); n != 1 {
		t.Fatalf("tables loaded %d times, want 1", n)
	}

	g := newFixture(t)
	g.install(t)
	g.failTables.Store(true)
	for range 3 {
		if status, _, doc := g.get(t, "/character"); status != 200 || doc["character"].(map[string]any)["trees"] != nil {
			t.Fatalf("tables unreadable: status %d, %v", status, doc)
		}
	}
	g.failTables.Store(false)
	time.Sleep(loadRetry)
	if _, _, doc := g.get(t, "/character"); doc["character"].(map[string]any)["trees"] == nil || g.tableLoads.Load() != 2 {
		t.Fatalf("after the retry time: %d loads, %v", g.tableLoads.Load(), doc)
	}
}

func TestCharacterWithoutAnInstallFolderSaysWhyItHasNoTrees(t *testing.T) {
	f := newFixture(t)
	f.install(t)
	f.folders.Install = ""
	status, _, doc := f.get(t, "/character")
	if c := doc["character"].(map[string]any); status != 200 || c["trees"] != nil || c["treesUnavailable"] != "the game's install folder was not found" {
		t.Fatalf("status %d, %v", status, doc)
	}
}

func TestSaveWithoutAReadableBuildAnswersAnErrorButStillHasQuests(t *testing.T) {
	log.SetOutput(io.Discard)
	t.Cleanup(func() { log.SetOutput(os.Stderr) })
	f := newFixture(t)
	f.install(t)
	node := bigBuild().Node()
	f.overwriteSav(t, newFolder, savetest.SavWith(nil, 0, node[:len(node)-7]))
	for _, folder := range []string{oldFolder, newFolder} {
		status, _, body := f.raw(t, "/character?save="+folder)
		if status != 503 || !bytes.Contains(body, []byte(`"error"`)) || bytes.Contains(body, []byte(f.folders.Profile)) {
			t.Errorf("%s: status %d, %s", folder, status, body)
		}
		if status, _, doc := f.get(t, "/quests?save="+folder); status != 200 {
			t.Errorf("%s: quests answer %d, %v", folder, status, doc)
		}
	}
	if status, _, doc := f.get(t, "/character"); status != 503 {
		t.Errorf("default with the newest build unreadable: status %d, %v; want no older save in its place", status, doc)
	}
}

func TestCharacterSkipsTheNewestSaveWhileItIsBeingWritten(t *testing.T) {
	f := newFixture(t)
	f.install(t)
	sav, err := os.ReadFile(filepath.Join(f.folders.Profile, savesPath, newFolder, "sav.dat"))
	if err != nil {
		t.Fatal(err)
	}
	f.overwriteSav(t, newFolder, sav[:len(sav)/2])
	if status, _, doc := f.get(t, "/character"); status != 200 || doc["save"].(map[string]any)["folder"] != midFolder {
		t.Fatalf("status %d, %v", status, doc)
	}
	if status, _, doc := f.get(t, "/character?save="+newFolder); status != 503 || doc["error"] != newFolder+" is being written" {
		t.Fatalf("named: status %d, %v", status, doc)
	}
}

func TestCharacterIsReadOnceForEachSave(t *testing.T) {
	f := newFixture(t)
	f.install(t)
	_, _, before := f.get(t, "/character")
	f.overwriteSav(t, newFolder, []byte("garbage"))
	if status, _, after := f.get(t, "/character"); status != 200 || mustJSON(after) != mustJSON(before) {
		t.Fatalf("status %d, %v: the save was read again", status, after)
	}
}

func TestMissingFoldersAreUnavailableUntilTheyAppear(t *testing.T) {
	f := newFixture(t)
	for _, path := range []string{"/playthroughs", "/quests"} {
		if status, _, doc := f.get(t, path); status != 503 || doc["error"] == nil {
			t.Errorf("%s with no folders: status %d, %v", path, status, doc)
		}
	}

	f.folders = core.Folders{Install: t.TempDir(), Profile: t.TempDir()}
	if status, _, doc := f.get(t, "/playthroughs"); status != 200 || len(doc["playthroughs"].([]any)) != 0 {
		t.Errorf("no saves folder yet: status %d, %v", status, doc)
	}
	if status, _, doc := f.get(t, "/quests"); status != 404 || doc["error"] != "no saves" {
		t.Errorf("no saves folder yet: status %d, %v", status, doc)
	}

	f.install(t)
	for _, path := range []string{"/playthroughs", "/quests"} {
		if status, _, doc := f.get(t, path); status != 200 {
			t.Errorf("%s once the folders exist: status %d, %v", path, status, doc)
		}
	}

	f.folders.Install = ""
	if status, _, doc := f.get(t, "/quests"); status != 503 || doc["error"] == nil {
		t.Errorf("no install: status %d, %v", status, doc)
	}
}

func TestUnreadableArchivesAreUnavailable(t *testing.T) {
	t.Setenv("XDG_CACHE_HOME", t.TempDir())
	f := newFixture(t)
	f.install(t)
	server := serve(t, Game, func() core.Folders { return f.folders })
	res, err := coretest.GetTwice(server.URL + "/quests")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var doc map[string]string
	if err := json.NewDecoder(res.Body).Decode(&doc); err != nil || res.StatusCode != 503 || doc["error"] != "cannot read the game's archives" {
		t.Fatalf("status %d, %v, %v", res.StatusCode, doc, err)
	}
}

func TestNamesAreLoadedOnceForConcurrentRequests(t *testing.T) {
	f := newFixture(t)
	f.install(t)
	var wg sync.WaitGroup
	for range 20 {
		wg.Go(func() {
			if status, _, doc := f.get(t, "/quests"); status != 200 {
				t.Errorf("status %d, %v", status, doc)
			}
		})
	}
	wg.Wait()
	for range 3 {
		f.get(t, "/quests?save="+midFolder)
	}
	if n := f.loads.Load(); n != 1 {
		t.Fatalf("names loaded %d times, want 1", n)
	}
}

func TestFailedLoadIsRememberedUntilRetryTime(t *testing.T) {
	setForTest(t, &loadRetry, 400*time.Millisecond)
	var logged strings.Builder
	log.SetOutput(&logged)
	t.Cleanup(func() { log.SetOutput(os.Stderr) })
	f := newFixture(t)
	f.install(t)
	f.failLoad.Store(true)
	f.loadDelay.Store(int64(100 * time.Millisecond))
	var wg sync.WaitGroup
	for range 10 {
		wg.Go(func() {
			if status, _, doc := f.get(t, "/quests"); status != 503 || doc["error"] == nil {
				t.Errorf("status %d, %v", status, doc)
			}
		})
	}
	wg.Wait()
	if n := f.loads.Load(); n != 1 {
		t.Fatalf("failing load ran %d times, want 1", n)
	}
	if got := logged.String(); !strings.Contains(got, "cyberpunk-2077: ") || !strings.Contains(got, "archives unreadable") {
		t.Fatalf("log %q", got)
	}

	f.failLoad.Store(false)
	if status, _, _ := f.get(t, "/quests"); status != 503 || f.loads.Load() != 1 {
		t.Fatalf("before the retry time: status %d after %d loads", status, f.loads.Load())
	}
	time.Sleep(400 * time.Millisecond)
	if status, _, doc := f.get(t, "/quests"); status != 200 || f.loads.Load() != 2 {
		t.Fatalf("after the retry time: status %d, %v after %d loads", status, doc, f.loads.Load())
	}
}

func setForTest[T any](t *testing.T, v *T, value T) {
	t.Helper()
	old := *v
	*v = value
	t.Cleanup(func() { *v = old })
}

func (f *fixture) overwriteSav(t *testing.T, folder string, data []byte) {
	t.Helper()
	file := filepath.Join(f.folders.Profile, savesPath, folder, "sav.dat")
	info, err := os.Stat(file)
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, data, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(file, info.ModTime(), info.ModTime()); err != nil {
		t.Fatal(err)
	}
}

func TestBuiltLogsSurviveAReloadOfAnUnchangedTable(t *testing.T) {
	setForTest(t, &tableMaxAge, 50*time.Millisecond)
	f := newFixture(t)
	f.install(t)
	sav, err := os.ReadFile(filepath.Join(f.folders.Profile, savesPath, newFolder, "sav.dat"))
	if err != nil {
		t.Fatal(err)
	}
	f.get(t, "/quests")

	f.overwriteSav(t, newFolder, []byte("garbage"))
	time.Sleep(100 * time.Millisecond)
	if status, _, doc := f.get(t, "/quests"); status != 200 || f.loads.Load() != 2 {
		t.Fatalf("status %d, %v after %d loads: the unchanged table threw the built log away", status, doc, f.loads.Load())
	}

	f.overwriteSav(t, newFolder, sav)
	renamed := names()
	renamed[save.Hash(mainPath)] = journal.Entry{Path: mainPath, Kind: journal.Quest, QuestType: journal.DefaultQuestType, Text: "The Long Errand, renamed"}
	f.table.Store(&renamed)
	time.Sleep(100 * time.Millisecond)
	_, _, doc := f.get(t, "/quests")
	if got := titles(doc["quests"].(map[string]any)["active"]); len(got) != 1 || got[0] != "The Long Errand, renamed" {
		t.Fatalf("active after the table changed = %v", got)
	}
}

func TestSaveBeingWrittenIsUnavailableNotAnError(t *testing.T) {
	f := newFixture(t)
	f.install(t)
	sav, err := os.ReadFile(filepath.Join(f.folders.Profile, savesPath, newFolder, "sav.dat"))
	if err != nil {
		t.Fatal(err)
	}
	f.overwriteSav(t, newFolder, sav[:len(sav)/2])

	status, _, doc := f.get(t, "/quests?save="+newFolder)
	if status != 503 || doc["error"] != newFolder+" is being written" {
		t.Fatalf("truncated save: status %d, %v", status, doc)
	}
	status, _, doc = f.get(t, "/quests")
	if status != 200 || doc["save"].(map[string]any)["folder"] != midFolder {
		t.Fatalf("default with the newest truncated: status %d, %v", status, doc)
	}

	f.overwriteSav(t, newFolder, sav)
	if status, _, doc = f.get(t, "/quests?save="+newFolder); status != 200 {
		t.Fatalf("save rewritten: status %d, %v: the failure was cached", status, doc)
	}

	for _, folder := range []string{newFolder, midFolder, oldFolder} {
		if err := os.Truncate(filepath.Join(f.folders.Profile, savesPath, folder, "sav.dat"), 0); err != nil {
			t.Fatal(err)
		}
	}
	if status, _, doc = f.get(t, "/quests"); status != 503 {
		t.Fatalf("every save truncated: status %d, %v", status, doc)
	}
}

func TestDefaultSkipsASaveThatVanishedWithItsFolder(t *testing.T) {
	f := newFixture(t)
	f.install(t)
	if err := os.RemoveAll(filepath.Join(f.folders.Profile, savesPath, newFolder)); err != nil {
		t.Fatal(err)
	}
	if status, _, doc := f.get(t, "/quests"); status != 200 || doc["save"].(map[string]any)["folder"] != midFolder {
		t.Fatalf("status %d, %v", status, doc)
	}
	if status, _, _ := f.get(t, "/quests?save="+newFolder); status != 404 {
		t.Fatalf("named, vanished save: status %d", status)
	}
}

func TestLogsOfSavesThatAreGoneAreForgotten(t *testing.T) {
	f := newFixture(t)
	f.install(t)
	root := filepath.Join(f.folders.Profile, savesPath)
	if status, _, _ := f.get(t, "/quests?save="+midFolder); status != 200 {
		t.Fatalf("status %d", status)
	}
	if err := os.RemoveAll(filepath.Join(root, midFolder)); err != nil {
		t.Fatal(err)
	}
	f.get(t, "/quests")

	at := time.Date(2024, 1, 1, 2, 0, 0, 0, time.UTC)
	savetest.Write(t, root, midFolder, savetest.Sidecar(midFolder, "", "aaaa", mainPath), []byte("garbage"), at)
	if status, _, doc := f.get(t, "/quests?save="+midFolder); status != 503 {
		t.Fatalf("status %d, %v: the log of the deleted save was kept", status, doc)
	}
}

func (f *fixture) serveCity(fn func() (citymap.Map, error)) { f.city.Store(&fn) }

func (f *fixture) raw(t *testing.T, path string) (int, http.Header, []byte) {
	t.Helper()
	res, err := coretest.GetTwice(f.server.URL + path)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	return res.StatusCode, res.Header, body
}

func writeTile(t *testing.T, dir string, z, x, y int) []byte {
	t.Helper()
	img := image.NewGray(image.Rect(0, 0, 2, 2))
	img.Pix[0] = byte(z*100 + x*10 + y)
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, fmt.Sprint(z), fmt.Sprint(x), fmt.Sprintf("%d.png", y))
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, buf.Bytes(), 0o644); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func tinyMap(t *testing.T) (citymap.Map, map[string][]byte) {
	t.Helper()
	return tinyMapIn(t, t.TempDir(), "v1")
}

func tinyMapIn(t *testing.T, root, version string) (citymap.Map, map[string][]byte) {
	t.Helper()
	dir := filepath.Join(root, version)
	tiles := map[string][]byte{}
	for _, c := range [][3]int{{0, 0, 0}, {1, 1, 0}, {1, 0, 1}} {
		tiles[fmt.Sprintf("%d/%d/%d", c[0], c[1], c[2])] = writeTile(t, dir, c[0], c[1], c[2])
	}
	return citymap.Map{Info: citymap.Info{Version: version, TileSize: 256, MaxZoom: 1, West: -10, North: 20, Size: 100}, Dir: dir}, tiles
}

func TestMapIsDescribedWithoutItsFolder(t *testing.T) {
	f := newFixture(t)
	f.install(t)
	m, _ := tinyMap(t)
	f.serveCity(func() (citymap.Map, error) { return m, nil })
	status, header, body := f.raw(t, "/map")
	if status != 200 || header.Get("Cache-Control") != "no-store" {
		t.Fatalf("status %d, Cache-Control %q", status, header.Get("Cache-Control"))
	}
	if bytes.Contains(body, []byte(m.Dir)) {
		t.Fatalf("the description holds the folder: %s", body)
	}
	want := `{"version":"v1","tileSize":256,"maxZoom":1,"west":-10,"north":20,"size":100}`
	var got, wantDoc map[string]any
	if err := json.Unmarshal(body, &got); err != nil || json.Unmarshal([]byte(want), &wantDoc) != nil || mustJSON(got) != mustJSON(wantDoc) {
		t.Fatalf("body %s, want %s", body, want)
	}
}

func TestMapUnderConstructionReportsProgress(t *testing.T) {
	f := newFixture(t)
	f.install(t)
	status, header, doc := f.get(t, "/map")
	if status != 202 || header.Get("Cache-Control") != "no-store" || doc["building"] != true || doc["progress"] != 0.25 {
		t.Fatalf("status %d, %v, %v", status, header, doc)
	}
}

func TestMapFailureIsGenericAndKeepsThePathPrivate(t *testing.T) {
	f := newFixture(t)
	f.install(t)
	f.serveCity(func() (citymap.Map, error) {
		return citymap.Map{}, errors.New("cannot open /home/secret/Cyberpunk: boom")
	})
	status, _, body := f.raw(t, "/map")
	if status != 503 || bytes.Contains(body, []byte("boom")) || bytes.Contains(body, []byte("/home")) || !bytes.Contains(body, []byte(`"error"`)) {
		t.Fatalf("status %d, %s", status, body)
	}
}

func TestMapWithoutInstallIsUnavailable(t *testing.T) {
	f := newFixture(t)
	if status, _, doc := f.get(t, "/map"); status != 503 || doc["error"] == nil || f.cityCalls.Load() != 0 {
		t.Errorf("status %d, %v after %d lookups", status, doc, f.cityCalls.Load())
	}
}

func TestTilesAreServedFromTheCurrentMapAndCachedForever(t *testing.T) {
	f := newFixture(t)
	f.install(t)
	m, tiles := tinyMap(t)
	f.serveCity(func() (citymap.Map, error) { return m, nil })
	for key, want := range tiles {
		status, header, body := f.raw(t, "/tiles/v1/"+key)
		if status != 200 || !bytes.Equal(body, want) {
			t.Fatalf("%s: status %d, %d bytes, want %d", key, status, len(body), len(want))
		}
		if header.Get("Content-Type") != "image/png" || header.Get("Cache-Control") != "public, max-age=31536000, immutable" {
			t.Fatalf("%s: headers %v", key, header)
		}
	}
}

func TestTilesOutsideTheMapOrOfOtherVersionsAreNotFound(t *testing.T) {
	f := newFixture(t)
	f.install(t)
	m, _ := tinyMap(t)
	f.serveCity(func() (citymap.Map, error) { return m, nil })
	draft := filepath.Join(filepath.Dir(m.Dir), "v1.tmp5")
	writeTile(t, draft, 0, 0, 0)
	secret := filepath.Join(filepath.Dir(m.Dir), "secret.png")
	if err := os.WriteFile(secret, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{
		"/tiles/v2/0/0/0", "/tiles/v1/2/0/0", "/tiles/v1/1/2/0", "/tiles/v1/1/0/2", "/tiles/v1/0/1/0", "/tiles/v1/0/0/1",
		"/tiles/v1/1/1/1", "/tiles/v1/-1/0/0", "/tiles/v1/0/-1/0", "/tiles/v1/a/0/0", "/tiles/v1/0/0/a", "/tiles/v1/0/0/0.png",
		"/tiles/v1/00/0/0", "/tiles/v1/0/+0/0", "/tiles/v1/99999999999999999999/0/0", "/tiles/v1/0x1/0/0",
		"/tiles/v1/../secret/0/0", "/tiles/v1/%2e%2e/0/0", "/tiles/v1/0/..%2f..%2fsecret/0", "/tiles/../v1/0/0/0", "/tiles/%2e%2e/0/0/0",
		"/tiles/v1.tmp5/0/0/0", "/tiles/V1/0/0/0", "/tiles/v/0/0/0", "/tiles/v-1/0/0/0", "/tiles/v%2f..%2fv1/0/0/0", "/tiles/%2e%2e%2fv1/0/0/0",
	} {
		if status, _, _ := f.raw(t, path); status != 404 {
			t.Errorf("%s: status %d, want 404", path, status)
		}
	}
}

func TestTileRequestsDoNotLookTheMapUpEachTime(t *testing.T) {
	f := newFixture(t)
	f.install(t)
	m, _ := tinyMap(t)
	f.serveCity(func() (citymap.Map, error) { return m, nil })
	for range 50 {
		if status, _, _ := f.raw(t, "/tiles/v1/0/0/0"); status != 200 {
			t.Fatalf("status %d", status)
		}
	}
	if n := f.cityCalls.Load(); n != 1 {
		t.Fatalf("the map was looked up %d times for 50 tiles", n)
	}
	f.get(t, "/map")
	if n := f.cityCalls.Load(); n < 2 {
		t.Fatalf("the description did not look the map up afresh: %d lookups", n)
	}
}

func TestNewVersionIsServedOnceTheMapIsRefreshedAndThePreviousOneStaysServed(t *testing.T) {
	setForTest(t, &cityMaxAge, 50*time.Millisecond)
	f := newFixture(t)
	f.install(t)
	m, tiles := tinyMap(t)
	f.serveCity(func() (citymap.Map, error) { return m, nil })
	f.raw(t, "/tiles/v1/0/0/0")
	m, _ = tinyMapIn(t, filepath.Dir(m.Dir), "v2")
	time.Sleep(100 * time.Millisecond)
	if status, _, _ := f.raw(t, "/tiles/v2/0/0/0"); status != 200 {
		t.Fatalf("status %d for the rebuilt map's version", status)
	}
	if status, _, body := f.raw(t, "/tiles/v1/1/1/0"); status != 200 || !bytes.Equal(body, tiles["1/1/0"]) {
		t.Fatalf("status %d for the previous version", status)
	}
	if status, _, _ := f.raw(t, "/tiles/v1/2/0/0"); status != 404 {
		t.Fatalf("status %d for a tile outside the previous version", status)
	}
}

func TestEmbeddedClientHasAPage(t *testing.T) {
	if _, err := fs.Stat(core.BuiltClient(embedded), "index.html"); err != nil {
		t.Fatal(err)
	}
}

func TestRealGame(t *testing.T) {
	install, profile := os.Getenv("GBSP_CYBERPUNK_DIR"), os.Getenv("GBSP_CYBERPUNK_PROFILE")
	if install == "" || profile == "" {
		t.Skip("set GBSP_CYBERPUNK_DIR to the Cyberpunk 2077 install and GBSP_CYBERPUNK_PROFILE to its profile folder to run this test")
	}
	// An empty cache makes every run build the map and the names table from the archives, so the
	// first map request answers 202 whatever the machine has cached.
	t.Setenv("XDG_CACHE_HOME", t.TempDir())
	server := serve(t, Game, func() core.Folders { return core.Folders{Install: install, Profile: profile} })
	f := &fixture{server: server}

	mapStart := time.Now()
	if status, _, doc := f.get(t, "/map"); status != 202 {
		t.Fatalf("first map request: status %d, %v", status, doc)
	}
	finishMap := func() {
		for ; ; time.Sleep(time.Second) {
			status, _, body := f.raw(t, "/map")
			if status == 200 {
				t.Logf("map: 200 %v after the first request", time.Since(mapStart))
				var m citymap.Info
				if err := json.Unmarshal(body, &m); err != nil {
					t.Fatal(err)
				}
				status, header, tile := f.raw(t, "/tiles/"+m.Version+"/0/0/0")
				if _, err := png.Decode(bytes.NewReader(tile)); status != 200 || err != nil || header.Get("Content-Type") != "image/png" {
					t.Errorf("zoom 0 tile: status %d, %v", status, err)
				}
				return
			}
			if time.Since(mapStart) > time.Minute {
				t.Errorf("map still answers %d after a minute", status)
				return
			}
		}
	}

	start := time.Now()
	status, _, doc := f.get(t, "/playthroughs")
	if status != 200 || len(doc["playthroughs"].([]any)) == 0 {
		t.Fatalf("playthroughs: status %d, %v", status, doc)
	}
	cold := time.Since(start)
	start = time.Now()
	f.get(t, "/playthroughs")
	t.Logf("playthroughs: first request %v, second %v", cold, time.Since(start))
	located, saves := 0, 0
	for _, s := range locations(doc) {
		saves++
		if s != nil {
			located++
		}
	}
	t.Logf("%d of %d saves name their location", located, saves)
	if located == 0 {
		t.Error("no save names its location")
	}

	start = time.Now()
	status, _, doc = f.get(t, "/quests")
	cold = time.Since(start)
	if status != 200 {
		t.Fatalf("quests: status %d, %v", status, doc)
	}
	start = time.Now()
	f.get(t, "/quests")
	warm := time.Since(start)
	t.Logf("quests: first request %v, second %v", cold, warm)
	if warm > cold/2 && warm > 20*time.Millisecond {
		t.Errorf("second request took %v after %v: not served from memory", warm, cold)
	}
	active := doc["quests"].(map[string]any)["active"].([]any)
	described := 0
	for _, q := range active {
		if q.(map[string]any)["title"] == "" {
			t.Errorf("active quest without a title: %v", q)
		}
		if q.(map[string]any)["description"] != nil {
			described++
		}
	}
	t.Logf("%d active quests, %d with a description", len(active), described)
	if len(active) > 0 && described == 0 {
		t.Error("no active quest has a description")
	}

	start = time.Now()
	status, _, doc = f.get(t, "/character")
	cold = time.Since(start)
	if status != 200 {
		t.Fatalf("character: status %d, %v", status, doc)
	}
	start = time.Now()
	f.get(t, "/character")
	t.Logf("character: first request %v, second %v", cold, time.Since(start))
	c := doc["character"].(map[string]any)
	skills, perks := c["skills"].([]any), c["perks"].([]any)
	t.Logf("level %v, %d skills, %d perks", c["level"], len(skills), len(perks))
	if c["level"] != doc["save"].(map[string]any)["level"] {
		t.Errorf("character %v disagrees with its save's summary %v", c, doc["save"])
	}
	if len(skills) == 0 || len(perks) == 0 {
		t.Error("no skills or no perks")
	}
	for _, s := range skills {
		if level := s.(map[string]any)["level"].(float64); level < 0 || level > 60 {
			t.Errorf("skill %v", s)
		}
	}
	for _, k := range perks {
		if rank := k.(map[string]any)["rank"].(float64); rank < 1 || rank > 5 || k.(map[string]any)["id"] == "" {
			t.Errorf("perk %v", k)
		}
	}
	if len(skills) != 5 || slices.ContainsFunc(skills, func(s any) bool { return s.(map[string]any)["name"] == nil }) {
		t.Errorf("%d skills, want the five current ones, each named", len(skills))
	}
	trees, _ := c["trees"].([]any)
	sidecar := sidecarOf(t, filepath.Join(profile, savesPath, doc["save"].(map[string]any)["folder"].(string)))
	full, owned, all, compared := 0, 0, 0, 0
	for _, tr := range trees {
		tr := tr.(map[string]any)
		// The sidecar holds an attribute under its stat's name with a small first letter.
		stat := tr["attribute"].(string)
		if v, ok := sidecar[strings.ToLower(stat[:1])+stat[1:]].(float64); ok {
			compared++
			if math.Round(v) != tr["level"] {
				t.Errorf("tree %s: level %v, the sidecar says %v", tr["name"], tr["level"], v)
			}
		}
		tiers := tr["tiers"].([]any)
		if len(tiers) == 4 {
			full++
		}
		for _, ti := range tiers {
			if ti := ti.(map[string]any); ti["requires"].(float64) > 0 && ti["name"] == nil {
				t.Errorf("tree %s: a tier requiring %v is unnamed", tr["name"], ti["requires"])
			}
			for _, k := range ti.(map[string]any)["perks"].([]any) {
				k := k.(map[string]any)
				all++
				if k["rank"].(float64) > 0 {
					owned++
				}
				if k["name"] == "" || k["rank"].(float64) > k["maxRank"].(float64) || len(k["levels"].([]any)) == 0 {
					t.Errorf("perk %d is unnamed, ranked beyond its levels or without levels", all)
				}
			}
		}
	}
	t.Logf("%d trees, %d with four tiers, %d perks, %d owned", len(trees), full, all, owned)
	if compared < full {
		t.Errorf("%d trees' levels found in the sidecar, want at least the %d with four tiers", compared, full)
	}
	if len(trees) < 5 || len(trees) > 6 || full != 5 || owned != len(perks) {
		t.Errorf("%d trees, %d with four tiers, %d perks owned in them of the %d the save lists; %v", len(trees), full, owned, len(perks), c["treesUnavailable"])
	}
	finishMap()
}

func sidecarOf(t *testing.T, dir string) map[string]any {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join(dir, "metadata.9.json"))
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Data struct{ Metadata map[string]any }
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	return doc.Data.Metadata
}
