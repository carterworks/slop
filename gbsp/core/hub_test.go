package core_test

import (
	"encoding/json"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"testing/fstest"
	"time"

	"gbsp/core"
)

func echoFolders() core.Reader {
	return core.Reader{Documents: map[string]core.Read{
		"folders":  func(f core.Folders, _ url.Values) (any, error) { return f.Install + "|" + f.Profile, nil },
		"launcher": func(f core.Folders, _ url.Values) (any, error) { return f.Launcher, nil },
	}}
}

func testGame() core.Game {
	return core.Game{
		ID:        "test-game",
		Name:      "Test <Game>",
		Launchers: core.Launchers{Steam: 4242},
		Client:    fstest.MapFS{"index.html": {Data: []byte("embedded client")}},
		NewReader: echoFolders,
		Tiers:     core.Tiers{Saves: "What <the> saves show."},
	}
}

func TestGameWhoseTiersDoNotMatchItsAdapterIsRefused(t *testing.T) {
	adapter := core.Adapter{Files: []core.AdapterFile{{Path: "gbsp.ini", Content: func() ([]byte, error) { return nil, nil }}}}
	for name, change := range map[string]func(*core.Game){
		"no tier":               func(g *core.Game) { g.Tiers = core.Tiers{} },
		"live tier, no adapter": func(g *core.Game) { g.Tiers.Live = "Live state." },
		"adapter, no live tier": func(g *core.Game) { g.Adapter = adapter },
		"needs only, no live tier": func(g *core.Game) {
			g.Adapter.Needs = []core.Need{{Name: "loader", Check: func(core.Folders) core.NeedState { return core.Met }}}
		},
		"state files, no adapter": func(g *core.Game) {
			g.StateFiles = core.StateFiles{Dir: "out", Documents: map[string]core.Document{"state": {File: "state.json", Default: `{}`}}}
		},
		"state tiles, no adapter": func(g *core.Game) { g.StateFiles = core.StateFiles{Dir: "out", Tiles: "tiles"} },
		"saves tier, no reader":   func(g *core.Game) { g.NewReader = nil },
	} {
		g := testGame()
		change(&g)
		if _, err := (core.Hub{Games: []core.Game{g}}).Handler(); err == nil || !strings.Contains(err.Error(), `"test-game"`) {
			t.Errorf("%s: got %v, want an error naming the game", name, err)
		}
	}
	for name, tiers := range map[string]core.Tiers{"live only": {Live: "Live state."}, "both": {Live: "Live state.", Saves: "Saves."}} {
		g := testGame()
		g.Tiers, g.Adapter = tiers, adapter
		if _, err := (core.Hub{Games: []core.Game{g}}).Handler(); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func handler(t *testing.T, hub core.Hub) http.Handler {
	t.Helper()
	h, err := hub.Handler()
	if err != nil {
		t.Fatal(err)
	}
	return h
}

func get(t *testing.T, h http.Handler, path string) (int, string) {
	t.Helper()
	srv := httptest.NewServer(h)
	defer srv.Close()
	return fetch(t, srv.URL+path)
}

func fetch(t *testing.T, url string) (int, string) {
	t.Helper()
	res, err := http.Get(url)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	return res.StatusCode, string(body)
}

// fetchString reads one of the test game's documents, which are JSON strings.
func fetchString(t *testing.T, url string) string {
	t.Helper()
	status, body := fetch(t, url)
	var s string
	if err := json.Unmarshal([]byte(body), &s); status != http.StatusOK || err != nil {
		t.Fatalf("GET %s: %d %q", url, status, body)
	}
	return s
}

func write(t *testing.T, path, content string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestHomePageListsGames(t *testing.T) {
	_, body := get(t, handler(t, core.Hub{Games: []core.Game{testGame()}}), "/")
	if !strings.Contains(body, `href="/test-game/"`) || !strings.Contains(body, "Test &lt;Game&gt;") {
		t.Fatalf("home page does not link the game:\n%s", body)
	}
}

func TestHomePageSaysWhenEachGameWasLastCheckedAndByWhom(t *testing.T) {
	checked, never, simulated := testGame(), testGame(), testGame()
	checked.ID, checked.Owner, checked.Checked = "checked", "Ann <A>", core.Checked{Date: "2026-11-17", Build: "Steam build 1234567"}
	never.ID, never.Owner = "never", "Bo"
	simulated.ID, simulated.Owner, simulated.Simulated = "simulated", "Cy", true
	hub := core.Hub{
		Games:   []core.Game{checked, never, simulated},
		Outside: []core.Outside{{ID: "outside-game", Name: "Outside", Address: "127.0.0.1:1"}},
		Folders: map[string]core.Folders{"checked": {Install: t.TempDir()}, "never": {Install: t.TempDir()}, "simulated": {Install: t.TempDir()}},
	}
	url, _ := serveHome(t, hub)
	_, body := fetch(t, url)
	for _, want := range []string{
		"Last checked 2026-11-17 with Steam build 1234567. Owner: Ann &lt;A&gt;.",
		"Not checked against the real game yet. Owner: Bo.",
		"Owner: Cy.",
	} {
		if !strings.Contains(body, want) {
			t.Errorf("no %q in the home page:\n%s", want, body)
		}
	}
	if strings.Count(body, "Not checked") != 1 || strings.Count(body, "Owner:") != 3 {
		t.Errorf("want only the never-checked game to say so, and the outside plugin to have no line:\n%s", body)
	}
}

// serveHome serves hub and returns its address once each game's first lookup has ended.
func serveHome(t *testing.T, hub core.Hub) (url string, done <-chan struct{}) {
	t.Helper()
	done = core.LookupDone(t)
	srv := httptest.NewServer(handler(t, hub))
	t.Cleanup(srv.Close)
	for range hub.Games {
		awaitLookup(t, done)
	}
	return srv.URL + "/", done
}

// homeAfterLookup is the home page once the lookup that asking for it starts has ended, as
// foldersAfterLookup is for a game's folders.
func homeAfterLookup(t *testing.T, url string, done <-chan struct{}) string {
	t.Helper()
	fetch(t, url)
	awaitLookup(t, done)
	_, body := fetch(t, url)
	awaitLookup(t, done)
	return body
}

const notFoundHeading = "Not found on this machine"

func TestHomePageListsGamesNotFoundApart(t *testing.T) {
	found, missing := testGame(), bothTiers()
	found.ID, found.Name, found.Owner = "found", "Found <Game>", "Ann"
	missing.ID, missing.Name, missing.Owner = "missing", "Missing <Game>", "Bo"
	url, _ := serveHome(t, core.Hub{
		Games:   []core.Game{missing, found},
		Outside: []core.Outside{{ID: "outside-game", Name: "Outside", Address: "127.0.0.1:1"}},
		Folders: map[string]core.Folders{"found": {Install: t.TempDir()}},
	})
	_, body := fetch(t, url)
	foundAt, outsideAt, headingAt, missingAt := strings.Index(body, "Found &lt;Game&gt;"), strings.Index(body, `href="/outside-game/"`), strings.Index(body, notFoundHeading), strings.Index(body, `href="/missing/"`)
	if foundAt < 0 || outsideAt < 0 || headingAt < 0 || missingAt < 0 || foundAt > headingAt || outsideAt > headingAt || headingAt > missingAt {
		t.Fatalf("want the found game and the outside plugin, then the heading, then the missing game:\n%s", body)
	}
	if !strings.Contains(body, "Missing &lt;Game&gt;") || !strings.Contains(body, "games.&lt;id&gt;.install") {
		t.Errorf("want the missing game's name and how to set its install folder:\n%s", body)
	}
	if !strings.Contains(body, "Owner: Ann.") || strings.Contains(body, "Owner: Bo.") {
		t.Errorf("want the support line only for the found game:\n%s", body)
	}
	if !strings.Contains(body, `<li><a href="/missing/">Missing &lt;Game&gt;</a></li>`) || strings.Count(body, savesLine) != 1 {
		t.Errorf("want the missing game a bare linked name, and only the found game's tiers:\n%s", body)
	}
}

func TestHomePageHasNoSecondListWhenEveryGameIsFound(t *testing.T) {
	url, _ := serveHome(t, core.Hub{
		Games:   []core.Game{testGame()},
		Outside: []core.Outside{{ID: "outside-game", Name: "Outside", Address: "127.0.0.1:1"}},
		Folders: map[string]core.Folders{"test-game": {Install: t.TempDir()}},
	})
	_, body := fetch(t, url)
	if !strings.Contains(body, `href="/test-game/"`) || !strings.Contains(body, `href="/outside-game/"`) || strings.Contains(body, notFoundHeading) || strings.Count(body, "<ul>") != 1 {
		t.Fatalf("want one list and no heading:\n%s", body)
	}
}

func TestOutsidePluginIsListedWhenNoGameIsFound(t *testing.T) {
	url, _ := serveHome(t, core.Hub{
		Games:   []core.Game{testGame()},
		Outside: []core.Outside{{ID: "outside-game", Name: "Outside", Address: "127.0.0.1:1"}},
	})
	_, body := fetch(t, url)
	if outsideAt, headingAt := strings.Index(body, `href="/outside-game/"`), strings.Index(body, notFoundHeading); outsideAt < 0 || headingAt < 0 || outsideAt > headingAt {
		t.Fatalf("want the outside plugin above the games not found:\n%s", body)
	}
}

func TestGameInstalledAfterStartMovesUpTheHomePage(t *testing.T) {
	core.SetLocateRetry(t, 0)
	root := t.TempDir()
	game := testGame()
	game.Owner = "Ann"
	url, done := serveHome(t, core.Hub{Games: []core.Game{game}, Finders: steam(root)})
	if body := homeAfterLookup(t, url, done); !strings.Contains(body, notFoundHeading) {
		t.Fatalf("before install:\n%s", body)
	}
	steamTreeAt(t, root)
	if body := homeAfterLookup(t, url, done); strings.Contains(body, notFoundHeading) || !strings.Contains(body, "Owner: Ann.") {
		t.Fatalf("after install:\n%s", body)
	}
}

// Each lookup reads every launcher's records, so the home page must not start one of its own
// beside the game's.
func TestHomePageAndAGamesDocumentsShareOneLookup(t *testing.T) {
	core.SetLocateRetry(t, 0)
	entered, release := make(chan struct{}, 8), make(chan struct{})
	slow := core.Finder{Launcher: "slow", Find: func(core.Game) core.Folders {
		entered <- struct{}{}
		<-release
		return core.Folders{}
	}}
	srv := httptest.NewServer(handler(t, core.Hub{Games: []core.Game{testGame()}, Finders: []core.Finder{slow}}))
	t.Cleanup(srv.Close)
	t.Cleanup(func() { close(release) })
	<-entered
	fetch(t, srv.URL+"/")
	fetch(t, srv.URL+"/test-game/folders")
	select {
	case <-entered:
		t.Fatal("a second lookup started while the first was still running")
	case <-time.After(100 * time.Millisecond):
	}
}

// bothTiers is a game with both tiers whose adapter is one file in its install folder.
func bothTiers() core.Game {
	g := testGame()
	g.Tiers.Live = "What <the> adapter shows."
	g.Adapter = core.Adapter{Files: []core.AdapterFile{{Path: "gbsp.ini", Content: func() ([]byte, error) { return []byte("v2"), nil }}}}
	return g
}

const (
	savesLine      = "With nothing installed: What &lt;the&gt; saves show."
	liveLine       = "With its adapter: What &lt;the&gt; adapter shows."
	installCommand = "<code>gbsp adapter install test-game</code>"
	notKnownYet    = "Whether its adapter is installed is not known yet."
)

func assertHas(t *testing.T, body string, wants ...string) {
	t.Helper()
	for _, want := range wants {
		if !strings.Contains(body, want) {
			t.Errorf("no %q in the home page:\n%s", want, body)
		}
	}
}

func assertHasNot(t *testing.T, body string, unwanted ...string) {
	t.Helper()
	for _, s := range unwanted {
		if strings.Contains(body, s) {
			t.Errorf("%q in the home page:\n%s", s, body)
		}
	}
}

func TestHomePageSaysWhetherTheAdapterIsInstalled(t *testing.T) {
	core.SetLocateRetry(t, 0)
	g, folders := bothTiers(), core.Folders{Install: t.TempDir()}
	url, done := serveHome(t, core.Hub{Games: []core.Game{g}, Folders: map[string]core.Folders{g.ID: folders}})

	body := homeAfterLookup(t, url, done)
	assertHas(t, body, savesLine, liveLine, "Its adapter is not installed. To install it, run "+installCommand+" on the gaming PC.")

	if err := g.InstallAdapter(folders); err != nil {
		t.Fatal(err)
	}
	body = homeAfterLookup(t, url, done)
	assertHas(t, body, savesLine, liveLine, "Its adapter is installed.")
	assertHasNot(t, body, installCommand)

	write(t, filepath.Join(folders.Install, "gbsp.ini"), "v1")
	body = homeAfterLookup(t, url, done)
	assertHas(t, body, "An older version of its adapter is installed. To update it, run "+installCommand+" on the gaming PC.")
}

func TestHomePageSaysWhenThisHubCannotSupplyTheAdapter(t *testing.T) {
	g := bothTiers()
	g.Adapter.Files[0].Content = func() ([]byte, error) { return nil, core.ErrNotBuilt }
	url, _ := serveHome(t, core.Hub{Games: []core.Game{g}, Folders: map[string]core.Folders{g.ID: {Install: t.TempDir()}}})
	_, body := fetch(t, url)
	assertHas(t, body, "This copy of GBSP was built without its adapter.")
	assertHasNot(t, body, installCommand)
}

func TestHomePageOfAGameWithOnlyASavesTier(t *testing.T) {
	url, _ := serveHome(t, core.Hub{Games: []core.Game{testGame()}, Folders: map[string]core.Folders{"test-game": {Install: t.TempDir()}}})
	_, body := fetch(t, url)
	assertHas(t, body, savesLine)
	assertHasNot(t, body, "With its adapter", "adapter is", "adapter install")
}

func TestHomePageOfAGameWithOnlyALiveTier(t *testing.T) {
	g := bothTiers()
	g.Tiers.Saves = ""
	url, _ := serveHome(t, core.Hub{Games: []core.Game{g}, Folders: map[string]core.Folders{g.ID: {Install: t.TempDir()}}})
	_, body := fetch(t, url)
	assertHas(t, body, "With nothing installed: nothing until its adapter is installed.", liveLine, installCommand)
}

// writtenByItsAdapter is bothTiers with its adapter installed in a new install folder, and the
// state files and a tile it wrote there. It sets a profile folder because on Windows core would
// otherwise give the user's own.
func writtenByItsAdapter(t *testing.T) (core.Game, core.Folders) {
	t.Helper()
	g, folders := bothTiers(), core.Folders{Install: t.TempDir(), Profile: t.TempDir()}
	g.StateFiles = core.StateFiles{Dir: "gbsp-out", Documents: map[string]core.Document{"state": {File: "state.json", Default: `{"default":true}`}}, Tiles: "tiles"}
	if err := g.InstallAdapter(folders); err != nil {
		t.Fatal(err)
	}
	write(t, filepath.Join(folders.Install, "gbsp-out", "state.json"), `{"live":true}`)
	write(t, filepath.Join(folders.Install, "gbsp-out", "tiles", "0", "0", "0.png"), "png")
	return g, folders
}

func TestAGameKeptToTheSavesTierServesNothingFromItsAdapter(t *testing.T) {
	g, folders := writtenByItsAdapter(t)
	for _, savesOnly := range []bool{false, true} {
		home, _ := serveHome(t, core.Hub{Games: []core.Game{g}, Folders: map[string]core.Folders{g.ID: folders}, SavesOnly: map[string]bool{g.ID: savesOnly}})
		url := home + "test-game/"
		state, body := getResponse(t, url+"state")
		tile, _ := fetch(t, url+"tiles/v/0/0/0")
		saves := fetchString(t, url+"folders")
		if savesOnly {
			if body != `{"default":true}` || state.Header.Get("Last-Modified") != "" || tile != http.StatusNotFound {
				t.Errorf("kept to the saves tier: state %q, Last-Modified %q, tile %d; want the default, none and 404", body, state.Header.Get("Last-Modified"), tile)
			}
		} else if body != `{"live":true}` || tile != http.StatusOK {
			t.Errorf("not kept: state %q, tile %d; want what the adapter wrote", body, tile)
		}
		if saves != folders.Install+"|"+folders.Profile {
			t.Errorf("saves only %v: the reader's document is %q", savesOnly, saves)
		}
		for _, path := range []string{"", "state", "folders"} {
			if got, want := tierHeader(t, url+path), map[bool]string{true: "saves"}[savesOnly]; got != want {
				t.Errorf("saves only %v: GET %s says GBSP-Tier %q, want %q", savesOnly, path, got, want)
			}
		}
	}
}

func tierHeader(t *testing.T, url string) string {
	t.Helper()
	res, _ := getResponse(t, url)
	return res.Header.Get("GBSP-Tier")
}

const keptLine = "You chose in the config (games.test-game.tier) to keep it to what the game writes."

func TestHomePageOfAGameKeptToTheSavesTierDoesNotSuggestItsAdapter(t *testing.T) {
	core.SetLocateRetry(t, 0)
	both, folders := writtenByItsAdapter(t)
	both.Adapter.Files[0].Content = func() ([]byte, error) {
		t.Error("the adapter's files were read")
		return nil, nil
	}
	liveOnly := both
	liveOnly.Tiers.Saves = ""
	for name, c := range map[string]struct {
		game core.Game
		want string
	}{
		"both tiers": {both, savesLine + "<br>" + keptLine},
		"live only":  {liveOnly, "You chose in the config (games.test-game.tier) to keep it to what the game writes, so it shows nothing."},
	} {
		url, done := serveHome(t, core.Hub{Games: []core.Game{c.game}, Folders: map[string]core.Folders{c.game.ID: folders}, SavesOnly: map[string]bool{c.game.ID: true}})
		body := homeAfterLookup(t, url, done)
		assertHas(t, body, c.want+"</li>")
		assertHasNot(t, body, liveLine, "With its adapter", "until its adapter is installed", "adapter is", "adapter install")
		if strings.Count(body, "<br>") != strings.Count(c.want, "<br>")+2 {
			t.Errorf("%s: want the support line and the tier lines alone:\n%s", name, body)
		}
	}
}

// fetchAtOnce fails rather than waits when the hub does not answer at once.
func fetchAtOnce(t *testing.T, url string) string {
	t.Helper()
	client := http.Client{Timeout: 2 * time.Second}
	res, err := client.Get(url)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	return string(body)
}

func TestHomePageAnswersAtOnceWhileTheAdapterIsRead(t *testing.T) {
	entered, release := make(chan struct{}, 8), make(chan struct{})
	g := bothTiers()
	g.Adapter.Files[0].Content = func() ([]byte, error) {
		entered <- struct{}{}
		<-release
		return []byte("v2"), nil
	}
	srv := httptest.NewServer(handler(t, core.Hub{Games: []core.Game{g}, Folders: map[string]core.Folders{g.ID: {Install: t.TempDir()}}}))
	t.Cleanup(srv.Close)
	t.Cleanup(func() { close(release) })
	awaitEntered(t, entered)
	body := fetchAtOnce(t, srv.URL+"/")
	assertHas(t, body, savesLine, liveLine, notKnownYet)
	assertHasNot(t, body, notFoundHeading, installCommand)
}

func TestHomePageAnswersAtOnceWhileAFinderIsSlow(t *testing.T) {
	entered, release := make(chan struct{}, 8), make(chan struct{})
	slow := core.Finder{Launcher: "slow", Find: func(core.Game) core.Folders {
		entered <- struct{}{}
		<-release
		return core.Folders{}
	}}
	srv := httptest.NewServer(handler(t, core.Hub{Games: []core.Game{bothTiers()}, Finders: []core.Finder{slow}}))
	t.Cleanup(srv.Close)
	t.Cleanup(func() { close(release) })
	awaitEntered(t, entered)
	body := fetchAtOnce(t, srv.URL+"/")
	assertHas(t, body, notFoundHeading, `href="/test-game/"`)
	assertHasNot(t, body, savesLine, liveLine, "adapter is")
}

func TestUnknownPathIs404(t *testing.T) {
	status, _ := get(t, handler(t, core.Hub{Games: []core.Game{testGame()}}), "/nope")
	if status != http.StatusNotFound {
		t.Fatalf("status %d", status)
	}
}

func TestClientIsEmbeddedByDefault(t *testing.T) {
	_, body := get(t, handler(t, core.Hub{Games: []core.Game{testGame()}}), "/test-game/")
	if body != "embedded client" {
		t.Fatalf("got %q", body)
	}
}

func TestClientDirReplacesEmbeddedClient(t *testing.T) {
	dir := t.TempDir()
	write(t, filepath.Join(dir, "index.html"), "client on disk")
	hub := core.Hub{Games: []core.Game{testGame()}, ClientDirs: map[string]string{"test-game": dir}}
	_, body := get(t, handler(t, hub), "/test-game/")
	if body != "client on disk" {
		t.Fatalf("got %q", body)
	}
}

func steam(roots ...string) []core.Finder {
	return []core.Finder{core.SteamFinder(roots)}
}

func steamTree(t *testing.T) (root, library string) {
	t.Helper()
	root = t.TempDir()
	return root, steamTreeAt(t, root)
}

func steamTreeAt(t *testing.T, root string) (library string) {
	t.Helper()
	library = t.TempDir()
	write(t, filepath.Join(root, "steamapps", "libraryfolders.vdf"), `"libraryfolders"
{
	"0"
	{
		"path"		"`+vdfEscape(root)+`"
		"apps"
		{
			"10"		"1"
		}
	}
	"1"
	{
		"path"		"`+vdfEscape(library)+`"
		"apps"
		{
			"4242"		"1"
		}
	}
}
`)
	write(t, filepath.Join(library, "steamapps", "appmanifest_4242.acf"), `"AppState"
{
	"appid"		"4242"
	"name"		"Test Game"
	"installdir"		"Test Game"
}
`)
	if err := os.MkdirAll(filepath.Join(library, "steamapps", "common", "Test Game"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(steamProfile(library), 0o755); err != nil {
		t.Fatal(err)
	}
	return library
}

// vdfEscape writes a path as Steam does in its records, where a Windows path's backslashes are
// doubled.
func vdfEscape(path string) string {
	return strings.ReplaceAll(path, `\`, `\\`)
}

func steamProfile(library string) string {
	return filepath.Join(library, "steamapps", "compatdata", "4242", "pfx", "drive_c", "users", "steamuser")
}

func awaitLookup(t *testing.T, done <-chan struct{}) {
	t.Helper()
	select {
	case <-done:
	case <-time.After(5 * time.Second):
		t.Fatal("no folder lookup ended")
	}
}

// serveHub returns once the lookup the hub starts at mount has ended.
func serveHub(t *testing.T, hub core.Hub) (url string, done <-chan struct{}) {
	t.Helper()
	done = core.LookupDone(t)
	srv := httptest.NewServer(handler(t, hub))
	t.Cleanup(srv.Close)
	awaitLookup(t, done)
	return srv.URL + "/test-game/folders", done
}

// foldersAfterLookup is the game's folders once the lookup that a request starts has ended. With a
// retry interval of zero every request starts one, so it also waits for the one its own fetch starts.
func foldersAfterLookup(t *testing.T, url string, done <-chan struct{}) string {
	t.Helper()
	fetch(t, url)
	awaitLookup(t, done)
	body := fetchString(t, url)
	awaitLookup(t, done)
	return body
}

func TestSteamFindsInstallAndProfile(t *testing.T) {
	root, library := steamTree(t)
	url, _ := serveHub(t, core.Hub{Games: []core.Game{testGame()}, Finders: steam(filepath.Join(t.TempDir(), "missing"), root)})
	body := fetchString(t, url)
	want := filepath.Join(library, "steamapps", "common", "Test Game") + "|" + steamProfile(library)
	if body != want {
		t.Fatalf("got  %q\nwant %q", body, want)
	}
}

func TestSteamNamesItselfAsTheLauncher(t *testing.T) {
	root, _ := steamTree(t)
	url, _ := serveHub(t, core.Hub{Games: []core.Game{testGame()}, Finders: steam(root)})
	if launcher := fetchString(t, strings.TrimSuffix(url, "folders")+"launcher"); launcher != "steam" {
		t.Fatalf("got launcher %q", launcher)
	}
}

// finder is a launcher whose records are a fixed answer, for tests that need more than Steam.
func finder(launcher string, found core.Folders) core.Finder {
	return core.Finder{Launcher: launcher, Find: func(core.Game) core.Folders { return found }}
}

func TestFirstFinderToFindTheInstallFolderIsUsed(t *testing.T) {
	a, b := t.TempDir(), t.TempDir()
	url, _ := serveHub(t, core.Hub{Games: []core.Game{testGame()}, Finders: []core.Finder{
		finder("none", core.Folders{Profile: b}),
		finder("first", core.Folders{Install: a}),
		finder("second", core.Folders{Install: b, Profile: b}),
	}})
	if body := fetchString(t, url); body != a+"|"+noProfile() {
		t.Fatalf("got %q, want only the first finder's install folder", body)
	}
	if launcher := fetchString(t, strings.TrimSuffix(url, "folders")+"launcher"); launcher != "first" {
		t.Fatalf("got launcher %q", launcher)
	}
}

func TestInstallFromTheConfigHasNoLauncher(t *testing.T) {
	root, _ := steamTree(t)
	url, _ := serveHub(t, core.Hub{
		Games:   []core.Game{testGame()},
		Finders: steam(root),
		Folders: map[string]core.Folders{"test-game": {Install: t.TempDir()}},
	})
	if launcher := fetchString(t, strings.TrimSuffix(url, "folders")+"launcher"); launcher != "" {
		t.Fatalf("got launcher %q", launcher)
	}
}

func TestFindFoldersAsksFindersInOrder(t *testing.T) {
	a, b := t.TempDir(), t.TempDir()
	finders := []core.Finder{finder("none", core.Folders{}), finder("first", core.Folders{Install: a, Profile: a}), finder("second", core.Folders{Install: b})}
	if got, want := testGame().FindFolders(core.Folders{}, finders), (core.Folders{Install: a, Profile: a, Launcher: "first"}); got != want {
		t.Errorf("got %+v, want %+v", got, want)
	}
	if got, want := testGame().FindFolders(core.Folders{Install: b}, finders), (core.Folders{Install: b, Profile: noProfile()}); got != want {
		t.Errorf("with the install folder set elsewhere: got %+v, want %+v", got, want)
	}
	if got, want := testGame().FindFolders(core.Folders{Install: a}, finders), (core.Folders{Install: a, Profile: a, Launcher: "first"}); got != want {
		t.Errorf("with the install folder set to where a finder has it: got %+v, want %+v", got, want)
	}
}

func TestManualOverrideWins(t *testing.T) {
	root, _ := steamTree(t)
	url, _ := serveHub(t, core.Hub{
		Games:   []core.Game{testGame()},
		Finders: steam(root),
		Folders: map[string]core.Folders{"test-game": {Install: "/elsewhere"}},
	})
	if body := fetchString(t, url); body != "/elsewhere|"+noProfile() {
		t.Fatalf("got %q, want nothing of the copy Steam has", body)
	}
}

func TestInstallSetToWhereALauncherHasItKeepsWhatTheLauncherKnows(t *testing.T) {
	root, library := steamTree(t)
	install := filepath.Join(library, "steamapps", "common", "Test Game")
	url, _ := serveHub(t, core.Hub{
		Games:   []core.Game{testGame()},
		Finders: steam(root),
		Folders: map[string]core.Folders{"test-game": {Install: install}},
	})
	if body := fetchString(t, url); body != install+"|"+steamProfile(library) {
		t.Fatalf("got %q", body)
	}
	if launcher := fetchString(t, strings.TrimSuffix(url, "folders")+"launcher"); launcher != core.SteamLauncher {
		t.Fatalf("got launcher %q", launcher)
	}
}

func TestGameNotFoundStillServes(t *testing.T) {
	url, _ := serveHub(t, core.Hub{Games: []core.Game{testGame()}})
	if body := fetchString(t, url); body != "|" {
		t.Fatalf("got %q", body)
	}
}

func TestGameInstalledAfterStartIsFound(t *testing.T) {
	core.SetLocateRetry(t, 0)
	root := t.TempDir()
	url, done := serveHub(t, core.Hub{Games: []core.Game{testGame()}, Finders: steam(root)})
	if body := foldersAfterLookup(t, url, done); body != "|" {
		t.Fatalf("before install: %q", body)
	}
	library := steamTreeAt(t, root)
	body := foldersAfterLookup(t, url, done)
	if want := filepath.Join(library, "steamapps", "common", "Test Game"); !strings.HasPrefix(body, want+"|") {
		t.Fatalf("after install: got %q, want install %q", body, want)
	}
}

func TestFolderLookupIsNotRepeatedOnEveryRequest(t *testing.T) {
	core.SetLocateRetry(t, time.Hour)
	root := t.TempDir()
	url, _ := serveHub(t, core.Hub{Games: []core.Game{testGame()}, Finders: steam(root)})
	steamTreeAt(t, root)
	if body := fetchString(t, url); body != "|" {
		t.Fatalf("looked up again within the retry interval: %q", body)
	}
}

func TestFoundFoldersAreKeptWithinTheRetryInterval(t *testing.T) {
	core.SetLocateRetry(t, time.Hour)
	root, library := steamTree(t)
	url, _ := serveHub(t, core.Hub{Games: []core.Game{testGame()}, Finders: steam(root)})
	before := fetchString(t, url)
	if err := os.RemoveAll(filepath.Join(library, "steamapps")); err != nil {
		t.Fatal(err)
	}
	if after := fetchString(t, url); after != before {
		t.Fatalf("got %q after the library went away, had %q", after, before)
	}
}

func TestGameMovedToAnotherLibraryIsFollowed(t *testing.T) {
	core.SetLocateRetry(t, 0)
	root, library := steamTree(t)
	url, done := serveHub(t, core.Hub{Games: []core.Game{testGame()}, Finders: steam(root)})
	if err := os.RemoveAll(library); err != nil {
		t.Fatal(err)
	}
	moved := steamTreeAt(t, root)
	body := foldersAfterLookup(t, url, done)
	if want := filepath.Join(moved, "steamapps", "common", "Test Game") + "|" + steamProfile(moved); body != want {
		t.Fatalf("got  %q\nwant %q", body, want)
	}
}

func TestInstallSetThroughALinkToWhereALauncherHasItIsTheSameCopy(t *testing.T) {
	root, library := steamTree(t)
	link := filepath.Join(t.TempDir(), "link")
	if err := os.Symlink(filepath.Join(library, "steamapps", "common", "Test Game"), link); err != nil {
		t.Skip(err)
	}
	url, _ := serveHub(t, core.Hub{
		Games:   []core.Game{testGame()},
		Finders: steam(root),
		Folders: map[string]core.Folders{"test-game": {Install: link}},
	})
	if body := fetchString(t, url); body != link+"|"+steamProfile(library) {
		t.Fatalf("got %q", body)
	}
}

func TestFindersAreAskedOnceAboutAnInstallSetInTheConfig(t *testing.T) {
	core.SetLocateRetry(t, 0)
	var asked atomic.Int32
	counting := core.Finder{Launcher: "counting", Find: func(core.Game) core.Folders { asked.Add(1); return core.Folders{} }}
	url, done := serveHub(t, core.Hub{
		Games:   []core.Game{testGame()},
		Finders: []core.Finder{counting},
		Folders: map[string]core.Folders{"test-game": {Install: t.TempDir()}},
	})
	foldersAfterLookup(t, url, done)
	foldersAfterLookup(t, url, done)
	if n := asked.Load(); n != 1 {
		t.Fatalf("the finder was asked %d times", n)
	}
}

func TestGameReinstalledInAnotherLibraryTakesItsProfileFromThere(t *testing.T) {
	core.SetLocateRetry(t, 0)
	root, library := steamTree(t)
	url, done := serveHub(t, core.Hub{Games: []core.Game{testGame()}, Finders: steam(root)})
	if err := os.RemoveAll(filepath.Join(library, "steamapps", "common", "Test Game")); err != nil {
		t.Fatal(err)
	}
	moved := steamTreeAt(t, root)
	body := foldersAfterLookup(t, url, done)
	if want := filepath.Join(moved, "steamapps", "common", "Test Game") + "|" + steamProfile(moved); body != want {
		t.Fatalf("got  %q\nwant %q", body, want)
	}
}

func TestUninstalledGameIsForgotten(t *testing.T) {
	core.SetLocateRetry(t, 0)
	root, library := steamTree(t)
	url, done := serveHub(t, core.Hub{Games: []core.Game{testGame()}, Finders: steam(root)})
	if err := os.RemoveAll(filepath.Join(library, "steamapps", "common")); err != nil {
		t.Fatal(err)
	}
	if body := foldersAfterLookup(t, url, done); body != "|" {
		t.Fatalf("got %q, want no folder of a game that is gone", body)
	}
}

func TestMissingOverrideStillWinsAndIsReportedOnce(t *testing.T) {
	core.SetLocateRetry(t, 0)
	var logged syncBuffer
	log.SetOutput(&logged)
	t.Cleanup(func() { log.SetOutput(os.Stderr) })
	root, _ := steamTree(t)
	missing := filepath.Join(t.TempDir(), "nowhere")
	url, done := serveHub(t, core.Hub{
		Games:   []core.Game{testGame()},
		Finders: steam(root),
		Folders: map[string]core.Folders{"test-game": {Install: missing}},
	})
	foldersAfterLookup(t, url, done)
	body := foldersAfterLookup(t, url, done)
	if !strings.HasPrefix(body, missing+"|") {
		t.Fatalf("got %q, want the override first", body)
	}
	if n := strings.Count(logged.String(), missing); n != 1 {
		t.Fatalf("override reported %d times:\n%s", n, logged.String())
	}
}

type syncBuffer struct {
	mu  sync.Mutex
	buf strings.Builder
}

func (b *syncBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *syncBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

func TestPrefixWithoutItsUserFolderGivesNoProfile(t *testing.T) {
	root, library := steamTree(t)
	if err := os.RemoveAll(filepath.Join(steamProfile(library), "..")); err != nil {
		t.Fatal(err)
	}
	url, _ := serveHub(t, core.Hub{Games: []core.Game{testGame()}, Finders: steam(root)})
	if body := fetchString(t, url); body != filepath.Join(library, "steamapps", "common", "Test Game")+"|"+noProfile() {
		t.Fatalf("got %q", body)
	}
}

// noProfile is the profile folder of a found game that neither the config nor a finder gave one.
func noProfile() string {
	return core.WithOwnProfile(runtime.GOOS, core.Folders{Install: "found"}).Profile
}

func TestAGameFoundOnWindowsRunsUnderThePlayersProfile(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("USERPROFILE", home)
	for name, tc := range map[string]struct {
		goos        string
		found, want core.Folders
	}{
		"windows":              {"windows", core.Folders{Install: "/game"}, core.Folders{Install: "/game", Profile: home}},
		"windows, profile set": {"windows", core.Folders{Install: "/game", Profile: "/set"}, core.Folders{Install: "/game", Profile: "/set"}},
		"windows, not found":   {"windows", core.Folders{}, core.Folders{}},
		"linux":                {"linux", core.Folders{Install: "/game"}, core.Folders{Install: "/game"}},
	} {
		if got := core.WithOwnProfile(tc.goos, tc.found); got != tc.want {
			t.Errorf("%s: got %+v, want %+v", name, got, tc.want)
		}
	}
}

func awaitEntered(t *testing.T, entered <-chan struct{}) {
	t.Helper()
	select {
	case <-entered:
	case <-time.After(5 * time.Second):
		t.Fatal("the slow read never started")
	}
}

// The hub's own config is the player's to fix; a game plugin's declaration is its owner's.
func TestAHubThatCannotStartSaysWhoseMistakeItIs(t *testing.T) {
	bad := testGame()
	bad.ID = "Test-Game"
	if _, err := (core.Hub{Games: []core.Game{bad}}).Handler(); err == nil || !strings.HasSuffix(err.Error(), "a mistake in the game plugin's code, not in the config") {
		t.Errorf("a wrong declaration: %v", err)
	}
	taken := core.Hub{Games: []core.Game{testGame()}, Outside: []core.Outside{{ID: "test-game", Name: "x", Address: "127.0.0.1:1"}}}
	if _, err := taken.Handler(); err == nil || !strings.HasPrefix(err.Error(), "outside game plugin \"test-game\" in the config: ") {
		t.Errorf("an outside plugin with a built-in game's id: %v", err)
	}
}
