package core_test

import (
	"encoding/json"
	"os"
	"os/user"
	"path/filepath"
	"testing"

	"gbsp/core"
)

const gogID = 1234567890

func gogGame() core.Game {
	g := testGame()
	g.Launchers.GOG = gogID
	return g
}

func heroic(roots ...string) []core.Finder {
	return []core.Finder{core.HeroicFinder(roots)}
}

// heroicTree records a game installed through Heroic under a new Heroic folder, as Heroic writes
// it, and makes its install folder. A wineType of "" records no GamesConfig file.
func heroicTree(t *testing.T, platform, wineType string) (root, install, prefix string) {
	t.Helper()
	root, install, prefix = t.TempDir(), t.TempDir(), filepath.Join(t.TempDir(), "Harbour Courier")
	installed, _ := json.Marshal(map[string]any{"installed": []map[string]any{
		{"platform": "windows", "install_path": t.TempDir(), "appName": "99", "is_dlc": false},
		{"platform": platform, "executable": "", "install_path": install, "install_size": "1.2 GiB", "is_dlc": false, "version": "1.0 GOG", "appName": "1234567890", "installedDLCs": []string{}, "language": "en-US", "buildId": "5", "pinnedVersion": false},
	}})
	write(t, filepath.Join(root, "gog_store", "installed.json"), string(installed))
	if wineType != "" {
		config, _ := json.Marshal(map[string]any{
			"1234567890": map[string]any{"winePrefix": prefix, "wineVersion": map[string]any{"bin": "/bin/wine", "name": "Wine", "type": wineType}, "showFps": false},
			"version":    "v0",
			"explicit":   true,
		})
		write(t, filepath.Join(root, "GamesConfig", "1234567890.json"), string(config))
	}
	return root, install, prefix
}

func mkdir(t *testing.T, path string) string {
	t.Helper()
	if err := os.MkdirAll(path, 0o755); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestHeroicFindsAGameUnderProton(t *testing.T) {
	root, install, prefix := heroicTree(t, "windows", "proton")
	profile := mkdir(t, filepath.Join(prefix, "pfx", "drive_c", "users", "steamuser"))
	got := gogGame().FindFolders(core.Folders{}, heroic(filepath.Join(t.TempDir(), "missing"), root))
	if want := (core.Folders{Install: install, Profile: profile, Launcher: core.HeroicLauncher}); got != want {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}

func TestHeroicFindsAGameUnderWine(t *testing.T) {
	me, err := user.Current()
	if err != nil {
		t.Skip("no user name on this machine:", err)
	}
	root, install, prefix := heroicTree(t, "windows", "wine")
	profile := mkdir(t, filepath.Join(prefix, "drive_c", "users", me.Username))
	got := gogGame().FindFolders(core.Folders{}, heroic(root))
	if want := (core.Folders{Install: install, Profile: profile, Launcher: core.HeroicLauncher}); got != want {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}

func TestHeroicNamesAPrefixNotMadeYet(t *testing.T) {
	root, install, prefix := heroicTree(t, "windows", "proton")
	got := core.HeroicFinder([]string{root}).Find(gogGame())
	if want := (core.Folders{Install: install, Profile: filepath.Join(prefix, "pfx", "drive_c", "users", "steamuser")}); got != want {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}

// Heroic runs such a game in a CrossOver bottle, which the prefix it records does not name.
func TestHeroicGameUnderAnotherRunnerIsNotFound(t *testing.T) {
	root, _, _ := heroicTree(t, "windows", "crossover")
	if got := gogGame().FindFolders(core.Folders{}, heroic(root)); got != (core.Folders{}) {
		t.Fatalf("got %+v", got)
	}
}

func TestHeroicGivesANativeGameNoProfile(t *testing.T) {
	root, install, _ := heroicTree(t, "linux", "")
	got := gogGame().FindFolders(core.Folders{}, heroic(root))
	if want := (core.Folders{Install: install, Profile: noProfile(), Launcher: core.HeroicLauncher}); got != want {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}

func TestGameHeroicDoesNotHaveIsNotFound(t *testing.T) {
	root, _, _ := heroicTree(t, "windows", "proton")
	other := gogGame()
	other.Launchers.GOG = 555
	for name, g := range map[string]core.Game{"other id": other, "no id": testGame()} {
		if got := g.FindFolders(core.Folders{}, heroic(root)); got != (core.Folders{}) {
			t.Errorf("%s: got %+v", name, got)
		}
	}
}

func TestHeroicRecordOfAMissingFolderIsNotFound(t *testing.T) {
	root, install, _ := heroicTree(t, "linux", "")
	if err := os.Remove(install); err != nil {
		t.Fatal(err)
	}
	if got := gogGame().FindFolders(core.Folders{}, heroic(root)); got != (core.Folders{}) {
		t.Fatalf("got %+v", got)
	}
}

func TestBrokenHeroicRecordsAreNotFound(t *testing.T) {
	for name, file := range map[string]string{
		"installed list":  filepath.Join("gog_store", "installed.json"),
		"game's settings": filepath.Join("GamesConfig", "1234567890.json"),
	} {
		for kind, content := range map[string]string{"half-written": `{"installed": [{"appName": "12`, "wrong shape": `{"installed": 5, "1234567890": []}`} {
			root, _, prefix := heroicTree(t, "windows", "proton")
			mkdir(t, filepath.Join(prefix, "pfx", "drive_c", "users", "steamuser"))
			write(t, filepath.Join(root, file), content)
			if got := gogGame().FindFolders(core.Folders{}, heroic(root)); got != (core.Folders{}) {
				t.Errorf("%s %s: got %+v", kind, name, got)
			}
		}
		root, _, _ := heroicTree(t, "windows", "proton")
		path := filepath.Join(root, file)
		if err := os.Remove(path); err != nil {
			t.Fatal(err)
		}
		mkdir(t, path)
		if got := gogGame().FindFolders(core.Folders{}, heroic(root)); got != (core.Folders{}) {
			t.Errorf("unreadable %s: got %+v", name, got)
		}
	}
}

func TestInstallSetElsewhereGetsNothingFromHeroic(t *testing.T) {
	root, _, prefix := heroicTree(t, "windows", "proton")
	mkdir(t, filepath.Join(prefix, "pfx", "drive_c", "users", "steamuser"))
	elsewhere := t.TempDir()
	got := gogGame().FindFolders(core.Folders{Install: elsewhere}, heroic(root))
	if want := (core.Folders{Install: elsewhere, Profile: noProfile()}); got != want {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}
