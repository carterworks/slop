package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"image/png"
	"io"
	"io/fs"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"gbsp/games/demo"
	"gbsp/games/demo/sim"
)

var (
	buildOnce sync.Once
	buildExe  string
	buildErr  error
)

func TestMain(m *testing.M) {
	code := m.Run()
	if buildExe != "" {
		os.Remove(buildExe)
	}
	os.Exit(code)
}

func hubBinary(t *testing.T) string {
	t.Helper()
	buildOnce.Do(func() {
		exe := filepath.Join(os.TempDir(), fmt.Sprintf("gbsp-e2e-%d", os.Getuid()))
		if runtime.GOOS == "windows" {
			exe += ".exe"
		}
		if out, err := exec.Command("go", "build", "-o", exe, ".").CombinedOutput(); err != nil {
			buildErr = fmt.Errorf("go build: %v\n%s", err, out)
			return
		}
		buildExe = exe
	})
	if buildErr != nil {
		t.Fatal(buildErr)
	}
	return buildExe
}

// machine is an empty computer: a home, config and cache folder, and a temp folder that the hub
// must leave empty.
type machine struct {
	t                   *testing.T
	home, config, cache string
	tmp                 string
}

func newMachine(t *testing.T) *machine {
	t.Helper()
	root := t.TempDir()
	m := &machine{t: t, home: filepath.Join(root, "home"), config: filepath.Join(root, "config"),
		cache: filepath.Join(root, "cache"), tmp: filepath.Join(root, "tmp")}
	for _, dir := range []string{m.home, m.config, m.cache, m.tmp} {
		mkdir(t, dir)
	}
	return m
}

func mkdir(t *testing.T, dir string) {
	t.Helper()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
}

