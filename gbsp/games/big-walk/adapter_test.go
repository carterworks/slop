package bigwalk_test

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"

	"gbsp/core"
	bigwalk "gbsp/games/big-walk"
)

func TestTheAdapterDeclarationIsValid(t *testing.T) {
	if err := bigwalk.Game.ValidateAdapter(); err != nil {
		t.Fatal(err)
	}
}

func TestTheAdapterIsTheBuiltDLL(t *testing.T) {
	dll := []byte("made-up DLL")
	got, err := bigwalk.AdapterDLL(fstest.MapFS{"adapter/dist/gbsp-big-walk.dll": {Data: dll}})
	if err != nil || !bytes.Equal(got, dll) {
		t.Fatalf("got %q, %v", got, err)
	}
}

func TestTheAdapterCannotBeSuppliedUnbuilt(t *testing.T) {
	_, err := bigwalk.AdapterDLL(fstest.MapFS{"adapter/dist/.gitignore": {Data: []byte("*\n")}})
	if !errors.Is(err, core.ErrNotBuilt) {
		t.Fatalf("got %v, want one wrapping core.ErrNotBuilt", err)
	}
}

func TestInstallingPlacesTheAdapterInBepInExPlugins(t *testing.T) {
	want, err := bigwalk.Game.Adapter.Files[0].Content()
	if errors.Is(err, core.ErrNotBuilt) {
		t.Skip("this hub was built without the adapter; build it with nix develop .#big-walk -c dotnet build games/big-walk/adapter -c Release")
	}
	if err != nil {
		t.Fatal(err)
	}
	install := t.TempDir()
	if err := os.MkdirAll(filepath.Join(install, "BepInEx", "plugins"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := bigwalk.Game.InstallAdapter(core.Folders{Install: install}); err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile(filepath.Join(install, "BepInEx", "plugins", "gbsp-big-walk.dll"))
	if err != nil || !bytes.Equal(got, want) {
		t.Fatalf("placed %d bytes, %v; want the %d bytes of the built adapter", len(got), err, len(want))
	}
}

func need(t *testing.T, name string) core.Need {
	t.Helper()
	for _, n := range bigwalk.Game.Adapter.Needs {
		if n.Name == name {
			if !strings.HasSuffix(n.Help, ".") || strings.Count(n.Help, ". ") > 0 {
				t.Errorf("%q: help %q is not one sentence", name, n.Help)
			}
			return n
		}
	}
	t.Fatalf("no need named %q", name)
	return core.Need{}
}

func met(t *testing.T, name string, folders core.Folders) bool {
	t.Helper()
	return need(t, name).Check(folders) == core.Met
}

func touch(t *testing.T, root, path string) {
	t.Helper()
	file := filepath.Join(root, filepath.FromSlash(path))
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte("made up"), 0o644); err != nil {
		t.Fatal(err)
	}
}

const bepInEx = "BepInEx 6 (IL2CPP) installed"

func TestBepInExIsNeeded(t *testing.T) {
	install := t.TempDir()
	if met(t, bepInEx, core.Folders{Install: install}) {
		t.Error("met in an empty game folder")
	}
	if met(t, bepInEx, core.Folders{}) {
		t.Error("met with no game folder")
	}
	touch(t, install, "BepInEx/core/BepInEx.Unity.IL2CPP.dll")
	if !met(t, bepInEx, core.Folders{Install: install}) {
		t.Error("not met with BepInEx in the game folder")
	}
}

const oldCopy = "Older copy of the adapter removed"

func TestAnOlderCopyOfTheAdapterMustGo(t *testing.T) {
	install := t.TempDir()
	if !met(t, oldCopy, core.Folders{Install: install}) {
		t.Error("not met in an empty game folder")
	}
	if met(t, oldCopy, core.Folders{}) {
		t.Error("met with no game folder")
	}
	touch(t, install, "BepInEx/plugins/BigWalkMinimap.dll")
	if met(t, oldCopy, core.Folders{Install: install}) {
		t.Error("met with BigWalkMinimap.dll in BepInEx/plugins")
	}
}

const launchOption = "Launch option set"

// steamWithLaunchOptions is a made-up Steam folder whose one user set Big Walk's launch options.
func steamWithLaunchOptions(t *testing.T, options string) []string {
	t.Helper()
	root := t.TempDir()
	file := filepath.Join(root, "userdata", "100", "config", "localconfig.vdf")
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		t.Fatal(err)
	}
	vdf := `"UserLocalConfigStore" { "Software" { "Valve" { "Steam" { "apps" { "1478500" { "LaunchOptions" "` + options + `" } } } } } }`
	if err := os.WriteFile(file, []byte(vdf), 0o644); err != nil {
		t.Fatal(err)
	}
	return []string{root}
}

func TestTheLaunchOptionNeedIsDeclared(t *testing.T) {
	if help := need(t, launchOption).Help; !strings.Contains(help, `WINEDLLOVERRIDES="winhttp=n,b" %command%`) {
		t.Errorf("help %q does not give the launch option", help)
	}
}

func TestTheLaunchOptionIsReadFromSteamOnLinux(t *testing.T) {
	without := steamWithLaunchOptions(t, `MANGOHUD=1 %command%`)
	with := steamWithLaunchOptions(t, `WINEDLLOVERRIDES=\"winhttp=n,b\" %command%`)
	fromSteam := core.Folders{Install: t.TempDir(), Profile: t.TempDir(), Launcher: core.SteamLauncher}
	if got := bigwalk.LaunchOptionState("linux", fromSteam, without); got != core.NotMet {
		t.Errorf("without the DLL override: got %v, want NotMet", got)
	}
	// The Proton prefix is missing until the game's first launch.
	fromSteam.Profile = ""
	if got := bigwalk.LaunchOptionState("linux", fromSteam, without); got != core.NotMet {
		t.Errorf("without the DLL override or a Proton prefix: got %v, want NotMet", got)
	}
	if got := bigwalk.LaunchOptionState("linux", fromSteam, with); got != core.Met {
		t.Errorf("with the DLL override: got %v, want Met", got)
	}
	if got := bigwalk.LaunchOptionState("linux", fromSteam, steamWithLaunchOptions(t, `WINEDLLOVERRIDES=\"winhttp=n\" %command%`)); got != core.Met {
		t.Errorf("with winhttp.dll native only: got %v, want Met", got)
	}
	// Without %command%, Steam passes the options to the game as arguments.
	if got := bigwalk.LaunchOptionState("linux", fromSteam, steamWithLaunchOptions(t, `WINEDLLOVERRIDES=\"winhttp=n,b\"`)); got != core.NotMet {
		t.Errorf("with the DLL override as the game's arguments: got %v, want NotMet", got)
	}
}

func TestTheLaunchOptionIsNotCheckedOnLinuxOutsideSteam(t *testing.T) {
	with := steamWithLaunchOptions(t, `WINEDLLOVERRIDES=\"winhttp=n,b\" %command%`)
	if got := bigwalk.LaunchOptionState("linux", core.Folders{Install: t.TempDir()}, with); got != core.NotChecked {
		t.Errorf("got %v, want NotChecked whatever Steam holds", got)
	}
}

func TestTheLaunchOptionIsMetOffLinux(t *testing.T) {
	without := steamWithLaunchOptions(t, `MANGOHUD=1 %command%`)
	for _, launcher := range []string{core.SteamLauncher, ""} {
		if got := bigwalk.LaunchOptionState("windows", core.Folders{Install: t.TempDir(), Launcher: launcher}, without); got != core.Met {
			t.Errorf("launcher %q: got %v, want Met", launcher, got)
		}
	}
}
