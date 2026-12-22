package deeprockgalactic

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"sync/atomic"
	"testing"
	"testing/fstest"
	"time"

	"gbsp/core"
	"gbsp/core/coretest"
	"gbsp/games/deep-rock-galactic/gamedata"
	"gbsp/games/deep-rock-galactic/gamedata/gamedatatest"
	"gbsp/games/deep-rock-galactic/gvas"
	"gbsp/games/deep-rock-galactic/save"
	"gbsp/games/deep-rock-galactic/save/savetest"
)

var (
	digger, builder, drone = gvas.Guid{1}, gvas.Guid{2}, gvas.Guid{3}
	blueRock, plainRock    = gvas.Guid{4}, gvas.Guid{5}
	lostRock               = gvas.Guid{15}
	rocks, oldRocks        = gvas.Guid{6}, gvas.Guid{16}
	asClass, oddText       = gvas.Guid{7}, gvas.Guid{8}
)

func madeUpData() gamedata.Data {
	return gamedata.Data{
		Classes: []gamedata.Class{
			{ID: digger, Name: "Digger", Object: "DiggerID"},
			{ID: builder, Name: "Builder", Object: "BuilderID"},
		},
		Unplayable: map[gvas.Guid]bool{drone: true},
		LevelXP:    []int{100, 200, 0},
		Resources: map[gvas.Guid]gamedata.Resource{
			blueRock:  {Name: "Blue Rock", Crafting: true, Color: "#1020F0"},
			plainRock: {Name: "Plain Rock"},
		},
		Seasons: map[gvas.Guid]gamedata.Season{
			rocks:    {Name: "Season of Rocks", Number: 2, Levels: 3},
			oldRocks: {Name: "Older Season", Number: 1, Levels: 3},
		},
		SeasonXP: 1000,
		Challenges: map[gvas.Guid]gamedata.Challenge{
			asClass: {Text: "Finish {wins} tasks as {stat1name} or {stat2name}", Stats: []string{"Digger", "Builder", "Drone"}},
			oddText: {Text: "Finish {wins} tasks in {place}"},
		},
	}
}

func madeUpSave() savetest.Save {
	return savetest.Save{
		Classes: []savetest.Class{
			{ID: digger, XP: 100, Promotions: 1},
			{ID: builder, XP: 400},
			{ID: drone, XP: 50},
		},
		Credits: 900, PerkPoints: 2, PlayTime: 3600.4,
		Resources: []savetest.Amount{{ID: plainRock, Amount: 7}, {ID: blueRock, Amount: 12.6}, {ID: lostRock, Amount: 1}},
		Seasons: []savetest.Season{
			{ID: oldRocks, XP: 99999},
			{ID: rocks, XP: 1250, Scrip: 3, Challenges: []savetest.Challenge{
				{ID: asClass, Stats: []int{0, 1}, Done: 1, Of: 3, XP: 500},
				{ID: oddText, Stats: []int{0}, Of: 1, Scrip: 1},
			}},
		},
		ActiveSeason: 2,
		LastPlayed:   "/Game/Characters/BuilderID.BuilderID",
	}
}

func wantDocument(saved time.Time) progress {
	return progress{
		Saved: saved.UTC(), PlayTime: 3600, Credits: 900, PerkPoints: 2,
		Classes: []class{
			{Name: "Digger", Level: 2, Promotions: 1, XP: 0, XPForNext: 200},
			{Name: "Builder", Level: 3, XPForNext: 0, XP: 100, LastPlayed: true},
		},
		Season: &season{Name: "Season of Rocks", Number: 2, Level: 2, Levels: 3, XP: 250, XPForNext: 1000, Scrip: 3,
			Challenges: []challenge{{Text: "Finish 3 tasks as Digger or Builder", Done: 1, Of: 3, XP: 500}}},
		Resources: []resource{{Name: "Blue Rock", Amount: 13, Crafting: true, Color: "#1020F0"}, {Name: "Plain Rock", Amount: 7}},
		// The resource the game does not name, and the challenge whose text asks for a {place}.
		Unnamed: 2,
	}
}

type fixture struct {
	install string
	server  *httptest.Server
	loads   atomic.Int32
	fail    atomic.Bool
	panics  atomic.Bool
}

// newFixture serves the plugin over HTTP with a made-up install holding the game's packages and a
// save, and its cache in a folder of its own on every platform.
func newFixture(t *testing.T, cache string) *fixture {
	t.Helper()
	f := &fixture{install: t.TempDir()}
	if err := gamedatatest.Install(f.install, madeUpData()); err != nil {
		t.Fatal(err)
	}
	f.writeSave(t, madeUpSave().Bytes())
	return f.serve(t, cache)
}

