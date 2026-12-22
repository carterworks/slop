package bigwalk_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"image/png"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"gbsp/core"
	bigwalk "gbsp/games/big-walk"
	"gbsp/games/big-walk/island/islandtest"
	"gbsp/games/big-walk/save"
)

const password = "made-up-password"

type savesGame struct {
	game
	saves   string
	install string
}

func startSaves(t *testing.T, folders func(install, profile string) core.Folders) savesGame {
	t.Helper()
	t.Setenv("XDG_CACHE_HOME", t.TempDir())
	t.Setenv("LocalAppData", t.TempDir())
	install, profile := t.TempDir(), t.TempDir()
	if err := islandtest.NewWorld().Install(install); err != nil {
		t.Fatal(err)
	}
	saves := filepath.Join(profile, filepath.FromSlash(save.Dir))
	if err := os.MkdirAll(saves, 0o755); err != nil {
		t.Fatal(err)
	}
	handler, err := bigwalk.Game.Handler(func() core.Folders { return folders(install, profile) }, bigwalk.Game.Client)
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(handler)
	t.Cleanup(srv.Close)
	return savesGame{game{t, srv.URL + "/", ""}, saves, install}
}

func both(install, profile string) core.Folders {
	return core.Folders{Install: install, Profile: profile}
}

func (g savesGame) writeSave(name string, at time.Time, keys ...string) {
	g.t.Helper()
	entries := []string{`{"key":"76500000000000009","value":1}`}
	for _, k := range keys {
		entries = append(entries, fmt.Sprintf(`{"key":%q,"value":2}`, k))
	}
	body := fmt.Sprintf(`{"slotName":%q,"password":%q,"entries":[%s],"stringEntries":[],"inventory":[]}`, name, password, strings.Join(entries, ","))
	path := filepath.Join(g.saves, "save_"+name+"_00000000000000aa.sav")
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		g.t.Fatal(err)
	}
	if err := os.Chtimes(path, at, at); err != nil {
		g.t.Fatal(err)
	}
}

type savedDoc struct {
	Saves []struct {
		Name string
		Time time.Time
	}
	Save *struct {
		Name string
		Time time.Time
	}
	Puzzles []struct {
		Name    string
		X, Z    float64
		Variant bool
		Solved  bool
	}
	Stations []struct {
		Name     string
		Color    string
		Unlocked bool
	}
	Map struct {
		Version string
		MinX    float64
		Size    float64
		MaxZoom int
	}
	Unplaced int
}

// saved asks until the map is drawn, as a client does on 202.
func (g savesGame) saved(query string) (int, savedDoc, string) {
	g.t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for {
		res, body := g.get("saved" + query)
		if res.StatusCode == 202 && time.Now().Before(deadline) {
			if !strings.Contains(body, `"building":true`) {
				g.t.Fatalf("202 without building: %s", body)
			}
			time.Sleep(20 * time.Millisecond)
			continue
		}
		var doc savedDoc
		if res.StatusCode == 200 {
			if err := json.Unmarshal([]byte(body), &doc); err != nil {
				g.t.Fatal(err)
			}
		}
		return res.StatusCode, doc, body
	}
}

func TestTheSaveIsJoinedWithTheIsland(t *testing.T) {
	g := startSaves(t, both)
	now := time.Now().Truncate(time.Second)
	g.writeSave("Older", now.Add(-time.Hour), islandtest.Beta)
	g.writeSave("Newer", now.Add(-time.Minute), islandtest.Alpha, islandtest.Hidden, islandtest.StationKey, "somethingElse")

	status, doc, body := g.saved("")
	if status != 200 {
		t.Fatalf("status %d: %s", status, body)
	}
	if doc.Save == nil || doc.Save.Name != "Newer" || !doc.Save.Time.Equal(now.Add(-time.Minute)) || len(doc.Saves) != 2 || doc.Saves[1].Name != "Older" {
		t.Fatalf("saves %+v, save %+v", doc.Saves, doc.Save)
	}
	solved := map[string]bool{}
	for _, p := range doc.Puzzles {
		solved[p.Name] = p.Solved
	}
	if len(doc.Puzzles) != 3 || !solved[islandtest.Alpha] || solved[islandtest.Beta] || solved[islandtest.Gamma] || doc.Unplaced != 1 {
		t.Fatalf("puzzles %+v, unplaced %d", doc.Puzzles, doc.Unplaced)
	}
	if len(doc.Stations) != 1 || !doc.Stations[0].Unlocked || doc.Stations[0].Name != islandtest.StationLabel {
		t.Fatalf("stations %+v", doc.Stations)
	}
	if !strings.Contains(body, `"coordinates":null`) {
		t.Fatalf("an install without the game's code gave coordinates: %s", body)
	}
	if strings.Contains(body, password) || strings.Contains(body, "765000") || strings.Contains(body, "00000000000000aa") {
		t.Fatal("the reply holds the password, a platform id or a save's file name")
	}

	_, doc, _ = g.saved("?save=Older")
	for _, p := range doc.Puzzles {
		if p.Solved != (p.Name == islandtest.Beta) {
			t.Errorf("save Older: %s solved = %v", p.Name, p.Solved)
		}
	}
	if status, _, body := g.saved("?save=Missing"); status != 404 || !strings.Contains(body, "no save") {
		t.Errorf("a missing save: %d %s", status, body)
	}
}

