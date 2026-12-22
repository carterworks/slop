package sim

import (
	"encoding/binary"
	"encoding/json"
	"fmt"
	"hash/fnv"
	"image/png"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

var start = time.Date(2031, 5, 4, 9, 0, 0, 0, time.UTC)

func newGame(t *testing.T, mutate ...func(*Options)) (*Game, Options) {
	t.Helper()
	root := t.TempDir()
	opt := Options{Install: filepath.Join(root, "install"), Saves: filepath.Join(root, "profile", "saves"), Seed: 7, Start: start}
	for _, m := range mutate {
		m(&opt)
	}
	g, err := New(opt)
	if err != nil {
		t.Fatal(err)
	}
	return g, opt
}

func step(t *testing.T, g *Game, d time.Duration) {
	t.Helper()
	if err := g.Step(d); err != nil {
		t.Fatal(err)
	}
}

func readJSON(t *testing.T, path string, v any) {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(b, v); err != nil {
		t.Fatalf("%s: %v\n%s", path, err, b)
	}
}

type stateFile struct {
	Rendering bool `json:"rendering"`
	Players   []struct {
		Name    string  `json:"name"`
		Local   bool    `json:"local"`
		X       float64 `json:"x"`
		Z       float64 `json:"z"`
		Heading float64 `json:"heading"`
	} `json:"players"`
	Vehicles []struct {
		Name string  `json:"name"`
		X    float64 `json:"x"`
		Z    float64 `json:"z"`
	} `json:"vehicles"`
	Found int      `json:"found"`
	Map   *mapInfo `json:"map"`
}

func readState(t *testing.T, opt Options) stateFile {
	var s stateFile
	readJSON(t, filepath.Join(opt.Install, "adapter", "state.json"), &s)
	return s
}

func TestStateIsCompleteAtEveryStepAndTheCourierMoves(t *testing.T) {
	g, opt := newGame(t)
	step(t, g, time.Second)
	first := readState(t, opt)
	for range 600 {
		step(t, g, time.Second)
		readState(t, opt)
	}
	last := readState(t, opt)
	if len(last.Players) < 2 || !last.Players[0].Local || len(last.Vehicles) != 1 {
		t.Fatalf("players or vehicles missing: %+v", last)
	}
	if first.Players[0].X == last.Players[0].X && first.Players[0].Z == last.Players[0].Z {
		t.Fatal("courier did not move")
	}
	if last.Found&1 == 0 || last.Found < 3 {
		t.Fatalf("found mask %b", last.Found)
	}
	var places []struct{ ID, Name string }
	readJSON(t, filepath.Join(opt.Install, "adapter", "places.json"), &places)
	if len(places) != 8 {
		t.Fatalf("places: %v", places)
	}
}

func TestTilesAppearAfterTheRenderDelayAndRenderAgainWhenDeleted(t *testing.T) {
	g, opt := newGame(t)
	tiles := filepath.Join(opt.Install, "adapter", "tiles")
	step(t, g, 4*time.Second)
	if s := readState(t, opt); !s.Rendering || s.Map != nil {
		t.Fatalf("before the render: %+v", s)
	}
	if _, err := os.Stat(tiles); err == nil {
		t.Fatal("tiles exist before the render")
	}
	step(t, g, time.Second)
	s := readState(t, opt)
	if s.Rendering || s.Map == nil || s.Map.MaxZoom != 2 {
		t.Fatalf("after the render: %+v", s)
	}
	var onDisk mapInfo
	readJSON(t, filepath.Join(opt.Install, "adapter", "map.json"), &onDisk)
	if onDisk != *s.Map {
		t.Fatalf("map.json %+v, state %+v", onDisk, *s.Map)
	}
	for z := 0; z <= s.Map.MaxZoom; z++ {
		for x := range 1 << z {
			for y := range 1 << z {
				f, err := os.Open(filepath.Join(tiles, fmt.Sprint(z), fmt.Sprint(x), fmt.Sprintf("%d.png", y)))
				if err != nil {
					t.Fatal(err)
				}
				cfg, err := png.DecodeConfig(f)
				f.Close()
				if err != nil || cfg.Width != 256 || cfg.Height != 256 {
					t.Fatalf("tile %d/%d/%d: %v %+v", z, x, y, err, cfg)
				}
			}
		}
	}

	again, _ := New(opt)
	step(t, again, time.Second)
	if kept := readState(t, opt); kept.Map == nil || kept.Map.Version != s.Map.Version {
		t.Fatalf("restart with tiles present: %+v", kept.Map)
	}

	if err := os.RemoveAll(tiles); err != nil {
		t.Fatal(err)
	}
	again, _ = New(opt)
	step(t, again, 10*time.Second)
	if redone := readState(t, opt); redone.Map == nil || redone.Map.Version == s.Map.Version {
		t.Fatalf("restart without tiles: %+v", redone.Map)
	}
}

type savedCard struct {
	Name        string  `json:"name"`
	Playthrough string  `json:"playthrough"`
	X           float64 `json:"x"`
	Z           float64 `json:"z"`
	Level       int     `json:"level"`
	PlaySeconds int     `json:"playSeconds"`
	Tracked     string  `json:"tracked"`
	Saved       string  `json:"saved"`
}

func readSave(t *testing.T, opt Options, folder string) (savedCard, []byte) {
	t.Helper()
	var s savedCard
	readJSON(t, filepath.Join(opt.Saves, folder, "metadata.json"), &s)
	dat, err := os.ReadFile(filepath.Join(opt.Saves, folder, "save.dat"))
	if err != nil {
		t.Fatal(err)
	}
	return s, dat
}

func le32(b []byte) uint32 { return binary.LittleEndian.Uint32(b) }

func TestSavesRotateAndTheTrackedHashMatchesTheSidecar(t *testing.T) {
	g, opt := newGame(t)
	step(t, g, 250*time.Second)
	quickEarly, _ := readSave(t, opt, "QuickSave")
	step(t, g, 350*time.Second)

	quick, _ := readSave(t, opt, "QuickSave")
	if quick.PlaySeconds != 600 || quickEarly.PlaySeconds != 200 {
		t.Fatalf("quick-save not overwritten in place: %d then %d", quickEarly.PlaySeconds, quick.PlaySeconds)
	}
	seen := map[int]bool{}
	for i := 1; i <= 3; i++ {
		s, _ := readSave(t, opt, fmt.Sprintf("AutoSave-%d", i))
		seen[s.PlaySeconds] = true
	}
	if len(seen) != 3 || !seen[600] || !seen[480] || !seen[360] {
		t.Fatalf("autosave rotation: %v", seen)
	}
	if _, err := os.Stat(filepath.Join(opt.Saves, "AutoSave-4")); err == nil {
		t.Fatal("a fourth autosave folder")
	}
	manual, _ := readSave(t, opt, "ManualSave-2")
	old, oldDat := readSave(t, opt, "OldRun-Final")
	if manual.Playthrough == old.Playthrough || old.Tracked != "" || le32(oldDat[12:]) != 0 {
		t.Fatalf("old playthrough: %+v", old)
	}

	newest, dat := readSave(t, opt, "AutoSave-3")
	if string(dat[:4]) != "HRBR" || binary.LittleEndian.Uint16(dat[4:]) != 1 {
		t.Fatalf("header %q", dat[:8])
	}
	count := int(le32(dat[8:]))
	if len(dat) != 16+16*count {
		t.Fatalf("size %d for %d records", len(dat), count)
	}
	done := 0
	for i := range count {
		if dat[16+16*i+4] == 2 {
			done++
		}
	}
	if done == 0 {
		t.Fatal("no quest has succeeded after ten minutes")
	}
	h := fnv.New32a()
	h.Write([]byte(newest.Tracked))
	if newest.Tracked == "" || le32(dat[12:]) != h.Sum32() {
		t.Fatalf("tracked %q hash %08x, want %08x", newest.Tracked, le32(dat[12:]), h.Sum32())
	}
	if newest.Level < 2 || newest.Saved != start.Add(600*time.Second).Format(time.RFC3339) {
		t.Fatalf("sidecar %+v", newest)
	}
}

type localisation struct {
	Language string            `json:"language"`
	Entries  map[string]string `json:"entries"`
}

type modFile struct {
	Name         string                       `json:"name"`
	Quests       []json.RawMessage            `json:"quests"`
	Localisation map[string]map[string]string `json:"localization"`
}

func TestEveryJournalPathAndKeyCanBeNamed(t *testing.T) {
	g, opt := newGame(t)
	step(t, g, 130*time.Second)
	var journal struct {
		Quests []struct {
			ID         string `json:"id"`
			Key        string `json:"key"`
			Type       string `json:"type"`
			Objectives []struct {
				ID       string `json:"id"`
				Key      string `json:"key"`
				Optional bool   `json:"optional"`
				Total    int    `json:"counterTotal"`
			} `json:"objectives"`
		} `json:"quests"`
	}
	readJSON(t, filepath.Join(opt.Install, "data", "journal.json"), &journal)
	var mod modFile
	readJSON(t, filepath.Join(opt.Install, "mods", "lamplighter.mod.json"), &mod)
	if len(mod.Quests) != 1 || mod.Name == "" {
		t.Fatalf("mod: %+v", mod)
	}

	hashes := map[uint32]bool{}
	keys := map[string]bool{}
	var optional, counters int
	for _, q := range journal.Quests {
		hashes[pathHash(q.ID)] = true
		keys[q.Key] = true
		for _, o := range q.Objectives {
			hashes[pathHash(q.ID+"/"+o.ID)] = true
			keys[o.Key] = true
			if o.Optional {
				optional++
			}
			if o.Total > 0 {
				counters++
			}
		}
	}
	if optional == 0 || counters == 0 {
		t.Fatalf("optional %d counters %d", optional, counters)
	}
	hashes[pathHash("lamplighter")], hashes[pathHash("lamplighter/light")] = true, true
	keys["mod.lamplighter.title"], keys["mod.lamplighter.light"] = true, true

	_, dat := readSave(t, opt, "AutoSave-2")
	for i := range int(le32(dat[8:])) {
		if h := le32(dat[16+16*i:]); !hashes[h] {
			t.Fatalf("record %d: hash %08x is in no journal path", i, h)
		}
	}

	for _, lang := range []string{"en-us", "de-de"} {
		var table localisation
		readJSON(t, filepath.Join(opt.Install, "data", "localization", lang+".json"), &table)
		if table.Language != lang {
			t.Fatalf("%s: %+v", lang, table.Language)
		}
		for k := range keys {
			if table.Entries[k] == "" && mod.Localisation[lang][k] == "" {
				t.Fatalf("%s lacks %s", lang, k)
			}
		}
	}
	var en, de localisation
	readJSON(t, filepath.Join(opt.Install, "data", "localization", "en-us.json"), &en)
	readJSON(t, filepath.Join(opt.Install, "data", "localization", "de-de.json"), &de)
	if en.Entries["parcel_1.collect"] == de.Entries["parcel_1.collect"] {
		t.Fatal("the second language repeats the first")
	}

	var settings struct {
		Language string `json:"language"`
	}
	readJSON(t, filepath.Join(filepath.Dir(opt.Saves), "user_settings.json"), &settings)
	if settings.Language != "en-us" {
		t.Fatalf("language %q", settings.Language)
	}
}

func TestTheBrokenModAppearsOnlyWhenAsked(t *testing.T) {
	_, plain := newGame(t)
	if _, err := os.Stat(filepath.Join(plain.Install, "mods", "broken.mod.json")); err == nil {
		t.Fatal("broken mod without being asked")
	}
	_, opt := newGame(t, func(o *Options) { o.BrokenMod = true; o.Language = "de-de" })
	data, err := os.ReadFile(filepath.Join(opt.Install, "mods", "broken.mod.json"))
	if err != nil {
		t.Fatal(err)
	}
	if json.Valid(data) {
		t.Fatalf("broken mod is valid JSON: %s", data)
	}
	var settings struct {
		Language string `json:"language"`
	}
	readJSON(t, filepath.Join(filepath.Dir(opt.Saves), "user_settings.json"), &settings)
	if settings.Language != "de-de" {
		t.Fatalf("language %q", settings.Language)
	}
}

func TestTheSameSeedWritesTheSameFiles(t *testing.T) {
	snapshot := func(seed int64) map[string]string {
		g, opt := newGame(t, func(o *Options) { o.Seed = seed })
		step(t, g, 600*time.Second)
		root := filepath.Dir(opt.Install)
		files := map[string]string{}
		err := filepath.WalkDir(root, func(p string, d os.DirEntry, err error) error {
			if err != nil || d.IsDir() {
				return err
			}
			b, err := os.ReadFile(p)
			rel, _ := filepath.Rel(root, p)
			files[rel] = string(b)
			return err
		})
		if err != nil {
			t.Fatal(err)
		}
		return files
	}
	a, b := snapshot(7), snapshot(7)
	if len(a) < 40 {
		t.Fatalf("only %d files", len(a))
	}
	for name, content := range a {
		if b[name] != content {
			t.Fatalf("%s differs between runs of the same seed", name)
		}
	}
	if other := snapshot(8); other[filepath.Join("install", "adapter", "state.json")] == a[filepath.Join("install", "adapter", "state.json")] {
		t.Fatal("a different seed wrote the same state")
	}
}

func TestATornStateIsLeftInPlaceOnce(t *testing.T) {
	g, opt := newGame(t)
	step(t, g, time.Second)
	g.TearNextState()
	step(t, g, time.Second)
	path := filepath.Join(opt.Install, "adapter", "state.json")
	data, err := os.ReadFile(path)
	if err != nil || len(data) == 0 || json.Valid(data) {
		t.Fatalf("expected a torn file, got %q (%v)", data, err)
	}
	if _, err := os.Stat(path + ".tmp"); err == nil {
		t.Fatal("a temp file was left behind")
	}
	step(t, g, time.Second)
	readState(t, opt)
}

func TestDyingInTheMiddleOfASaveTruncatesItsDataAndStopsTheGame(t *testing.T) {
	g, opt := newGame(t)
	step(t, g, 119*time.Second)
	g.CrashDuringNextSave()
	step(t, g, time.Second)
	card, dat := readSave(t, opt, "AutoSave-2")
	if card.PlaySeconds != 120 || len(dat) >= 16+16*int(le32(dat[8:])) {
		t.Fatalf("sidecar %+v, %d bytes of save.dat", card, len(dat))
	}
	before, _ := os.ReadFile(filepath.Join(opt.Install, "adapter", "state.json"))
	step(t, g, 300*time.Second)
	after, _ := os.ReadFile(filepath.Join(opt.Install, "adapter", "state.json"))
	if string(before) != string(after) {
		t.Fatal("the game kept writing after dying")
	}
	if _, err := os.Stat(filepath.Join(opt.Saves, "QuickSave")); err == nil {
		t.Fatal("a save was written after dying")
	}
}

func TestAClosedGameLeavesItsFilesAsTheyWere(t *testing.T) {
	g, opt := newGame(t)
	step(t, g, 10*time.Second)
	g.Close()
	path := filepath.Join(opt.Install, "adapter", "state.json")
	before, _ := os.ReadFile(path)
	info, _ := os.Stat(path)
	step(t, g, 500*time.Second)
	after, _ := os.ReadFile(path)
	if string(before) != string(after) {
		t.Fatal("state.json changed after Close")
	}
	if !info.ModTime().Equal(start.Add(10 * time.Second)) {
		t.Fatalf("modification time %v is not the simulated time", info.ModTime())
	}
	if _, err := os.Stat(filepath.Join(opt.Saves, "AutoSave-3")); err == nil {
		t.Fatal("a save was written after Close")
	}
}

func recordState(dat []byte, path string) byte {
	for i := range int(le32(dat[8:])) {
		if le32(dat[16+16*i:]) == pathHash(path) {
			return dat[16+16*i+4]
		}
	}
	return 255
}

func TestTheModQuestStartsEarlyAndIsFinishedInTheOldRun(t *testing.T) {
	g, opt := newGame(t)
	step(t, g, 5*time.Minute)
	_, dat := readSave(t, opt, "ManualSave-1")
	if got := recordState(dat, "lamplighter"); got != active {
		t.Errorf("lamplighter state %d", got)
	}
	if got := recordState(dat, "lamplighter/light"); got != active {
		t.Errorf("lamplighter/light state %d", got)
	}
	_, old := readSave(t, opt, "OldRun-Final")
	for _, p := range []string{"lamplighter", "lamplighter/light"} {
		if got := recordState(old, p); got != succeeded {
			t.Errorf("old run %s state %d", p, got)
		}
	}
}

func TestNoTwoSavesOfTheSameKindShareAModificationTime(t *testing.T) {
	g, opt := newGame(t)
	step(t, g, 20*time.Minute)
	dirs, err := os.ReadDir(opt.Saves)
	if err != nil {
		t.Fatal(err)
	}
	type stamp struct {
		mod  time.Time
		kind string
	}
	seen := map[stamp]string{}
	for _, d := range dirs {
		info, err := os.Stat(filepath.Join(opt.Saves, d.Name(), "save.dat"))
		if err != nil {
			t.Fatal(err)
		}
		kind, _, _ := strings.Cut(d.Name(), "-")
		kind = strings.TrimSuffix(kind, "Save")
		key := stamp{info.ModTime(), kind}
		if other, ok := seen[key]; ok {
			t.Errorf("%s and %s modified at %v", other, d.Name(), key.mod)
		}
		seen[key] = d.Name()
	}
}