// serve starts another hub on the same install, with its cache in cache.
func (f *fixture) serve(t *testing.T, cache string) *fixture {
	t.Helper()
	t.Setenv("XDG_CACHE_HOME", cache)
	t.Setenv("LocalAppData", cache)
	t.Setenv("HOME", cache)
	f = &fixture{install: f.install}
	g := Game
	g.Client = fstest.MapFS{"index.html": {Data: []byte("client")}}
	g.NewReader = func() core.Reader {
		return newReader(func(paks []string, progress func(float64)) (gamedata.Data, error) {
			f.loads.Add(1)
			if f.panics.Load() {
				panic("made-up bug")
			}
			if f.fail.Load() {
				return gamedata.Data{}, errors.New("made-up failure")
			}
			return gamedata.Load(paks, progress)
		})
	}
	h, err := g.Handler(func() core.Folders { return core.Folders{Install: f.install} }, g.Client)
	if err != nil {
		t.Fatal(err)
	}
	f.server = httptest.NewServer(h)
	t.Cleanup(f.server.Close)
	return f
}

func (f *fixture) savePath() string {
	return filepath.Join(f.install, gamedatatest.Project, "Saved", "SaveGames", "12345_Player.sav")
}

func (f *fixture) writeSave(t *testing.T, b []byte) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(f.savePath()), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(f.savePath(), b, 0o644); err != nil {
		t.Fatal(err)
	}
}

func (f *fixture) get(t *testing.T) (int, []byte) {
	t.Helper()
	return f.ask(t, coretest.GetTwice)
}

// getOnce is for the request that starts a read of the game's data: a second one at the same
// moment could see that read end before the first is answered.
func (f *fixture) getOnce(t *testing.T) (int, []byte) {
	t.Helper()
	return f.ask(t, http.Get)
}

func (f *fixture) ask(t *testing.T, get func(string) (*http.Response, error)) (int, []byte) {
	t.Helper()
	res, err := get(f.server.URL + "/progress")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var body json.RawMessage
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil {
		t.Fatal(err)
	}
	return res.StatusCode, body
}

// ready asks until the game's data is read, as the client does.
func (f *fixture) ready(t *testing.T) progress {
	t.Helper()
	for deadline := time.Now().Add(time.Minute); time.Now().Before(deadline); {
		code, body := f.get(t)
		switch code {
		case http.StatusAccepted:
			time.Sleep(10 * time.Millisecond)
			continue
		case http.StatusOK:
			var p progress
			if err := json.Unmarshal(body, &p); err != nil {
				t.Fatal(err)
			}
			return p
		}
		t.Fatalf("got %d %s", code, body)
	}
	t.Fatal("still building")
	return progress{}
}

func TestProgressJoinsTheSaveAndTheGamesData(t *testing.T) {
	f := newFixture(t, t.TempDir())
	if code, _ := f.getOnce(t); code != http.StatusAccepted {
		t.Fatalf("first request: got %d, want the game's data being read", code)
	}
	got := f.ready(t)
	info, _ := os.Stat(f.savePath())
	if want := wantDocument(info.ModTime()); !reflect.DeepEqual(got, want) {
		t.Fatalf("got  %+v\nwant %+v", got, want)
	}
}

func TestTheGamesDataIsReadOnceAndCached(t *testing.T) {
	cache := t.TempDir()
	f := newFixture(t, cache)
	f.ready(t)
	f.ready(t)
	if n := f.loads.Load(); n != 1 {
		t.Fatalf("read the packages %d times", n)
	}
	again := f.serve(t, cache)
	if code, _ := again.get(t); code != http.StatusOK {
		t.Fatalf("a second hub: got %d, want the data from the cache", code)
	}
	if n := again.loads.Load(); n != 0 {
		t.Fatalf("a second hub read the packages %d times", n)
	}
	other := newFixture(t, cache)
	if code, _ := other.getOnce(t); code != http.StatusAccepted {
		t.Fatalf("another install's packages were taken from the cache: %d", code)
	}
	// Its read writes the cache, which must end before the test's folders are removed.
	other.ready(t)
}

func TestAGameUpdateIsReadAgain(t *testing.T) {
	f := newFixture(t, t.TempDir())
	f.ready(t)
	paks, _ := gamedata.Paks(f.install)
	later := time.Now().Add(time.Hour)
	if err := os.Chtimes(paks[0], later, later); err != nil {
		t.Fatal(err)
	}
	if code, _ := f.getOnce(t); code != http.StatusAccepted {
		t.Fatalf("after an update: got %d, want the data read again", code)
	}
	f.ready(t)
	if n := f.loads.Load(); n != 2 {
		t.Fatalf("read the packages %d times", n)
	}
}

