package demo_test

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"gbsp/core"
	"gbsp/core/coretest"
	"gbsp/games/demo"
	"gbsp/games/demo/sim"
)

var start = time.Date(2031, 5, 4, 9, 0, 0, 0, time.UTC)

type fixture struct {
	t       *testing.T
	root    string
	opt     sim.Options
	folders atomic.Pointer[core.Folders]
	url     string
}

// newFixture serves the plugin with its folders, and the user cache, in one temporary root, so
// that any response naming a local path can be caught by looking for the root.
func newFixture(t *testing.T, mutate ...func(*sim.Options)) *fixture {
	t.Helper()
	f := &fixture{t: t, root: t.TempDir()}
	redirectUserCache(t, f.root)
	install, profile := filepath.Join(f.root, "install"), filepath.Join(f.root, "profile")
	f.opt = sim.Options{Install: install, Saves: filepath.Join(profile, "saves"), Seed: 7, Start: start}
	for _, m := range mutate {
		m(&f.opt)
	}
	f.folders.Store(&core.Folders{Install: install, Profile: profile})
	f.url = f.serve()
	return f
}

func (f *fixture) serve() string {
	h, err := demo.Game.Handler(func() core.Folders { return *f.folders.Load() }, demo.Game.Client)
	if err != nil {
		f.t.Fatal(err)
	}
	srv := httptest.NewServer(h)
	f.t.Cleanup(srv.Close)
	return srv.URL + "/"
}

func (f *fixture) play(d time.Duration) *sim.Game {
	f.t.Helper()
	g, err := sim.New(f.opt)
	if err != nil {
		f.t.Fatal(err)
	}
	f.step(g, d)
	return g
}

func (f *fixture) step(g *sim.Game, d time.Duration) {
	f.t.Helper()
	if err := g.Step(d); err != nil {
		f.t.Fatal(err)
	}
}

func (f *fixture) get(path string) (*http.Response, string) {
	f.t.Helper()
	return f.getFrom(f.url, path)
}

func (f *fixture) getFrom(url, path string) (*http.Response, string) {
	f.t.Helper()
	res, err := coretest.GetTwice(url + path)
	if err != nil {
		f.t.Fatal(err)
	}
	defer res.Body.Close()
	body, err := io.ReadAll(res.Body)
	if err != nil {
		f.t.Fatal(err)
	}
	if strings.Contains(string(body), f.root) {
		f.t.Errorf("GET %s names a local path: %s", path, body)
	}
	return res, string(body)
}

func (f *fixture) getJSON(path string, v any) int {
	f.t.Helper()
	res, body := f.get(path)
	if err := json.Unmarshal([]byte(body), v); err != nil {
		f.t.Fatalf("GET %s: %v in %q", path, err, body)
	}
	return res.StatusCode
}

// redirectUserCache points os.UserCacheDir under root on every platform: it reads XDG_CACHE_HOME,
// $HOME/Library/Caches or LocalAppData.
func redirectUserCache(t *testing.T, root string) {
	t.Helper()
	t.Setenv("XDG_CACHE_HOME", filepath.Join(root, "cache"))
	t.Setenv("HOME", filepath.Join(root, "home"))
	t.Setenv("LocalAppData", filepath.Join(root, "cache"))
}
