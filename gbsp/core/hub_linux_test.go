package core_test

import (
	"net/http/httptest"
	"os"
	"path/filepath"
	"syscall"
	"testing"
	"time"

	"gbsp/core"
)

func TestHungSteamReadDoesNotBlockRequests(t *testing.T) {
	root := t.TempDir()
	vdf := filepath.Join(root, "steamapps", "libraryfolders.vdf")
	if err := os.MkdirAll(filepath.Dir(vdf), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := syscall.Mkfifo(vdf, 0o644); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if f, err := os.OpenFile(vdf, os.O_RDWR, 0); err == nil {
			f.Close()
		}
	})

	served := make(chan string)
	go func() {
		srv := httptest.NewServer(handler(t, core.Hub{Games: []core.Game{testGame()}, Finders: steam(root)}))
		defer srv.Close()
		body := fetchString(t, srv.URL+"/test-game/folders")
		served <- body
	}()
	select {
	case body := <-served:
		if body != "|" {
			t.Fatalf("got %q", body)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("a request waited for a Steam read that never returns")
	}
}

func TestGameWithoutProfileStopsReadingSteam(t *testing.T) {
	core.SetLocateRetry(t, 0)
	root, library := steamTree(t)
	if err := os.RemoveAll(filepath.Join(library, "steamapps", "compatdata", "4242", "pfx")); err != nil {
		t.Fatal(err)
	}
	url, done := serveHub(t, core.Hub{Games: []core.Game{testGame()}, Finders: steam(root)})
	hangSteam(t, root)
	want := filepath.Join(library, "steamapps", "common", "Test Game") + "|"
	for range 3 {
		if body := foldersAfterLookup(t, url, done); body != want {
			t.Fatalf("got %q, want %q", body, want)
		}
	}
}

func TestProfileMadeOnFirstLaunchIsFoundWithoutReadingSteam(t *testing.T) {
	core.SetLocateRetry(t, 0)
	root, library := steamTree(t)
	if err := os.RemoveAll(filepath.Join(library, "steamapps", "compatdata")); err != nil {
		t.Fatal(err)
	}
	url, done := serveHub(t, core.Hub{Games: []core.Game{testGame()}, Finders: steam(root)})
	hangSteam(t, root)
	install := filepath.Join(library, "steamapps", "common", "Test Game")
	if body := foldersAfterLookup(t, url, done); body != install+"|" {
		t.Fatalf("before first launch: got %q", body)
	}
	if err := os.MkdirAll(steamProfile(library), 0o755); err != nil {
		t.Fatal(err)
	}
	if body, want := foldersAfterLookup(t, url, done), install+"|"+steamProfile(library); body != want {
		t.Fatalf("after first launch: got %q, want %q", body, want)
	}
}

// hangSteam turns Steam's library list into a FIFO nobody writes to, so a lookup that reads it
// again never ends and the test's wait for it fails.
func hangSteam(t *testing.T, root string) {
	t.Helper()
	vdf := filepath.Join(root, "steamapps", "libraryfolders.vdf")
	if err := os.Remove(vdf); err != nil {
		t.Fatal(err)
	}
	if err := syscall.Mkfifo(vdf, 0o644); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if f, err := os.OpenFile(vdf, os.O_RDWR, 0); err == nil {
			f.Close()
		}
	})
}

// heroicAtHome gives the test a new home folder with Heroic's records of the GOG game at heroic,
// a path under it.
func heroicAtHome(t *testing.T, heroic string) (home, install string) {
	t.Helper()
	home = t.TempDir()
	t.Setenv("HOME", home)
	t.Setenv("XDG_CONFIG_HOME", "")
	root, install, _ := heroicTree(t, "linux", "")
	if err := os.MkdirAll(filepath.Dir(filepath.Join(home, heroic)), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(root, filepath.Join(home, heroic)); err != nil {
		t.Fatal(err)
	}
	return home, install
}

func TestHeroicIsLookedForInItsFolderAndItsFlatpaksFolder(t *testing.T) {
	for _, heroic := range []string{".config/heroic", ".var/app/com.heroicgameslauncher.hgl/config/heroic"} {
		_, install := heroicAtHome(t, heroic)
		if got, want := gogGame().FindFolders(core.Folders{}, core.Finders()), (core.Folders{Install: install, Launcher: core.HeroicLauncher}); got != want {
			t.Errorf("%s: got %+v, want %+v", heroic, got, want)
		}
	}
}

func TestSteamIsAskedBeforeHeroic(t *testing.T) {
	home, _ := heroicAtHome(t, ".config/heroic")
	library := steamTreeAt(t, filepath.Join(home, ".local", "share", "Steam"))
	got := gogGame().FindFolders(core.Folders{}, core.Finders())
	if want := (core.Folders{Install: filepath.Join(library, "steamapps", "common", "Test Game"), Profile: steamProfile(library), Launcher: core.SteamLauncher}); got != want {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}