func TestWithNoSavesTheIslandIsStillServed(t *testing.T) {
	g := startSaves(t, func(install, _ string) core.Folders { return core.Folders{Install: install} })
	status, doc, body := g.saved("")
	if status != 200 || doc.Save != nil || len(doc.Saves) != 0 || len(doc.Puzzles) != 3 || !strings.Contains(body, `"saves":[]`) {
		t.Fatalf("%d %s", status, body)
	}
}

func TestTheMapIsServedAsTiles(t *testing.T) {
	g := startSaves(t, both)
	_, doc, _ := g.saved("")
	if doc.Map.Version == "" || doc.Map.Size != 128 || doc.Map.MinX != -64 {
		t.Fatalf("map %+v", doc.Map)
	}
	res, body := g.get("island-tile?v=" + doc.Map.Version + "&z=0&x=0&y=0")
	var tile struct{ PNG []byte }
	if res.StatusCode != 200 || json.Unmarshal([]byte(body), &tile) != nil {
		t.Fatalf("%d %.100s", res.StatusCode, body)
	}
	if img, err := png.Decode(bytes.NewReader(tile.PNG)); err != nil || img.Bounds().Dx() != 256 {
		t.Fatalf("tile: %v", err)
	}
	for _, q := range []string{
		"v=" + doc.Map.Version + "&z=0&x=1&y=0",
		"v=" + doc.Map.Version + "&z=1&x=0&y=0",
		"v=0123456789abcdef&z=0&x=0&y=0",
		"v=../../etc&z=0&x=0&y=0",
		"v=" + doc.Map.Version + "&z=-1&x=0&y=0",
		"v=" + doc.Map.Version,
	} {
		if res, _ := g.get("island-tile?" + q); res.StatusCode != 404 {
			t.Errorf("%s: %d", q, res.StatusCode)
		}
	}
}

func TestAMissingGameSaysSo(t *testing.T) {
	g := startSaves(t, func(_, profile string) core.Folders { return core.Folders{Profile: profile} })
	if res, body := g.get("saved"); res.StatusCode != 503 || !strings.Contains(body, "install folder was not found") {
		t.Fatalf("%d %s", res.StatusCode, body)
	}
	g = startSaves(t, func(_, profile string) core.Folders { return core.Folders{Install: t.TempDir(), Profile: profile} })
	if res, body := g.get("saved"); res.StatusCode != 503 || !strings.Contains(body, "game data was not found") || strings.Contains(body, "/") {
		t.Fatalf("%d %s", res.StatusCode, body)
	}
}

func TestDataOfAnUnknownLayoutSaysSo(t *testing.T) {
	w := islandtest.NewWorld()
	w.GourdMaps = 2
	dir := t.TempDir()
	if err := w.Install(dir); err != nil {
		t.Fatal(err)
	}
	g := startSaves(t, func(_, profile string) core.Folders { return core.Folders{Install: dir, Profile: profile} })
	status, _, body := g.saved("")
	if status != 503 || !strings.Contains(body, "the game may have been updated") {
		t.Fatalf("%d %s", status, body)
	}
}

func TestTheIslandIsReadFromTheCacheAfterARestart(t *testing.T) {
	g := startSaves(t, both)
	g.saved("")
	cache := map[string]string{}
	for _, name := range []string{"XDG_CACHE_HOME", "LocalAppData"} {
		cache[name] = os.Getenv(name)
	}
	install := g.install
	again := startSaves(t, func(_, profile string) core.Folders { return core.Folders{Install: install, Profile: profile} })
	for name, dir := range cache {
		t.Setenv(name, dir)
	}
	if res, body := again.get("saved"); res.StatusCode != 200 {
		t.Fatalf("after a restart: %d %.100s", res.StatusCode, body)
	}
}
