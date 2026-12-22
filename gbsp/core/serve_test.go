package core_test

import (
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"testing/fstest"
	"time"

	"gbsp/core"
)

func declaredGame() core.Game {
	return core.Game{
		ID:     "declared",
		Name:   "Declared",
		Client: fstest.MapFS{"index.html": {Data: []byte("declared client")}},
		StateFiles: core.StateFiles{
			Dir: "mods/gbsp-out",
			Documents: map[string]core.Document{
				"state":  {File: "state.json", Default: `{"default":true}`},
				"places": {File: "lists/places.json", Default: `[]`},
			},
			Tiles: "tiles",
		},
		Adapter: writingAdapter,
		Tiers:   core.Tiers{Live: "What the adapter writes."},
	}
}

// writingAdapter is there because core refuses a game that declares state files and no adapter to
// write them.
var writingAdapter = core.Adapter{Files: []core.AdapterFile{{Path: "mods/gbsp-out/mod.lua", Content: func() ([]byte, error) { return []byte("mod"), nil }}}}

func serveGame(t *testing.T, g core.Game, f core.Folders) string {
	t.Helper()
	h, err := g.Handler(func() core.Folders { return f }, g.Client)
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)
	return srv.URL + "/"
}

func getResponse(t *testing.T, url string) (*http.Response, string) {
	t.Helper()
	res, err := http.Get(url)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	return res, string(body)
}

func TestStateFilesAreServedFromTheInstallFolder(t *testing.T) {
	install := t.TempDir()
	url := serveGame(t, declaredGame(), core.Folders{Install: install})
	if status, body := fetch(t, url); status != 200 || body != "declared client" {
		t.Fatalf("client: %d %q", status, body)
	}
	if status, body := fetch(t, url+"state"); status != 200 || body != `{"default":true}` {
		t.Fatalf("before the adapter writes: %d %q", status, body)
	}
	write(t, filepath.Join(install, "mods", "gbsp-out", "state.json"), `{"x":1}`)
	write(t, filepath.Join(install, "mods", "gbsp-out", "lists", "places.json"), `["quay"]`)
	res, body := getResponse(t, url+"state")
	if res.StatusCode != 200 || body != `{"x":1}` || res.Header.Get("Content-Type") != "application/json" || res.Header.Get("Last-Modified") == "" {
		t.Fatalf("state: %d %q %v", res.StatusCode, body, res.Header)
	}
	if _, body := fetch(t, url+"places"); body != `["quay"]` {
		t.Fatalf("places: %q", body)
	}
}

func TestStateFilesInProfileAndBeforeTheFolderIsFound(t *testing.T) {
	g := declaredGame()
	g.StateFiles.InProfile = true
	profile := t.TempDir()
	write(t, filepath.Join(profile, "mods", "gbsp-out", "state.json"), `{"profile":true}`)
	if _, body := fetch(t, serveGame(t, g, core.Folders{Install: t.TempDir(), Profile: profile})+"state"); body != `{"profile":true}` {
		t.Fatalf("in profile: %q", body)
	}
	if _, body := fetch(t, serveGame(t, g, core.Folders{})+"state"); body != `{"default":true}` {
		t.Fatalf("no folders: %q", body)
	}
}

func TestStateFileChangeIsAnnounced(t *testing.T) {
	core.SetDocumentIntervals(t, 10*time.Millisecond, time.Hour)
	install := t.TempDir()
	url := serveGame(t, declaredGame(), core.Folders{Install: install})
	lines := documents{t: t, url: url}.events()
	write(t, filepath.Join(install, "mods", "gbsp-out", "state.json"), `{"x":1}`)
	if got := nextData(t, lines); got != "data: state" {
		t.Fatalf("got %q", got)
	}
}