func TestAFailedReadIsNotRepeatedOnEveryPoll(t *testing.T) {
	for _, panics := range []bool{false, true} {
		f := newFixture(t, t.TempDir())
		f.fail.Store(true)
		f.panics.Store(panics)
		failedOnce(t, f)
	}
}

// failedOnce sees the read of the game's data fail, as a 503, and not be tried again at once.
func failedOnce(t *testing.T, f *fixture) {
	var code int
	var body []byte
	for range 100 {
		if code, body = f.get(t); code != http.StatusAccepted {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	if code != http.StatusServiceUnavailable {
		t.Fatalf("got %d %s", code, body)
	}
	f.get(t)
	if n := f.loads.Load(); n != 1 {
		t.Fatalf("read the packages %d times", n)
	}
}

func TestASaveBeingWrittenServesTheLastOneRead(t *testing.T) {
	f := newFixture(t, t.TempDir())
	want := f.ready(t)
	b := madeUpSave().Bytes()
	f.writeSave(t, b[:len(b)/2])
	later := time.Now().Add(time.Minute)
	os.Chtimes(f.savePath(), later, later)
	if got := f.ready(t); !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v\nwant the last save read, %+v", got, want)
	}

	fresh := newFixture(t, t.TempDir())
	fresh.writeSave(t, b[:len(b)/2])
	if code, body := fresh.get(t); code != http.StatusServiceUnavailable {
		t.Fatalf("a damaged save and none read before: got %d %s", code, body)
	}
}

func TestWhatIsMissingIsSaidInASentence(t *testing.T) {
	f := newFixture(t, t.TempDir())
	if err := os.Remove(f.savePath()); err != nil {
		t.Fatal(err)
	}
	if code, body := f.get(t); code != http.StatusServiceUnavailable {
		t.Fatalf("no save: got %d %s", code, body)
	}
	p := &plugin{}
	if _, err := p.progressDocument(core.Folders{}, nil); err == nil {
		t.Fatal("no install folder: no error")
	}
}

// GBSP_DEEP_ROCK_GALACTIC_INSTALL names the game's install folder, whose newest player save is
// read with an empty cache. Everything the save holds must be named by the game's data.
func TestRealProgress(t *testing.T) {
	install := os.Getenv("GBSP_DEEP_ROCK_GALACTIC_INSTALL")
	if install == "" {
		t.Skip("set GBSP_DEEP_ROCK_GALACTIC_INSTALL to the game's install folder")
	}
	f := (&fixture{install: install}).serve(t, t.TempDir())
	p := f.ready(t)
	if p.Unnamed != 0 {
		t.Errorf("%d things in the save are not named", p.Unnamed)
	}
	if len(p.Classes) < 4 {
		t.Fatalf("%d classes", len(p.Classes))
	}
	last := 0
	for _, c := range p.Classes {
		if c.Name == "" || c.Level < 1 || c.XP < 0 || (c.XPForNext > 0 && c.XP >= c.XPForNext) {
			t.Errorf("class %+v", c)
		}
		if c.LastPlayed {
			last++
		}
	}
	if last > 1 {
		t.Errorf("%d classes were played last", last)
	}
	if p.Season == nil || p.Season.Name == "" || p.Season.Level < 1 {
		t.Fatalf("season %+v: %s", p.Season, p.SeasonUnavailable)
	}
	if len(p.Resources) == 0 {
		t.Error("no resources")
	}
	t.Logf("%d classes, %d challenges, %d resources", len(p.Classes), len(p.Season.Challenges), len(p.Resources))
}

func TestASaveStillUnreadableAfterItWasWrittenIsReported(t *testing.T) {
	f := newFixture(t, t.TempDir())
	f.ready(t)
	b := madeUpSave().Bytes()
	f.writeSave(t, b[:len(b)/2])
	earlier := time.Now().Add(-time.Hour)
	os.Chtimes(f.savePath(), earlier, earlier)
	if code, body := f.get(t); code != http.StatusServiceUnavailable {
		t.Fatalf("got %d %s, want the save reported unreadable", code, body)
	}
}

func TestASeasonNotInTheGamesDataIsSaidToBeMissing(t *testing.T) {
	s := madeUpSave()
	s.ActiveSeason = 9
	p, err := save.Parse(s.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	doc := document(p, madeUpData(), time.Now())
	if doc.Season != nil || doc.SeasonUnavailable == "" {
		t.Fatalf("season %+v, unavailable %q", doc.Season, doc.SeasonUnavailable)
	}
	p.ActiveSeason = 0
	if doc := document(p, madeUpData(), time.Now()); doc.Season != nil || doc.SeasonUnavailable != "" {
		t.Fatalf("no season: season %+v, unavailable %q", doc.Season, doc.SeasonUnavailable)
	}
}
