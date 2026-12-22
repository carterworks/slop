package main

import (
	"bytes"
	"errors"
	"io/fs"
	"maps"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"gbsp/core"
	bigwalk "gbsp/games/big-walk"
	"gbsp/games/demo"
	"gbsp/games/demo/sim"
)

const (
	demoSettingsFile    = "gbsp.settings.json"
	demoSettingsContent = `{"autosaveSeconds":30}` + "\n"
	customSettingsHelp  = "In Harbour Courier's settings, turn on Custom settings, then restart the game."
	launchOptionHelp    = `Set Big Walk's launch options to WINEDLLOVERRIDES="winhttp=n,b" %command% so that BepInEx loads under Proton or Wine, with the setting first if they hold another command, such as a performance overlay, since after one it does not reach the game; in Steam, they are in the game's Properties.`
)

type result struct {
	stdout, stderr string
	err            error
}

// runCommand holds the hub's port on every interface while the command runs, so a command that
// tried to serve would fail rather than pass.
func (m *machine) runCommand(args ...string) result {
	m.t.Helper()
	held, err := net.Listen("tcp", ":0")
	if err != nil {
		m.t.Fatal(err)
	}
	defer held.Close()
	cmd := m.command(held.Addr().(*net.TCPAddr).Port, args...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout, cmd.Stderr = &stdout, &stderr
	if err := cmd.Start(); err != nil {
		m.t.Fatal(err)
	}
	timer := time.AfterFunc(10*time.Second, func() { cmd.Process.Kill() })
	err = cmd.Wait()
	if !timer.Stop() {
		m.t.Fatalf("gbsp %v did not return on its own:\n%s%s", args, stdout.String(), stderr.String())
	}
	m.assertTmpEmpty()
	return result{stdout.String(), stderr.String(), err}
}

func (m *machine) succeeds(args ...string) string {
	m.t.Helper()
	r := m.runCommand(args...)
	if r.err != nil || r.stderr != "" {
		m.t.Fatalf("gbsp %v: %v\nstdout:\n%s\nstderr:\n%s", args, r.err, r.stdout, r.stderr)
	}
	return r.stdout
}

func (m *machine) failsWithOneLine(args ...string) string {
	m.t.Helper()
	r := m.runCommand(args...)
	line := strings.TrimSuffix(r.stderr, "\n")
	if r.err == nil || line == "" || strings.Contains(line, "\n") || r.stdout != "" {
		m.t.Fatalf("gbsp %v: want a non-zero exit and one line on stderr, got %v\nstdout:\n%s\nstderr:\n%s", args, r.err, r.stdout, r.stderr)
	}
	return line
}

// playedDemo is a demo game played for a moment in folders that the config gives.
func playedDemo(t *testing.T, customSettings bool) (m *machine, install, profile string) {
	t.Helper()
	m = newMachine(t)
	install, profile = filepath.Join(m.home, "games", "install"), filepath.Join(m.home, "games", "profile")
	m.writeConfig(map[string]any{"games": map[string]any{"demo": map[string]string{"install": install, "profile": profile}}})
	play(t, install, profile, customSettings)
	return m, install, profile
}

func play(t *testing.T, install, profile string, customSettings bool) {
	t.Helper()
	game, err := sim.New(sim.Options{Install: install, Saves: filepath.Join(profile, "saves"), Seed: 7, Start: gameStart, CustomSettings: customSettings})
	if err != nil {
		t.Fatal(err)
	}
	step(t, game, time.Second)
	game.Close()
}

// snapshot is every file under root with its content and modification time.
func snapshot(t *testing.T, root string) map[string]string {
	t.Helper()
	files := map[string]string{}
	err := filepath.WalkDir(root, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		// Not d.Info: on Windows it gives the time in the parent's listing, which NTFS brings up to
		// date for a folder only some time after the folder changed.
		info, err := os.Lstat(path)
		if err != nil {
			return err
		}
		entry := info.ModTime().String()
		if !d.IsDir() {
			data, err := os.ReadFile(path)
			if err != nil {
				return err
			}
			entry += " " + string(data)
		}
		files[path] = entry
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	return files
}

func assertContains(t *testing.T, out string, wants ...string) {
	t.Helper()
	for _, want := range wants {
		if !strings.Contains(out, want) {
			t.Errorf("no %q in:\n%s", want, out)
		}
	}
}

func assertLacks(t *testing.T, out string, unwanted ...string) {
	t.Helper()
	for _, s := range unwanted {
		if strings.Contains(out, s) {
			t.Errorf("%q in:\n%s", s, out)
		}
	}
}

// withNoAdapter is a game of the hub's that has no adapter, so that a test of what is said of
// one does not stop testing it when a game named in it gains one.
func withNoAdapter(t *testing.T) core.Game {
	t.Helper()
	for _, g := range games {
		if hasNoAdapter(g) {
			return g
		}
	}
	t.Skip("every game of the hub's has an adapter")
	return core.Game{}
}

func TestAdapterReportBeforeInstall(t *testing.T) {
	m, install, _ := playedDemo(t, false)
	out := m.succeeds("-demo", "adapter")
	t.Logf("gbsp -demo adapter:\n%s", out)

	assertContains(t, out,
		"Big Walk, id big-walk: not found on this machine", "games.big-walk.install",
		"Harbour Courier (demo), id demo:",
		filepath.Join(install, demoSettingsFile)+": missing",
		"Custom settings turned on: not met. "+customSettingsHelp,
		"gbsp -demo adapter install demo")
	assertLacks(t, out, "gbsp-big-walk.dll", "BepInEx")
	last := -1
	for _, g := range append(slices.Clone(games), demo.Game) {
		at := strings.Index(out, g.Name+", id "+g.ID+":")
		if at < last {
			t.Errorf("%s out of the hub's order:\n%s", g.ID, out)
		}
		last = at
		noAdapter := g.Name + ", id " + g.ID + ": no adapter.\n"
		if hasNoAdapter(g) {
			assertContains(t, out, noAdapter+"  "+g.Support()+"\n")
		} else {
			assertLacks(t, out, noAdapter)
		}
	}
	if _, err := os.Stat(filepath.Join(install, demoSettingsFile)); err == nil {
		t.Error("the report placed the adapter file")
	}
}

func TestAdapterInstallPlacesItsFilesOnce(t *testing.T) {
	m, install, _ := playedDemo(t, false)
	out := m.succeeds("-demo", "adapter", "install", "demo")
	t.Logf("gbsp -demo adapter install demo:\n%s", out)

	file := filepath.Join(install, demoSettingsFile)
	if data, err := os.ReadFile(file); err != nil || string(data) != demoSettingsContent {
		t.Fatalf("%s: %q %v", file, data, err)
	}
	assertContains(t, out, file, "Custom settings turned on", customSettingsHelp)

	before := snapshot(t, m.home)
	m.succeeds("-demo", "adapter", "install", "demo")
	if after := snapshot(t, m.home); !maps.Equal(before, after) {
		t.Error("a second install changed the disk")
	}

	report := m.succeeds("-demo", "adapter")
	assertContains(t, report, file+": placed")
	assertLacks(t, report, "adapter install")
}

func TestAdapterNeedMetWithCustomSettingsOn(t *testing.T) {
	m, install, _ := playedDemo(t, true)
	config := filepath.Join(m.config, "gbsp", "config.json")
	elsewhere := filepath.Join(m.home, "my-config.json")
	if err := os.Rename(config, elsewhere); err != nil {
		t.Fatal(err)
	}

	report := m.succeeds("-config", elsewhere, "-demo", "adapter")
	assertContains(t, report, filepath.Join(install, demoSettingsFile)+": missing",
		"Custom settings turned on: met", "gbsp -config "+elsewhere+" -demo adapter install demo")
	assertLacks(t, report, customSettingsHelp)

	assertLacks(t, m.succeeds("-config", elsewhere, "-demo", "adapter", "install", "demo"), customSettingsHelp)
}

func TestAdapterRemoveDeletesOnlyItsFiles(t *testing.T) {
	m, install, _ := playedDemo(t, false)
	before := snapshot(t, m.home)
	m.succeeds("-demo", "adapter", "install", "demo")

	out := m.succeeds("-demo", "adapter", "remove", "demo")
	t.Logf("gbsp -demo adapter remove demo:\n%s", out)
	file := filepath.Join(install, demoSettingsFile)
	assertContains(t, out, file)
	if _, err := os.Stat(file); err == nil {
		t.Fatal("the adapter file is still there")
	}
	after := snapshot(t, m.home)
	delete(before, install)
	delete(after, install)
	if !maps.Equal(before, after) {
		t.Error("remove touched files beside the adapter's")
	}

	again := m.succeeds("-demo", "adapter", "remove", "demo")
	t.Logf("gbsp -demo adapter remove demo, again:\n%s", again)
	assertLacks(t, again, file)
}

func TestAdapterRemoveDeletesTheModsFolderWithWhatTheModWrote(t *testing.T) {
	m := newMachine(t)
	install := filepath.Join(m.home, "Noita")
	other := filepath.Join(install, "mods", "other", "init.lua")
	write(t, other, "another mod")
	m.writeConfig(map[string]any{"games": map[string]any{"noita": map[string]string{"install": install}}})
	m.succeeds("adapter", "install", "noita")
	ours := filepath.Join(install, "mods", "gbsp")
	write(t, filepath.Join(ours, "live.json"), `{"player":null}`)

	out := m.succeeds("adapter", "remove", "noita")
	t.Logf("gbsp adapter remove noita:\n%s", out)
	assertContains(t, out, "Removed the adapter of Noita:\n  "+ours+", a folder with the 2 files GBSP placed and 1 file the adapter wrote\n")
	if _, err := os.Lstat(ours); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("%s is still there (%v)", ours, err)
	}
	if data, err := os.ReadFile(other); string(data) != "another mod" {
		t.Fatalf("another mod's file: %q %v", data, err)
	}

	again := m.succeeds("adapter", "remove", "noita")
	t.Logf("gbsp adapter remove noita, again:\n%s", again)
	assertContains(t, again, "No adapter files of Noita were installed.")
	assertLacks(t, again, ours)
}

func TestAdapterFoldersFoundThroughSteam(t *testing.T) {
	if runtime.GOOS != "linux" {
		t.Skip("only on Linux does the hub look for Steam in the home folder, which a test can point at its own")
	}
	m := newMachine(t)
	install, profile := m.steamLibrary(demo.Game.Launchers.Steam, "Harbour Courier")
	play(t, install, profile, true)

	assertContains(t, m.succeeds("-demo", "adapter"), filepath.Join(install, demoSettingsFile)+": missing", "Custom settings turned on: met")
	m.succeeds("-demo", "adapter", "install", "demo")
	if data, err := os.ReadFile(filepath.Join(install, demoSettingsFile)); string(data) != demoSettingsContent {
		t.Errorf("%q %v", data, err)
	}
}

// bigWalkFromTheConfig is Big Walk in a made-up install folder that the config gives, so no
// launcher's records say how it is launched.
func bigWalkFromTheConfig(t *testing.T) *machine {
	t.Helper()
	if runtime.GOOS != "linux" {
		t.Skip("Big Walk needs a launch option only on Linux")
	}
	m := newMachine(t)
	install := filepath.Join(m.home, "Big Walk")
	mkdir(t, filepath.Join(install, "BepInEx", "plugins"))
	m.writeConfig(map[string]any{"games": map[string]any{"big-walk": map[string]string{"install": install}}})
	return m
}

func TestAdapterReportSaysWhatItCouldNotCheck(t *testing.T) {
	out := bigWalkFromTheConfig(t).succeeds("adapter")
	t.Logf("gbsp adapter:\n%s", out)
	assertContains(t, out, "Launch option set: not checked. "+launchOptionHelp)
}

func TestAdapterReportSaysWhenEachGameWasLastCheckedAndByWhom(t *testing.T) {
	m := newMachine(t)
	bigWalk, install, profile := filepath.Join(m.home, "Big Walk"), filepath.Join(m.home, "install"), filepath.Join(m.home, "profile")
	mkdir(t, filepath.Join(bigWalk, "BepInEx", "plugins"))
	play(t, install, profile, false)
	m.writeConfig(map[string]any{"games": map[string]any{
		"big-walk": map[string]string{"install": bigWalk},
		"demo":     map[string]string{"install": install, "profile": profile},
	}})
	out := m.succeeds("-demo", "adapter")
	t.Logf("gbsp -demo adapter:\n%s", out)
	assertContains(t, out,
		"Big Walk, id big-walk:\n  "+bigwalk.Game.Support()+"\n",
		"Harbour Courier (demo), id demo:\n  Owner: "+demo.Game.Owner+".\n")
	assertLacks(t, out, "Not checked")
}

func TestAdapterReportSaysWhatEachTierShowsAsTheHomePageDoes(t *testing.T) {
	m, _, _ := playedDemo(t, false)
	out := m.succeeds("-demo", "adapter")
	t.Logf("gbsp -demo adapter:\n%s", out)
	tiers := func(g core.Game) string { return "\n  " + strings.Join(g.TierLines(false), "\n  ") + "\n" }
	none := withNoAdapter(t)
	assertContains(t, out,
		none.Name+", id "+none.ID+": no adapter.\n  "+none.Support()+tiers(none),
		"Harbour Courier (demo), id demo:\n  Owner: "+demo.Game.Owner+"."+tiers(demo.Game)+"  Adapter files:")
	// Big Walk is not found here, and a game not found gets one line, as on the home page.
	assertLacks(t, out, bigwalk.Game.Tiers.Live)
}

func TestAdapterInstallListsWhatItCouldNotCheck(t *testing.T) {
	m := bigWalkFromTheConfig(t)
	if _, err := bigwalk.Game.Adapter.Files[0].Content(); errors.Is(err, core.ErrNotBuilt) {
		t.Skip("this hub was built without Big Walk's adapter")
	}
	out := m.succeeds("adapter", "install", "big-walk")
	t.Logf("gbsp adapter install big-walk:\n%s", out)
	notMet, notChecked := strings.Index(out, "It will not work until this is done:\n"), strings.Index(out, "GBSP could not check whether this is done:\n  Launch option set: "+launchOptionHelp)
	if notMet < 0 || notChecked < notMet {
		t.Errorf("want the need that is not checked listed on its own after those not met:\n%s", out)
	}
	if strings.Count(out, launchOptionHelp) != 1 {
		t.Errorf("want the launch option listed once:\n%s", out)
	}
}

func TestAdapterInstallWithoutTheInstallFolderWritesNothing(t *testing.T) {
	for name, install := range map[string]string{"unset": "", "mistyped": "Harbur Courier"} {
		t.Run(name, func(t *testing.T) {
			m := newMachine(t)
			profile := filepath.Join(m.home, "profile")
			mkdir(t, profile)
			if install != "" {
				install = filepath.Join(m.home, install)
			}
			m.writeConfig(map[string]any{"games": map[string]any{"demo": map[string]string{"install": install, "profile": profile}}})
			root := filepath.Dir(m.home)
			before := snapshot(t, root)

			failure := m.failsWithOneLine("-demo", "adapter", "install", "demo")
			t.Logf("gbsp -demo adapter install demo, without the install folder:\n%s", failure)
			assertContains(t, failure, "install folder is not known")
			if after := snapshot(t, root); !maps.Equal(before, after) {
				t.Error("a failed install changed the disk")
			}
			report := m.succeeds("-demo", "adapter")
			t.Logf("gbsp -demo adapter, without the install folder:\n%s", report)
			assertContains(t, report, demoSettingsFile+" in the install folder: folder not known")
		})
	}
}

func TestAdapterCommandRefusesWhatItCannotDo(t *testing.T) {
	none := withNoAdapter(t)
	for _, tc := range []struct {
		args   []string
		reason string
	}{
		{[]string{"-demo", "adapter", "install", "nope"}, "GBSP knows no game with that id"},
		{[]string{"adapter", "install", "demo"}, "the demo needs -demo"},
		{[]string{"adapter", "remove", "demo"}, "the demo needs -demo"},
		{[]string{"adapter", "install", none.ID}, none.Name + " has no adapter"},
		{[]string{"adapter", "remove", none.ID}, none.Name + " has no adapter"},
		{[]string{"-demo", "adapter", "fix", "demo"}, adapterUsage},
		{[]string{"-demo", "adapter", "install"}, adapterUsage},
		{[]string{"-demo", "adapter", "install", "demo", "now"}, adapterUsage},
		{[]string{"-demo", "serve"}, `unknown command "serve"`},
	} {
		t.Run(strings.Join(tc.args, " "), func(t *testing.T) {
			m, install, _ := playedDemo(t, false)
			failure := m.failsWithOneLine(tc.args...)
			t.Log(failure)
			assertContains(t, failure, tc.reason)
			if _, err := os.Stat(filepath.Join(install, demoSettingsFile)); err == nil {
				t.Error("the adapter file was placed")
			}
		})
	}
}

// keptToSaves sets games.demo.tier to "saves" beside the folders playedDemo gave.
func keptToSaves(m *machine, install, profile string) {
	m.writeConfig(map[string]any{"games": map[string]any{"demo": map[string]string{"install": install, "profile": profile, "tier": "saves"}}})
}

func TestAdapterInstallRefusesAGameKeptToTheSavesTier(t *testing.T) {
	m, install, profile := playedDemo(t, false)
	keptToSaves(m, install, profile)
	root := filepath.Dir(m.home)
	before := snapshot(t, root)

	failure := m.failsWithOneLine("-demo", "adapter", "install", "demo")
	t.Logf("gbsp -demo adapter install demo, kept to the saves tier:\n%s", failure)
	assertContains(t, failure, "games.demo.tier", filepath.Join(m.config, "gbsp", "config.json"))
	if after := snapshot(t, root); !maps.Equal(before, after) {
		t.Error("a refused install changed the disk")
	}
}

func TestAdapterRemoveStillWorksForAGameKeptToTheSavesTier(t *testing.T) {
	m, install, profile := playedDemo(t, false)
	m.succeeds("-demo", "adapter", "install", "demo")
	keptToSaves(m, install, profile)
	file := filepath.Join(install, demoSettingsFile)
	assertContains(t, m.succeeds("-demo", "adapter", "remove", "demo"), file)
	if _, err := os.Stat(file); err == nil {
		t.Fatal("the adapter file is still there")
	}
}

func TestAdapterReportOfAGameKeptToTheSavesTier(t *testing.T) {
	m, install, profile := playedDemo(t, false)
	m.succeeds("-demo", "adapter", "install", "demo")
	keptToSaves(m, install, profile)
	out := m.succeeds("-demo", "adapter")
	t.Logf("gbsp -demo adapter, kept to the saves tier:\n%s", out)
	assertContains(t, out, "Harbour Courier (demo), id demo:\n  Owner: "+demo.Game.Owner+".\n  "+strings.Join(demo.Game.TierLines(true), "\n  ")+"\n",
		"  Its adapter is still installed in the game. To remove it, run: gbsp -demo adapter remove demo\n")
	assertLacks(t, out, demoSettingsFile, "Custom settings", "adapter install demo", demo.Game.Tiers.Live)

	m.succeeds("-demo", "adapter", "remove", "demo")
	removed := m.succeeds("-demo", "adapter")
	t.Logf("gbsp -demo adapter, kept to the saves tier, after remove:\n%s", removed)
	assertLacks(t, removed, "still installed", "adapter remove demo")
}