func TestStateFileTilesPreferAVIF(t *testing.T) {
	install := t.TempDir()
	tiles := filepath.Join(install, "mods", "gbsp-out", "tiles")
	write(t, filepath.Join(tiles, "1", "1", "0.png"), "png")
	write(t, filepath.Join(tiles, "1", "1", "0.avif"), "avif")
	write(t, filepath.Join(tiles, "0", "0", "0.png"), "png")
	write(t, filepath.Join(install, "mods", "gbsp-out", "state.json"), `{}`)
	url := serveGame(t, declaredGame(), core.Folders{Install: install})
	for path, want := range map[string]string{"any/1/1/0": "avif", "other/0/0/0": "png"} {
		res, body := getResponse(t, url+"tiles/"+path)
		if res.StatusCode != 200 || body != want || res.Header.Get("Cache-Control") != "public, max-age=31536000, immutable" ||
			res.Header.Get("Content-Type") != "image/"+want {
			t.Errorf("%s: %d %q %v", path, res.StatusCode, body, res.Header)
		}
	}
	for _, path := range []string{"v/1/1/1", "v/0/1/0", "v/0/0/1", "v/01/1/0", "v/1/01/0", "v/+1/1/0", "v/1/1/-0", "v/1/1/0.png",
		"v/31/0/0", "v/99999999999/0/0", "v/1/1", "v/1/1/0/0", "v/../../state.json", "v/..%2f..%2fstate/0/0"} {
		if status, _ := fetch(t, url+"tiles/"+path); status != 404 {
			t.Errorf("%s: %d", path, status)
		}
	}
	if status, _ := fetch(t, serveGame(t, declaredGame(), core.Folders{})+"tiles/v/0/0/0"); status != 404 {
		t.Errorf("no install folder: %d", status)
	}
}

func TestStateFilesFoundAfterStartAreServed(t *testing.T) {
	var install atomic.Pointer[string]
	install.Store(new(""))
	g := declaredGame()
	h, err := g.Handler(func() core.Folders { return core.Folders{Install: *install.Load()} }, g.Client)
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)
	url := srv.URL + "/"
	if _, body := fetch(t, url+"state"); body != `{"default":true}` {
		t.Fatalf("before install: %q", body)
	}

	dir := t.TempDir()
	install.Store(&dir)
	write(t, filepath.Join(dir, "mods", "gbsp-out", "state.json"), `{"found":true}`)
	write(t, filepath.Join(dir, "mods", "gbsp-out", "tiles", "0", "0", "0.png"), "png")
	if _, body := fetch(t, url+"state"); body != `{"found":true}` {
		t.Fatalf("state after install: %q", body)
	}
	if _, body := fetch(t, url+"tiles/v/0/0/0"); body != "png" {
		t.Fatalf("tile after install: %q", body)
	}
}

func TestOnlyGetIsAnswered(t *testing.T) {
	url := serveGame(t, declaredGame(), core.Folders{Install: t.TempDir()})
	res, err := http.Post(url+"state", "application/json", strings.NewReader("{}"))
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	if res.StatusCode != http.StatusMethodNotAllowed {
		t.Fatalf("POST: %d", res.StatusCode)
	}
}

func readerGame(r core.Reader) core.Game {
	return core.Game{
		ID:        "reading",
		Name:      "Reading",
		Client:    fstest.MapFS{"index.html": {Data: []byte("reading client")}},
		NewReader: func() core.Reader { return r },
		Tiers:     core.Tiers{Saves: "Saves."},
	}
}

func TestReaderDocumentsAreServedAsJSON(t *testing.T) {
	install := t.TempDir()
	url := serveGame(t, readerGame(core.Reader{Documents: map[string]core.Read{
		"saves": func(f core.Folders, q url.Values) (any, error) {
			return map[string]string{"install": filepath.Base(f.Install), "save": q.Get("save")}, nil
		},
	}}), core.Folders{Install: install})
	res, body := getResponse(t, url+"saves?save=a%20b")
	want := fmt.Sprintf(`{"install":%q,"save":"a b"}`+"\n", filepath.Base(install))
	if res.StatusCode != 200 || body != want || res.Header.Get("Content-Type") != "application/json" || res.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("%d %q %v", res.StatusCode, body, res.Header)
	}
}