func write(t *testing.T, path, content string) {
	t.Helper()
	mkdir(t, filepath.Dir(path))
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func (m *machine) writeConfig(config any) {
	m.t.Helper()
	data, err := json.Marshal(config)
	if err != nil {
		m.t.Fatal(err)
	}
	write(m.t, filepath.Join(m.config, "gbsp", "config.json"), string(data))
}

// steamLibrary lays out a Steam library holding the app, and returns the folders a game finds
// there: its install folder and its profile folder.
func (m *machine) steamLibrary(appID int, installDir string) (install, profile string) {
	m.t.Helper()
	root := filepath.Join(m.home, ".local", "share", "Steam")
	apps := filepath.Join(root, "steamapps")
	write(m.t, filepath.Join(apps, "libraryfolders.vdf"), fmt.Sprintf("\"libraryfolders\"\n{\n\t\"0\"\n\t{\n\t\t\"path\"\t\t\"%s\"\n\t}\n}\n", root))
	write(m.t, filepath.Join(apps, fmt.Sprintf("appmanifest_%d.acf", appID)), fmt.Sprintf("\"AppState\"\n{\n\t\"appid\"\t\t\"%d\"\n\t\"installdir\"\t\t\"%s\"\n}\n", appID, installDir))
	install = filepath.Join(apps, "common", installDir)
	profile = filepath.Join(apps, "compatdata", fmt.Sprint(appID), "pfx", "drive_c", "users", "steamuser")
	mkdir(m.t, install)
	mkdir(m.t, profile)
	return install, profile
}

type syncBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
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

type hub struct {
	t       *testing.T
	m       *machine
	cmd     *exec.Cmd
	out     syncBuffer
	base    string
	exited  chan struct{}
	stopped bool
}

func freePort(t *testing.T) int {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	return listener.Addr().(*net.TCPAddr).Port
}

func (m *machine) command(port int, args ...string) *exec.Cmd {
	cmd := exec.CommandContext(hubContext(m.t), hubBinary(m.t), append([]string{"-port", fmt.Sprint(port)}, args...)...)
	cmd.Env = append(os.Environ(),
		"HOME="+m.home, "USERPROFILE="+m.home,
		"XDG_CONFIG_HOME="+m.config, "APPDATA="+m.config,
		"XDG_CACHE_HOME="+m.cache, "LocalAppData="+m.cache,
		"TMPDIR="+m.tmp, "TEMP="+m.tmp, "TMP="+m.tmp)
	return cmd
}

func (m *machine) start(args ...string) *hub {
	m.t.Helper()
	port := freePort(m.t)

	h := &hub{t: m.t, m: m, base: fmt.Sprintf("http://127.0.0.1:%d/", port), exited: make(chan struct{})}
	h.cmd = m.command(port, args...)
	h.cmd.Stdout, h.cmd.Stderr = &h.out, &h.out
	if err := h.cmd.Start(); err != nil {
		m.t.Fatal(err)
	}
	go func() { h.cmd.Wait(); close(h.exited) }()
	m.t.Cleanup(func() { h.stop() })
	eventually(m.t, "the hub to answer", func() bool {
		select {
		case <-h.exited:
			m.t.Fatalf("the hub exited:\n%s", h.out.String())
		default:
		}
		res, err := http.Get(h.base)
		if err != nil {
			return false
		}
		res.Body.Close()
		return res.StatusCode == 200
	})
	return h
}

// hubContext ends shortly before the test binary's -timeout does, so that a hung test kills its
// hub instead of leaving it holding its port after the binary panics.
func hubContext(t *testing.T) context.Context {
	deadline, ok := t.Deadline()
	if !ok {
		return context.Background()
	}
	ctx, cancel := context.WithDeadline(context.Background(), deadline.Add(-5*time.Second))
	t.Cleanup(cancel)
	return ctx
}

// stop interrupts the hub where the OS can, so that it gets to clean up, and returns what it
// printed.
func (h *hub) stop() string {
	if !h.stopped {
		h.stopped = true
		if runtime.GOOS == "windows" || h.cmd.Process.Signal(os.Interrupt) != nil {
			h.cmd.Process.Kill()
		}
		select {
		case <-h.exited:
		case <-time.After(10 * time.Second):
			h.cmd.Process.Kill()
			<-h.exited
			h.t.Error("the hub did not stop when interrupted")
		}
	}
	return h.out.String()
}

func (h *hub) get(path string) (*http.Response, string) {
	h.t.Helper()
	res, err := http.Get(h.base + path)
	if err != nil {
		h.t.Fatal(err)
	}
	defer res.Body.Close()
	body, err := io.ReadAll(res.Body)
	if err != nil {
		h.t.Fatal(err)
	}
	return res, string(body)
}

func (h *hub) getJSON(path string, v any) *http.Response {
	h.t.Helper()
	res, body := h.get(path)
	if err := json.Unmarshal([]byte(body), v); err != nil {
		h.t.Fatalf("GET %s: %v in %.300q", path, err, body)
	}
	return res
}

func eventually(t *testing.T, what string, ok func() bool) {
	t.Helper()
	deadline := time.Now().Add(15 * time.Second)
	for !ok() {
		if time.Now().After(deadline) {
			t.Fatalf("timed out waiting for %s", what)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

type gameState struct {
	Players []struct {
		X float64 `json:"x"`
	} `json:"players"`
	Map *struct {
		Version string `json:"version"`
		MaxZoom int    `json:"maxZoom"`
	} `json:"map"`
}

type questLog struct {
	Save struct {
		Folder string `json:"folder"`
	} `json:"save"`
	Quests map[string][]struct {
		Title   string `json:"title"`
		Tracked bool   `json:"tracked"`
	} `json:"quests"`
	Ignored []struct {
		File string `json:"file"`
	} `json:"ignored"`
}

func (q questLog) trackedTitles() (titles []string) {
	for _, quests := range q.Quests {
		for _, quest := range quests {
			if quest.Tracked {
				titles = append(titles, quest.Title)
			}
		}
	}
	return titles
}

func TestDemoAloneOnAnEmptyMachine(t *testing.T) {
	m := newMachine(t)
	h := m.start("-demo", "-demo-speed", "20")

	// The demo moves up the home page once the hub's first lookup of its folders has ended.
	var home string
	eventually(t, "the home page to list the demo as found", func() bool {
		_, home = h.get("")
		return strings.Contains(home, "Owner: "+demo.Game.Owner+".")
	})
	if demoAt, missingAt := strings.Index(home, `href="/demo/"`), strings.Index(home, "Not found on this machine"); demoAt < 0 || missingAt < demoAt || !strings.Contains(home[missingAt:], `href="/big-walk/"`) || strings.Contains(home, "Not checked") {
		t.Errorf("want the demo found and Big Walk not, on an empty machine: %q", home)
	}
	// The built client, or on a fresh clone the page that says it was not built.
	if want, err := fs.ReadFile(demo.Game.Client, "index.html"); err != nil {
		t.Error(err)
	} else if res, page := h.get("demo/"); res.StatusCode != 200 || page != string(want) {
		t.Errorf("demo page %d %.200s", res.StatusCode, page)
	}

	var first gameState
	_, firstBody := h.get("demo/state")
	json.Unmarshal([]byte(firstBody), &first)
	eventually(t, "the state to change", func() bool {
		_, body := h.get("demo/state")
		return body != firstBody
	})

	events, cancel := h.events("demo/events")
	defer cancel()
	awaitEvent(t, events, "state")

	var log questLog
	if res := h.getJSON("demo/quests", &log); res.StatusCode != 200 || len(log.trackedTitles()) == 0 || log.trackedTitles()[0] == "" {
		t.Errorf("quests %d %+v", res.StatusCode, log)
	}
	if len(log.Ignored) != 1 {
		t.Errorf("ignored %+v", log.Ignored)
	}

	var played struct {
		Playthroughs []json.RawMessage `json:"playthroughs"`
	}
	h.getJSON("demo/playthroughs", &played)
	if len(played.Playthroughs) != 2 {
		t.Errorf("playthroughs %s", played.Playthroughs)
	}

	var state gameState
	h.getJSON("demo/state", &state)
	if state.Map == nil {
		t.Fatalf("no map in the state")
	}
	res, tile := h.get(fmt.Sprintf("demo/tiles/%s/%d/0/0", state.Map.Version, state.Map.MaxZoom))
	if _, err := png.Decode(strings.NewReader(tile)); err != nil || res.StatusCode != 200 {
		t.Errorf("tile %d: %v", res.StatusCode, err)
	}

	out := h.stop()
	if want := strings.Replace(h.base, "127.0.0.1", "localhost", 1) + "demo/"; !strings.Contains(out, want) {
		t.Errorf("no demo line with its URL in %q", out)
	}
	if left, _ := os.ReadDir(m.tmp); len(left) != 0 && runtime.GOOS != "windows" {
		t.Errorf("the hub left %v in its temp folder", left)
	}
}

func (h *hub) events(path string) (<-chan string, context.CancelFunc) {
	h.t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	req, err := http.NewRequestWithContext(ctx, "GET", h.base+path, nil)
	if err != nil {
		h.t.Fatal(err)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		h.t.Fatal(err)
	}
	names := make(chan string, 64)
	go func() {
		defer res.Body.Close()
		lines := bufio.NewScanner(res.Body)
		for lines.Scan() {
			if name, ok := strings.CutPrefix(lines.Text(), "data: "); ok {
				select {
				case names <- name:
				default:
				}
			}
		}
	}()
	return names, cancel
}

func awaitEvent(t *testing.T, events <-chan string, want string) {
	t.Helper()
	timeout := time.After(15 * time.Second)
	for {
		select {
		case name := <-events:
			if name == want {
				return
			}
		case <-timeout:
			t.Fatalf("no %q event", want)
		}
	}
}

func TestWithoutDemoThereIsNoDemo(t *testing.T) {
	h := newMachine(t).start()
	if res, _ := h.get("demo/"); res.StatusCode != 404 {
		t.Errorf("GET /demo/ is %d", res.StatusCode)
	}
	if _, home := h.get(""); strings.Contains(strings.ToLower(home), "demo") {
		t.Errorf("home page %q", home)
	}
}

func TestOutsidePluginIsReachableThroughItsPrefix(t *testing.T) {
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprintf(w, "hello from outside at %s", r.URL.Path)
	}))
	defer backend.Close()
	m := newMachine(t)
	m.writeConfig(map[string]any{"outside": []map[string]string{{"id": "hello", "name": "Hello Outside", "address": backend.Listener.Addr().String()}}})
	h := m.start()

	if res, body := h.get("hello/there"); res.StatusCode != 200 || body != "hello from outside at /there" {
		t.Errorf("%d %q", res.StatusCode, body)
	}
	if _, home := h.get(""); !strings.Contains(home, "Hello Outside") {
		t.Errorf("home page %q", home)
	}
}

var gameStart = time.Date(2031, 5, 4, 9, 0, 0, 0, time.UTC)

func playTo(t *testing.T, install, profile string, d time.Duration) *sim.Game {
	t.Helper()
	game, err := sim.New(sim.Options{Install: install, Saves: filepath.Join(profile, "saves"), Seed: 7, Start: gameStart, BrokenMod: true})
	if err != nil {
		t.Fatal(err)
	}
	step(t, game, d)
	return game
}

func step(t *testing.T, game *sim.Game, d time.Duration) {
	t.Helper()
	if err := game.Step(d); err != nil {
		t.Fatal(err)
	}
}

func stateFile(t *testing.T, install string) string {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(install, "adapter", "state.json"))
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

func (h *hub) awaitState(install string) {
	h.t.Helper()
	eventually(h.t, "the hub to serve the game's state file", func() bool {
		_, body := h.get("demo/state")
		return body == stateFile(h.t, install)
	})
}

func assertFoundNotSimulated(t *testing.T, m *machine, install, profile string) {
	t.Helper()
	game := playTo(t, install, profile, 37*time.Second)
	h := m.start("-demo")
	h.awaitState(install)
	step(t, game, 10*time.Second)
	h.awaitState(install)
	if left, _ := os.ReadDir(m.tmp); len(left) != 0 {
		t.Errorf("the hub simulated a game of its own: %v", left)
	}
}

func TestDemoFoundThroughSteam(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("only on Linux does the hub look for Steam in the home folder, which a test can point at its own")
	}
	m := newMachine(t)
	install, profile := m.steamLibrary(demo.Game.Launchers.Steam, "Harbour Courier")
	assertFoundNotSimulated(t, m, install, profile)
}

