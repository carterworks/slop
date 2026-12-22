package main

import (
	"bytes"
	"io"
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"gbsp/core"
	"gbsp/core/coretest"
	"gbsp/games/demo"
)

// Every built-in game is served on a machine where it is missing, and on one where its folders
// exist but hold nothing of the game's, as just after an install. Nothing a browser asks may then
// change those folders, fail as the game plugin's fault, or name a local path.
func TestEveryBuiltInGameServesAnEmptyMachineSafely(t *testing.T) {
	for _, g := range append(slices.Clone(games), demo.Game) {
		t.Run(g.ID, func(t *testing.T) {
			root := t.TempDir()
			// A reader's cache stays in this test's folder.
			for _, name := range []string{"HOME", "XDG_CACHE_HOME", "LocalAppData"} {
				t.Setenv(name, filepath.Join(root, "cache"))
			}
			missing := servedGame(t, g, nil)
			for _, p := range gamePaths(g) {
				checkReply(t, missing, p, root, "with the game not found")
			}

			folders := core.Folders{Install: filepath.Join(root, "game", "install"), Profile: filepath.Join(root, "game", "profile")}
			makeAdapterHolders(t, g, folders)
			gameFolders := filepath.Join(root, "game")
			before := snapshot(t, gameFolders)
			found := servedGame(t, g, &folders)
			for _, p := range gamePaths(g) {
				checkReply(t, found, p, root, "with the game's folders empty")
			}
			if changed := changes(before, snapshot(t, gameFolders), root); len(changed) > 0 {
				t.Errorf("serving %s changed %s in its folders: a browser's request never changes the game (CONTRIBUTING rule 1), and only `gbsp adapter install`, run on the gaming PC, places files (rule 8)", g.ID, strings.Join(changed, ", "))
			}
		})
	}
}

// servedGame serves g alone, in folders set as in the config or, with none, nowhere to be found,
// once the hub's lookup of them has ended.
func servedGame(t *testing.T, g core.Game, folders *core.Folders) string {
	t.Helper()
	hub := core.Hub{Games: []core.Game{g}}
	if folders != nil {
		hub.Folders = map[string]core.Folders{g.ID: *folders}
	}
	h, err := hub.Handler()
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)
	for deadline := time.Now().Add(5 * time.Second); ; {
		home := get(t, srv.URL+"/")
		looked := strings.Contains(home, "Not found on this machine") == (folders == nil)
		if looked && !strings.Contains(home, "is not known yet") {
			return srv.URL
		}
		if time.Now().After(deadline) {
			t.Fatalf("the hub never finished looking for %s's folders:\n%s", g.ID, home)
		}
		time.Sleep(10 * time.Millisecond)
	}
}

// gamePaths are what a browser can ask of g: its client, each of its documents and a tile.
func gamePaths(g core.Game) []string {
	paths := []string{"/" + g.ID + "/"}
	for name := range g.StateFiles.Documents {
		paths = append(paths, "/"+g.ID+"/"+name)
	}
	var reader core.Reader
	if g.NewReader != nil {
		reader = g.NewReader()
	}
	for name := range reader.Documents {
		paths = append(paths, "/"+g.ID+"/"+name)
	}
	if g.StateFiles.Tiles != "" || reader.Tiles != nil {
		paths = append(paths, "/"+g.ID+"/tiles/1/0/0/0")
	}
	return paths
}

func checkReply(t *testing.T, base, p, root, when string) {
	t.Helper()
	res, err := coretest.GetTwice(base + p)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	body = bytes.TrimSpace(body)
	if res.StatusCode == http.StatusInternalServerError {
		t.Errorf("GET %s %s: %d %s: answer core.Unavailable with a sentence for the player when the game is not found or has written nothing yet", p, when, res.StatusCode, body)
	}
	for _, spelling := range []string{root, filepath.ToSlash(root), strings.ReplaceAll(root, `\`, `\\`)} {
		if strings.Contains(string(body), spelling) {
			t.Errorf("GET %s %s names a local path: %s: a message for the player never holds a path or raw error text; log the error and send a sentence of your own", p, when, body)
			break
		}
	}
}

func get(t *testing.T, url string) string {
	t.Helper()
	res, err := http.Get(url)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	return string(body)
}

// makeAdapterHolders makes the game's folders and, in them, the folder each adapter file's own
// folder goes in, so that an install made by mistake would succeed and be seen.
func makeAdapterHolders(t *testing.T, g core.Game, f core.Folders) {
	t.Helper()
	dirs := []string{f.Install, f.Profile}
	for _, file := range g.Adapter.Files {
		root := f.Install
		if file.InProfile {
			root = f.Profile
		}
		dirs = append(dirs, filepath.Join(root, filepath.FromSlash(path.Dir(file.Ours()))))
	}
	for _, dir := range dirs {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatal(err)
		}
	}
}

// changes are the files and folders added, removed or changed between two snapshots, from root.
func changes(before, after map[string]string, root string) []string {
	var changed []string
	all := maps.Clone(before)
	maps.Copy(all, after)
	for path := range all {
		if before[path] != after[path] {
			rel, _ := filepath.Rel(root, path)
			changed = append(changed, filepath.ToSlash(rel))
		}
	}
	slices.Sort(changed)
	return changed
}
