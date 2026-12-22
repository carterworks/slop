package control

import (
	"encoding/json"
	"io"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"gbsp/core"
	"gbsp/core/coretest"
)

type savesReply struct {
	Saves []struct {
		Slot     int       `json:"slot"`
		Kind     string    `json:"kind"`
		Mission  int       `json:"mission"`
		SavedAt  time.Time `json:"savedAt"`
		Progress any       `json:"progress"`
	} `json:"saves"`
	Error string `json:"error"`
}

type fixture struct {
	t       *testing.T
	profile string
	server  *httptest.Server
}

func newFixture(t *testing.T, profile string) *fixture {
	return newFixtureFrom(t, core.Folders{Profile: profile})
}

func newFixtureFrom(t *testing.T, folders core.Folders) *fixture {
	profile := folders.Profile
	h, err := Game.Handler(func() core.Folders { return folders }, Game.Client)
	if err != nil {
		t.Fatal(err)
	}
	f := &fixture{t: t, profile: profile, server: httptest.NewServer(h)}
	t.Cleanup(f.server.Close)
	return f
}

func (f *fixture) write(name string, body []byte, at time.Time) {
	dir := filepath.Join(f.profile, filepath.FromSlash(savesPath))
	if err := os.MkdirAll(dir, 0o755); err != nil {
		f.t.Fatal(err)
	}
	path := filepath.Join(dir, name)
	if err := os.WriteFile(path, body, 0o644); err != nil {
		f.t.Fatal(err)
	}
	if err := os.Chtimes(path, at, at); err != nil {
		f.t.Fatal(err)
	}
}

func (f *fixture) saves() (int, savesReply) {
	f.t.Helper()
	resp, err := coretest.GetTwice(f.server.URL + "/saves")
	if err != nil {
		f.t.Fatal(err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	var got savesReply
	if err := json.Unmarshal(body, &got); err != nil {
		f.t.Fatalf("%d %s", resp.StatusCode, body)
	}
	return resp.StatusCode, got
}

var (
	monday  = time.Date(2030, 3, 4, 20, 15, 0, 0, time.UTC)
	tuesday = monday.Add(24 * time.Hour)
)

func TestSavesListsContinueThenMissionSelectInOrder(t *testing.T) {
	f := newFixture(t, t.TempDir())
	f.write("savegame-slot-02_persistent", madeUpPersistent(30), monday)
	f.write("savegame-slot-02_meta", []byte{1}, monday)
	f.write("savegame-slot-00_persistent", madeUpPersistent(90), monday)
	f.write("savegame-slot-00_madeuparea", []byte("an area file"), tuesday)
	f.write("savegame-slot-01_persistent", madeUpPersistent(10), monday)
	f.write("preferences_data", []byte("settings"), tuesday)
	f.write("savegame-slot-xx_persistent", []byte("not a slot"), tuesday)

	status, got := f.saves()
	if status != 200 || len(got.Saves) != 3 {
		t.Fatalf("%d %+v", status, got)
	}
	cont, first, second := got.Saves[0], got.Saves[1], got.Saves[2]
	if cont.Slot != 0 || cont.Kind != "continue" || cont.Mission != 0 || !cont.SavedAt.Equal(tuesday) || cont.Progress != nil {
		t.Errorf("continue: %+v", cont)
	}
	if first.Slot != 1 || first.Kind != "mission" || first.Mission != 1 || !first.SavedAt.Equal(monday) {
		t.Errorf("first: %+v", first)
	}
	if second.Slot != 2 || second.Mission != 2 {
		t.Errorf("second: %+v", second)
	}
}

func TestSavesAreEmptyBeforeTheFirstSave(t *testing.T) {
	f := newFixture(t, t.TempDir())
	if status, got := f.saves(); status != 503 || got.Error == "" {
		t.Fatalf("no saves folder: %d %+v", status, got)
	}
	if err := os.MkdirAll(filepath.Join(f.profile, filepath.FromSlash(savesPath)), 0o755); err != nil {
		t.Fatal(err)
	}
	if status, got := f.saves(); status != 200 || got.Saves == nil || len(got.Saves) != 0 {
		t.Fatalf("an empty saves folder: %d %+v", status, got)
	}
}

func TestSavesSayTheSteamCopyKeepsItsSavesElsewhere(t *testing.T) {
	f := newFixtureFrom(t, core.Folders{Install: t.TempDir(), Profile: t.TempDir(), Launcher: core.SteamLauncher})
	if status, got := f.saves(); status != 503 || !strings.Contains(got.Error, "Steam") {
		t.Fatalf("%d %+v", status, got)
	}
}

func TestSavesWaitForTheProfileFolder(t *testing.T) {
	f := newFixture(t, "")
	if status, got := f.saves(); status != 503 || got.Error == "" {
		t.Fatalf("%d %+v", status, got)
	}
}

// GBSP_CONTROL_PROFILE is the profile folder a real copy of the game saves under, such as
// <prefix>/pfx/drive_c/users/steamuser for the GOG copy under Heroic.
func TestRealSaves(t *testing.T) {
	profile := os.Getenv("GBSP_CONTROL_PROFILE")
	if profile == "" {
		t.Skip("set GBSP_CONTROL_PROFILE to a real profile folder")
	}
	status, got := newFixture(t, profile).saves()
	if status != 200 || len(got.Saves) == 0 || got.Saves[0].Kind != "continue" {
		t.Fatalf("%d %+v", status, got)
	}
	for _, s := range got.Saves {
		t.Logf("slot %d %s saved %s", s.Slot, s.Kind, s.SavedAt.Format(time.DateTime))
	}
}