func TestDemoFoundThroughTheConfig(t *testing.T) {
	m := newMachine(t)
	root := t.TempDir()
	install, profile := filepath.Join(root, "install"), filepath.Join(root, "profile")
	mkdir(t, install)
	mkdir(t, profile)
	m.writeConfig(map[string]any{"games": map[string]any{"demo": map[string]string{"install": install, "profile": profile}}})
	assertFoundNotSimulated(t, m, install, profile)
}

func configuredGame(t *testing.T, played time.Duration) (m *machine, game *sim.Game, install, profile string) {
	t.Helper()
	m = newMachine(t)
	root := t.TempDir()
	install, profile = filepath.Join(root, "install"), filepath.Join(root, "profile")
	mkdir(t, install)
	mkdir(t, profile)
	m.writeConfig(map[string]any{"games": map[string]any{"demo": map[string]string{"install": install, "profile": profile}}})
	return m, playTo(t, install, profile, played), install, profile
}

func stays(t *testing.T, what string, want string, get func() string) {
	t.Helper()
	for deadline := time.Now().Add(time.Second); time.Now().Before(deadline); time.Sleep(50 * time.Millisecond) {
		if got := get(); got != want {
			t.Fatalf("%s changed to %.200q from %.200q", what, got, want)
		}
	}
}

