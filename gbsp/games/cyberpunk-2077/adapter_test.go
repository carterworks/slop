package cyberpunk2077

import (
	"bytes"
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"gbsp/core"
	"gbsp/games/cyberpunk-2077/citymap"
)

func need(t *testing.T, name string) core.Need {
	t.Helper()
	for _, n := range Game.Adapter.Needs {
		if n.Name == name {
			return n
		}
	}
	t.Fatalf("no need %q in %v", name, Game.Adapter.Needs)
	return core.Need{}
}

func writeFile(t *testing.T, root, path, content string) {
	t.Helper()
	file := filepath.Join(root, filepath.FromSlash(path))
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestTheAdapterIsAScriptCyberEngineTweaksRuns(t *testing.T) {
	folders := core.Folders{Install: t.TempDir(), Profile: t.TempDir()}
	if err := Game.InstallAdapter(folders); err == nil {
		t.Fatal("installed into a game with no Cyber Engine Tweaks mods folder")
	}
	mods := filepath.Join(folders.Install, "bin", "x64", "plugins", "cyber_engine_tweaks", "mods")
	if err := os.MkdirAll(mods, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := Game.InstallAdapter(folders); err != nil {
		t.Fatal(err)
	}
	placed, err := os.ReadFile(filepath.Join(mods, "gbsp", "init.lua"))
	if err != nil {
		t.Fatal(err)
	}
	script, _ := os.ReadFile(filepath.Join("adapter", "init.lua"))
	if len(script) == 0 || !bytes.Equal(placed, script) {
		t.Errorf("placed %d bytes, want the %d of adapter/init.lua", len(placed), len(script))
	}
	if err := Game.RemoveAdapter(folders); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(mods, "gbsp")); !os.IsNotExist(err) {
		t.Errorf("mods/gbsp left behind: %v", err)
	}
	if _, err := os.Stat(mods); err != nil {
		t.Errorf("Cyber Engine Tweaks' mods folder went with the adapter: %v", err)
	}
}

func TestCyberEngineTweaksIsNeededAndStartedOnce(t *testing.T) {
	check := need(t, cetNeed).Check
	if got := check(core.Folders{}); got != core.NotChecked {
		t.Errorf("with no install folder: got %v, want NotChecked", got)
	}
	f := core.Folders{Install: t.TempDir()}
	if got := check(f); got != core.NotMet {
		t.Errorf("without Cyber Engine Tweaks: got %v, want NotMet", got)
	}
	writeFile(t, f.Install, "bin/x64/plugins/cyber_engine_tweaks.asi", "made up")
	os.MkdirAll(filepath.Join(f.Install, "bin", "x64", "plugins", "cyber_engine_tweaks", "mods"), 0o755)
	if got := check(f); got != core.NotMet {
		t.Errorf("without the version.dll that loads it: got %v, want NotMet", got)
	}
	writeFile(t, f.Install, "bin/x64/version.dll", "made up")
	os.Remove(filepath.Join(f.Install, "bin", "x64", "plugins", "cyber_engine_tweaks", "mods"))
	if got := check(f); got != core.NotMet {
		t.Errorf("before its first start made the mods folder: got %v, want NotMet", got)
	}
	os.MkdirAll(filepath.Join(f.Install, "bin", "x64", "plugins", "cyber_engine_tweaks", "mods"), 0o755)
	if got := check(f); got != core.Met {
		t.Errorf("installed and started: got %v, want Met", got)
	}
}

func steamWithLaunchOptions(t *testing.T, options string) []string {
	t.Helper()
	root := t.TempDir()
	vdf := `"UserLocalConfigStore" { "Software" { "Valve" { "Steam" { "apps" { "1091500" { "LaunchOptions" "` + options + `" } } } } } }`
	writeFile(t, root, "userdata/1/config/localconfig.vdf", vdf)
	return []string{root}
}

func TestTheLaunchOptionNeedGivesTheOption(t *testing.T) {
	if help := need(t, launchOptionNeed).Help; !strings.Contains(help, `WINEDLLOVERRIDES="winmm,version=n,b" %command%`) {
		t.Errorf("help %q does not give the launch option", help)
	}
}

func TestTheLaunchOptionIsReadFromSteamOnLinux(t *testing.T) {
	fromSteam := core.Folders{Install: t.TempDir(), Launcher: core.SteamLauncher}
	for options, want := range map[string]core.NeedState{
		`MANGOHUD=1 %command%`:                             core.NotMet,
		`WINEDLLOVERRIDES=\"winmm,version=n,b\" %command%`: core.Met,
		`WINEDLLOVERRIDES=\"winhttp=n,b\" %command%`:       core.NotMet,
		// Without %command%, Steam passes the options to the game as arguments.
		`WINEDLLOVERRIDES=\"version=n,b\"`: core.NotMet,
		// Wine keeps the last override of a DLL.
		`WINEDLLOVERRIDES=\"version=n,b;version=b\" %command%`: core.NotMet,
	} {
		if got := launchOptionState("linux", fromSteam, steamWithLaunchOptions(t, options)); got != want {
			t.Errorf("%s: got %v, want %v", options, got, want)
		}
	}
}

func TestTheLaunchOptionIsNotCheckedOnLinuxOutsideSteam(t *testing.T) {
	with := steamWithLaunchOptions(t, `WINEDLLOVERRIDES=\"winmm,version=n,b\" %command%`)
	if got := launchOptionState("linux", core.Folders{Install: t.TempDir()}, with); got != core.NotChecked {
		t.Errorf("got %v, want NotChecked whatever Steam holds", got)
	}
}

func TestTheLaunchOptionIsMetOffLinux(t *testing.T) {
	without := steamWithLaunchOptions(t, `MANGOHUD=1 %command%`)
	if got := launchOptionState("windows", core.Folders{Install: t.TempDir(), Launcher: core.SteamLauncher}, without); got != core.Met {
		t.Errorf("got %v, want Met", got)
	}
}

func TestTheAdaptersStateIsServedAsWritten(t *testing.T) {
	f := newFixture(t)
	f.install(t)
	status, header, doc := f.get(t, "/live")
	if status != http.StatusOK || doc["player"] != nil || header.Get("Last-Modified") != "" {
		t.Fatalf("before the adapter writes: %d %v %v", status, header, doc)
	}
	const state = "bin/x64/plugins/cyber_engine_tweaks/mods/gbsp/live.json"
	writeFile(t, f.folders.Install, state, `{"player":{"x":-12.5,"y":40,"z":3,"heading":270},"tracked":{"quest":"A made-up job","objective":"Go","targets":[]}}`)
	_, header, doc = f.get(t, "/live")
	if player, _ := doc["player"].(map[string]any); player["heading"] != 270.0 || header.Get("Last-Modified") == "" {
		t.Errorf("written: %v %v", header, doc)
	}
	writeFile(t, f.folders.Install, state, `{"player":{"x":-12.5,"y":4`)
	if _, _, doc = f.get(t, "/live"); doc["tracked"] == nil {
		t.Errorf("a half-written file replaced the last good copy: %v", doc)
	}
}

// TestRealLiveState checks what the adapter writes while the game runs: V and every place it
// names lie on the city map, and the state is rewritten about once a second.
func TestRealLiveState(t *testing.T) {
	install := os.Getenv("GBSP_CYBERPUNK_LIVE_DIR")
	if install == "" {
		t.Skip("set GBSP_CYBERPUNK_LIVE_DIR to a Cyberpunk 2077 install whose adapter is running in the world to run this test")
	}
	t.Setenv("XDG_CACHE_HOME", t.TempDir())
	f := &fixture{server: serve(t, Game, func() core.Folders { return core.Folders{Install: install} })}

	var m citymap.Info
	for start := time.Now(); ; time.Sleep(time.Second) {
		status, _, body := f.raw(t, "/map")
		if status == http.StatusOK {
			if err := json.Unmarshal(body, &m); err != nil {
				t.Fatal(err)
			}
			break
		}
		if time.Since(start) > 3*time.Minute {
			t.Fatalf("map still answers %d", status)
		}
	}
	onMap := func(what string, p map[string]any) {
		x, xok := p["x"].(float64)
		y, yok := p["y"].(float64)
		if !xok || !yok || x < m.West || x > m.West+m.Size || y > m.North || y < m.North-m.Size {
			t.Errorf("%s %v is off the map %+v", what, p, m)
		}
	}

	read := func() (time.Time, map[string]any) {
		_, header, body := f.raw(t, "/live")
		var doc map[string]any
		if err := json.Unmarshal(body, &doc); err != nil {
			t.Fatal(err)
		}
		at, err := http.ParseTime(header.Get("Last-Modified"))
		if err != nil {
			t.Fatalf("no Last-Modified: the adapter has not written: %v", err)
		}
		return at, doc
	}
	first, doc := read()
	if age := time.Since(first); age > 10*time.Second {
		t.Fatalf("live state is %v old: the game is not running the adapter", age)
	}
	t.Logf("live: %v", doc)
	player, _ := doc["player"].(map[string]any)
	if player == nil {
		t.Fatal("no player: load a save first")
	}
	onMap("V", player)
	if h, ok := player["heading"].(float64); !ok || h < 0 || h >= 360 {
		t.Errorf("heading %v", player["heading"])
	}
	if tracked, ok := doc["tracked"].(map[string]any); ok {
		if tracked["objective"] == "" || tracked["quest"] == "" {
			t.Errorf("tracked without its text: %v", tracked)
		}
		for _, p := range tracked["targets"].([]any) {
			onMap("target", p.(map[string]any))
		}
	}
	if pin, ok := doc["waypoint"].(map[string]any); ok {
		onMap("waypoint", pin)
	}
	time.Sleep(2500 * time.Millisecond)
	if next, _ := read(); !next.After(first) {
		t.Errorf("not rewritten in 2.5 s: %v then %v", first, next)
	}
}
