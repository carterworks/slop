package bigwalk_test

import (
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"gbsp/core"
	"gbsp/core/coretest"
	bigwalk "gbsp/games/big-walk"
)

type game struct {
	t   *testing.T
	url string
	dir string
}

func start(t *testing.T) game {
	t.Helper()
	install := t.TempDir()
	handler, err := bigwalk.Game.Handler(func() core.Folders { return core.Folders{Install: install} }, bigwalk.Game.Client)
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)
	return game{t, srv.URL + "/", filepath.Join(install, "BepInEx", "config", "minimap")}
}

func (g game) write(name, content string) {
	g.t.Helper()
	path := filepath.Join(g.dir, name)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		g.t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		g.t.Fatal(err)
	}
}

func (g game) get(path string) (*http.Response, string) {
	g.t.Helper()
	res, err := coretest.GetTwice(g.url + path)
	if err != nil {
		g.t.Fatal(err)
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	return res, string(body)
}

func TestClientIsServed(t *testing.T) {
	g := start(t)
	if _, body := g.get(""); !strings.Contains(body, "<!doctype html>") {
		t.Fatalf("client not served:\n%.200s", body)
	}
}

func TestDefaultsBeforeTheAdapterWrites(t *testing.T) {
	g := start(t)
	for path, want := range map[string]string{
		"state":    `{"players":[],"map":null,"rendering":false}`,
		"puzzles":  `[]`,
		"stations": `[]`,
	} {
		res, body := g.get(path)
		if res.StatusCode != 200 || body != want || res.Header.Get("Content-Type") != "application/json" {
			t.Errorf("%s: %d %s %q", path, res.StatusCode, res.Header.Get("Content-Type"), body)
		}
		if res.Header.Get("Last-Modified") != "" {
			t.Errorf("%s: Last-Modified on a default", path)
		}
	}
}

func TestListsAreTheWrittenFiles(t *testing.T) {
	g := start(t)
	g.write("puzzles.json", `[{"name":"p"}]`)
	g.write("stations.json", `[{"name":"s"}]`)
	if _, body := g.get("puzzles"); body != `[{"name":"p"}]` {
		t.Fatalf("puzzles %q", body)
	}
	if _, body := g.get("stations"); body != `[{"name":"s"}]` {
		t.Fatalf("stations %q", body)
	}
}

func TestTilesAreTheAdapterTiles(t *testing.T) {
	g := start(t)
	g.write("tiles/0/0/0.png", "png")
	if res, body := g.get("tiles/1/0/0/0"); res.StatusCode != 200 || body != "png" {
		t.Fatalf("got %d %q", res.StatusCode, body)
	}
}