func TestStateAndItsAgeStandStillWhenTheGameStops(t *testing.T) {
	m, game, install, _ := configuredGame(t, 30*time.Second)
	h := m.start("-demo")
	h.awaitState(install)
	res, _ := h.get("demo/state")
	before := res.Header.Get("Last-Modified")

	step(t, game, 10*time.Second)
	eventually(t, "Last-Modified to advance", func() bool {
		res, _ := h.get("demo/state")
		return res.Header.Get("Last-Modified") != before
	})
	game.Close()
	h.awaitState(install)
	res, last := h.get("demo/state")
	stopped := res.Header.Get("Last-Modified")
	stays(t, "state or its Last-Modified", last+stopped, func() string {
		res, body := h.get("demo/state")
		return body + res.Header.Get("Last-Modified")
	})
}

func TestATornStateIsNeverServed(t *testing.T) {
	m, game, install, _ := configuredGame(t, 30*time.Second)
	h := m.start("-demo")
	h.awaitState(install)
	_, complete := h.get("demo/state")

	game.TearNextState()
	step(t, game, time.Second)
	if json.Valid([]byte(stateFile(t, install))) {
		t.Fatal("the simulator did not tear the state file")
	}
	stays(t, "state", complete, func() string {
		_, body := h.get("demo/state")
		return body
	})

	step(t, game, time.Second)
	h.awaitState(install)
}

func TestACrashedSaveDoesNotBreakTheQuestLog(t *testing.T) {
	m, game, _, profile := configuredGame(t, 590*time.Second)
	h := m.start("-demo")
	game.CrashDuringNextSave()
	step(t, game, 20*time.Second)

	var cut []string
	saves, _ := filepath.Glob(filepath.Join(profile, "saves", "*", "save.dat"))
	for _, path := range saves {
		if saveIsCutShort(t, path) {
			cut = append(cut, filepath.Base(filepath.Dir(path)))
		}
	}
	if len(cut) == 0 {
		t.Fatal("the simulator did not cut a save short")
	}

	var log questLog
	res := h.getJSON("demo/quests", &log)
	if res.StatusCode != 200 || log.Save.Folder == "" || slices.Contains(cut, log.Save.Folder) || len(log.trackedTitles()) == 0 {
		t.Errorf("%d %+v, saves cut short: %v", res.StatusCode, log, cut)
	}
}