func TestReaderErrorsChooseTheReply(t *testing.T) {
	var logged syncBuffer
	log.SetOutput(&logged)
	t.Cleanup(func() { log.SetOutput(os.Stderr) })
	failing := func(err error) core.Read {
		return func(core.Folders, url.Values) (any, error) { return nil, err }
	}
	url := serveGame(t, readerGame(core.Reader{Documents: map[string]core.Read{
		"missing":   failing(fmt.Errorf("looking: %w", core.NotFound("no such save"))),
		"waiting":   failing(core.Unavailable("the save is being written")),
		"building":  failing(fmt.Errorf("map: %w", core.Building(0.25))),
		"broken":    failing(errors.New("/home/player/secret.dat: bad header")),
		"unencoded": func(core.Folders, url.Values) (any, error) { return func() {}, nil },
	}}), core.Folders{})
	for path, want := range map[string]struct {
		status int
		body   string
	}{
		"missing":   {404, `{"error":"no such save"}`},
		"waiting":   {503, `{"error":"the save is being written"}`},
		"building":  {202, `{"building":true,"progress":0.25}`},
		"broken":    {500, `{"error":"the game plugin failed"}`},
		"unencoded": {500, `{"error":"the game plugin failed"}`},
	} {
		res, body := getResponse(t, url+path)
		if res.StatusCode != want.status || body != want.body+"\n" || res.Header.Get("Content-Type") != "application/json" {
			t.Errorf("%s: %d %q, want %d %q", path, res.StatusCode, body, want.status, want.body)
		}
	}
	if got := logged.String(); !strings.Contains(got, "reading: broken: /home/player/secret.dat: bad header") || !strings.Contains(got, "reading: unencoded: ") {
		t.Errorf("log %q", got)
	}
}

func TestReaderTilesChooseTheFolder(t *testing.T) {
	cache := t.TempDir()
	write(t, filepath.Join(cache, "v2", "0", "0", "0.png"), "png")
	url := serveGame(t, readerGame(core.Reader{Tiles: func(f core.Folders, version string) string {
		if version != "v2" || f.Install == "" {
			return ""
		}
		return filepath.Join(cache, version)
	}}), core.Folders{Install: t.TempDir()})
	if res, body := getResponse(t, url+"tiles/v2/0/0/0"); res.StatusCode != 200 || body != "png" || !strings.Contains(res.Header.Get("Cache-Control"), "immutable") {
		t.Fatalf("v2: %d %q", res.StatusCode, body)
	}
	if status, _ := fetch(t, url+"tiles/v1/0/0/0"); status != 404 {
		t.Fatalf("v1: %d", status)
	}
}

func TestATileVersionThatCouldLeaveItsFolderNeverReachesTheReader(t *testing.T) {
	var asked []string
	url := serveGame(t, readerGame(core.Reader{Tiles: func(_ core.Folders, version string) string {
		asked = append(asked, version)
		return ""
	}}), core.Folders{})
	for _, version := range []string{"..", ".", "..%2F..%2Fetc", `..%5C..%5Cx`, "C:%5Cx", "a%20b", "%2e%2e"} {
		if status, _ := fetch(t, url+"tiles/"+version+"/0/0/0"); status != 404 {
			t.Errorf("%s: %d", version, status)
		}
	}
	fetch(t, url+"tiles/v1.2_a-b/0/0/0")
	if len(asked) != 1 || asked[0] != "v1.2_a-b" {
		t.Fatalf("the reader was asked for %q", asked)
	}
}