// FILES.md: a save is a 16-byte header plus 16 bytes per record.
func saveIsCutShort(t *testing.T, path string) bool {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return len(data) < 16 || len(data) != 16+16*int(binary.LittleEndian.Uint32(data[8:]))
}

func (m *machine) assertTmpEmpty() {
	m.t.Helper()
	if left, _ := os.ReadDir(m.tmp); len(left) != 0 && runtime.GOOS != "windows" {
		m.t.Errorf("the hub left %v in its temp folder", left)
	}
}

func TestDemoSpeedMustBePositiveAndFinite(t *testing.T) {
	for _, speed := range []string{"0", "-1", "NaN", "Inf"} {
		t.Run(speed, func(t *testing.T) {
			m := newMachine(t)
			cmd := m.command(freePort(t), "-demo", "-demo-speed="+speed)
			cmd.WaitDelay = 10 * time.Second
			time.AfterFunc(10*time.Second, func() { cmd.Process.Kill() })
			out, err := cmd.CombinedOutput()
			if err == nil || !strings.Contains(string(out), "-demo-speed") {
				t.Errorf("the hub did not refuse the speed: %v\n%s", err, out)
			}
			m.assertTmpEmpty()
		})
	}
}

func TestSimulatedDemoKeptToTheSavesTierServesOnlyItsSaves(t *testing.T) {
	m := newMachine(t)
	m.writeConfig(map[string]any{"games": map[string]any{"demo": map[string]string{"tier": "saves"}}})
	h := m.start("-demo", "-demo-speed", "20")

	eventually(t, "the home page to list the demo as found", func() bool {
		_, home := h.get("")
		return strings.Contains(home, "You chose in the config (games.demo.tier) to keep it to what the game writes.")
	})
	if _, home := h.get(""); strings.Contains(home, "adapter install demo") || strings.Contains(home, "With its adapter") {
		t.Errorf("the home page offers the demo's adapter: %q", home)
	}
	var played struct {
		Playthroughs []json.RawMessage `json:"playthroughs"`
	}
	if res := h.getJSON("demo/playthroughs", &played); len(played.Playthroughs) != 2 || res.Header.Get("GBSP-Tier") != "saves" {
		t.Errorf("playthroughs %s, GBSP-Tier %q", played.Playthroughs, res.Header.Get("GBSP-Tier"))
	}
	// The simulated game has played, and written its state, before the hub serves it.
	res, state := h.get("demo/state")
	if want := demo.Game.StateFiles.Documents["state"].Default; state != want || res.Header.Get("Last-Modified") != "" {
		t.Errorf("state %q, Last-Modified %q; want the default %q and none", state, res.Header.Get("Last-Modified"), want)
	}
}

func TestATierThatCannotBeChosenStopsTheHub(t *testing.T) {
	m := newMachine(t)
	m.writeConfig(map[string]any{"games": map[string]any{"noita": map[string]string{"tier": "live"}}})
	config := filepath.Join(m.config, "gbsp", "config.json")
	for _, args := range [][]string{{}, {"adapter"}} {
		if line := m.failsWithOneLine(args...); !strings.Contains(line, config+": games.noita.tier is \"live\"") {
			t.Errorf("gbsp %v: %s", args, line)
		}
	}
}

func TestDemoAtAbsurdSpeedStopsAtOnce(t *testing.T) {
	m := newMachine(t)
	h := m.start("-demo", "-demo-speed", "1e6")
	started := time.Now()
	h.stop()
	if took := time.Since(started); took > time.Second {
		t.Errorf("the hub took %v to stop", took)
	}
	m.assertTmpEmpty()
}

func TestInterruptAtAnyMomentOfStartupLeavesNoTempFolder(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("a process cannot be sent an interrupt here")
	}
	m := newMachine(t)
	for _, delay := range []time.Duration{0, 5, 20, 100, 500, 950, 1000, 1030, 1060, 1100} {
		cmd := m.command(freePort(t), "-demo")
		if err := cmd.Start(); err != nil {
			t.Fatal(err)
		}
		time.Sleep(delay * time.Millisecond)
		cmd.Process.Signal(os.Interrupt)
		waited := make(chan struct{})
		go func() { cmd.Wait(); close(waited) }()
		select {
		case <-waited:
		case <-time.After(10 * time.Second):
			cmd.Process.Kill()
			<-waited
			t.Fatalf("the hub did not stop %vms after launch", int64(delay))
		}
		m.assertTmpEmpty()
	}
}

func TestPlainDemoStartsWithoutWaiting(t *testing.T) {
	m := newMachine(t)
	hubBinary(t) // built here if no test has yet, so that the build is not timed
	started := time.Now()
	m.start("-demo")
	if took := time.Since(started); took > 700*time.Millisecond {
		t.Errorf("the hub took %v to serve", took)
	}
}

func TestSimulatedDemoDoesNotLookForFoldersItAlreadyHas(t *testing.T) {
	m := newMachine(t)
	out := m.start("-demo").stop()
	if !strings.Contains(out, "Demo game (simulated)") || strings.Contains(out, "demo: install folder not found") {
		t.Errorf("hub output %q", out)
	}
}

func TestDemoWithOnlyAnInstallFolderIsServedNotSimulated(t *testing.T) {
	m := newMachine(t)
	install := t.TempDir()
	m.writeConfig(map[string]any{"games": map[string]any{"demo": map[string]string{"install": install}}})
	h := m.start("-demo")
	out := h.stop()
	if !strings.Contains(out, install) || strings.Contains(out, "simulated") {
		t.Errorf("hub output %q", out)
	}
	m.assertTmpEmpty()
}

func TestDemoWithOnlyAProfileIsSimulated(t *testing.T) {
	m := newMachine(t)
	profile := t.TempDir()
	m.writeConfig(map[string]any{"games": map[string]any{"demo": map[string]string{"profile": profile}}})
	h := m.start("-demo")
	eventually(t, "the simulated game's state", func() bool {
		res, _ := h.get("demo/state")
		return res.StatusCode == 200
	})
	if out := h.stop(); !strings.Contains(out, "Demo game (simulated)") || !strings.Contains(out, profile) {
		t.Errorf("hub output %q", out)
	}
}

func TestDemoStartupLineSaysWhenTheConfiguredFolderDoesNotExist(t *testing.T) {
	m := newMachine(t)
	install := filepath.Join(t.TempDir(), "missing")
	m.writeConfig(map[string]any{"games": map[string]any{"demo": map[string]string{"install": install}}})
	out := m.start("-demo").stop()
	if !strings.Contains(out, install+" does not exist") {
		t.Errorf("hub output %q", out)
	}
}

func TestClientFolderOfTheDemoNeedsTheDemo(t *testing.T) {
	m := newMachine(t)
	client := t.TempDir()
	write(t, filepath.Join(client, "index.html"), "my own client")

	h := m.start("-demo", "-client", "demo="+client)
	if _, page := h.get("demo/"); page != "my own client" {
		t.Errorf("demo page %.200q", page)
	}

	out, err := m.command(freePort(t), "-client", "demo="+client).CombinedOutput()
	if err == nil || !strings.Contains(string(out), "demo") {
		t.Errorf("the hub took a client for a game it does not serve: %v\n%s", err, out)
	}
}

func TestSimulatorFailureIsLoggedOnce(t *testing.T) {
	m := newMachine(t)
	h := m.start("-demo", "-demo-speed", "20")
	installs, _ := filepath.Glob(filepath.Join(m.tmp, "gbsp-demo*", "install"))
	if len(installs) != 1 {
		t.Fatalf("simulated game's folders: %v", installs)
	}
	if err := os.RemoveAll(installs[0]); err != nil {
		t.Fatal(err)
	}
	write(t, installs[0], "in the way")
	eventually(t, "the failure to be logged", func() bool {
		return strings.Contains(h.out.String(), "simulated game stopped")
	})
	if n := strings.Count(h.stop(), "simulated game stopped"); n != 1 {
		t.Errorf("logged %d times", n)
	}
}

func TestAnOutsideGamePluginWithABuiltInIDNamesTheConfig(t *testing.T) {
	m := newMachine(t)
	m.writeConfig(map[string]any{"outside": []map[string]string{{"id": "noita", "name": "Noita", "address": "127.0.0.1:1"}}})
	config := filepath.Join(m.config, "gbsp", "config.json")
	if r := m.runCommand(); r.err == nil || !strings.Contains(r.stderr, config+": outside game plugin \"noita\" in the config: ") {
		t.Errorf("got %v:\n%s", r.err, r.stderr)
	}
}