func TestAPanickingGamePluginLeavesTheOthersServing(t *testing.T) {
	var logged syncBuffer
	log.SetOutput(&logged)
	t.Cleanup(func() { log.SetOutput(os.Stderr) })
	panicking := readerGame(core.Reader{
		Documents: map[string]core.Read{"saves": func(core.Folders, url.Values) (any, error) { panic("save parser fell over") }},
		Tiles:     func(core.Folders, string) string { panic("tile lookup fell over") },
	})
	panicking.ID = "panicking"
	healthy := readerGame(core.Reader{Documents: map[string]core.Read{
		"saves": func(core.Folders, url.Values) (any, error) { return []string{"ok"}, nil },
	}})
	srv := httptest.NewServer(handler(t, core.Hub{Games: []core.Game{panicking, healthy}}))
	t.Cleanup(srv.Close)
	url := srv.URL + "/"
	for _, path := range []string{"panicking/saves", "panicking/tiles/v/0/0/0"} {
		if status, body := fetch(t, url+path); status != 500 || body != `{"error":"the game plugin failed"}`+"\n" {
			t.Errorf("%s: %d %q", path, status, body)
		}
	}
	if status, body := fetch(t, url+"reading/saves"); status != 200 || body != `["ok"]`+"\n" {
		t.Fatalf("healthy game: %d %q", status, body)
	}
	if got := logged.String(); !strings.Contains(got, "panicking: saves: ") || !strings.Contains(got, "save parser fell over") ||
		!strings.Contains(got, "panicking: tiles: ") || !strings.Contains(got, "tile lookup fell over") {
		t.Errorf("log %q", got)
	}
}

func TestInvalidServingDeclarationsStopTheHub(t *testing.T) {
	read := func(core.Folders, url.Values) (any, error) { return nil, nil }
	withState := func(change func(*core.StateFiles)) core.Game {
		g := declaredGame()
		g.StateFiles.Documents = map[string]core.Document{"state": {File: "state.json"}}
		change(&g.StateFiles)
		return g
	}
	withReader := func(r core.Reader) core.Game {
		g := readerGame(r)
		g.StateFiles = core.StateFiles{Dir: "gbsp", Documents: map[string]core.Document{"state": {File: "state.json"}}}
		g.Adapter, g.Tiers.Live = writingAdapter, "What the adapter writes."
		return g
	}
	for name, g := range map[string]core.Game{
		"upper-case name":   withState(func(s *core.StateFiles) { s.Documents["State"] = core.Document{File: "a.json", Default: "{}"} }),
		"name with a slash": withState(func(s *core.StateFiles) { s.Documents["a/b"] = core.Document{File: "a.json", Default: "{}"} }),
		"empty name":        withState(func(s *core.StateFiles) { s.Documents[""] = core.Document{File: "a.json", Default: "{}"} }),
		"events":            withState(func(s *core.StateFiles) { s.Documents["events"] = core.Document{File: "a.json", Default: "{}"} }),
		"tiles":             withReader(core.Reader{Documents: map[string]core.Read{"tiles": read}}),
		"name in both":      withReader(core.Reader{Documents: map[string]core.Read{"state": read}}),
		"no Read":           withReader(core.Reader{Documents: map[string]core.Read{"saves": nil}}),
		"dir with ..":       withState(func(s *core.StateFiles) { s.Dir = "a/../b" }),
		"absolute dir":      withState(func(s *core.StateFiles) { s.Dir = "/a" }),
		"empty dir":         withState(func(s *core.StateFiles) { s.Dir = "" }),
		"backslash in file": withState(func(s *core.StateFiles) { s.Documents["state"] = core.Document{File: `a\b.json`, Default: "{}"} }),
		"default not JSON": withState(func(s *core.StateFiles) {
			s.Documents["state"] = core.Document{File: "state.json", Default: "none yet"}
		}),
		"no default":        withState(func(s *core.StateFiles) { s.Documents["state"] = core.Document{File: "state.json"} }),
		"NewReader panics":  {ID: "panics-at-start", Client: declaredGame().Client, NewReader: func() core.Reader { panic("fell over") }},
		"dot in tiles":      withState(func(s *core.StateFiles) { s.Tiles = "./tiles" }),
		"two tile pyramids": withReader(core.Reader{Tiles: func(core.Folders, string) string { return "" }}),
	} {
		if name == "two tile pyramids" {
			g.StateFiles.Tiles = "tiles"
		}
		if _, err := (core.Hub{Games: []core.Game{g}}).Handler(); err == nil {
			t.Errorf("%s: the hub started", name)
		} else if !strings.Contains(err.Error(), g.ID) {
			t.Errorf("%s: %v does not name the game", name, err)
		}
	}
	if _, err := (core.Hub{Games: []core.Game{declaredGame(), readerGame(core.Reader{})}}).Handler(); err != nil {
		t.Fatalf("valid games: %v", err)
	}
}
