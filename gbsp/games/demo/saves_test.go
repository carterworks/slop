package demo_test

import (
	"encoding/json"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"gbsp/core"
)

type summary struct {
	Folder      string    `json:"folder"`
	Name        string    `json:"name"`
	Playthrough string    `json:"playthrough"`
	Time        time.Time `json:"time"`
	Level       int       `json:"level"`
	PlaySeconds int       `json:"playSeconds"`
}

type playthroughs struct {
	Playthroughs []struct {
		ID    string    `json:"id"`
		Saves []summary `json:"saves"`
	} `json:"playthroughs"`
	Skipped int `json:"skipped"`
}

func TestPlaythroughsGroupSavesNewestFirst(t *testing.T) {
	f := newFixture(t)
	f.play(10 * time.Minute)
	var got playthroughs
	if status := f.getJSON("playthroughs", &got); status != 200 || len(got.Playthroughs) != 2 || got.Skipped != 0 {
		t.Fatalf("%d %+v", status, got)
	}
	current, old := got.Playthroughs[0], got.Playthroughs[1]

	var folders []string
	for _, s := range current.Saves {
		folders = append(folders, s.Folder)
		if s.Playthrough != current.ID || s.Name == "" || s.Level < 1 {
			t.Errorf("%+v", s)
		}
	}
	if want := []string{"ManualSave-2", "QuickSave", "AutoSave-3", "AutoSave-2", "AutoSave-1", "ManualSave-1"}; !slices.Equal(folders, want) {
		t.Errorf("saves %v, want %v", folders, want)
	}
	if newest := current.Saves[0]; !newest.Time.Equal(start.Add(10*time.Minute)) || newest.PlaySeconds != 600 {
		t.Errorf("newest save %+v", newest)
	}
	if len(old.Saves) != 1 || old.Saves[0].Folder != "OldRun-Final" || !old.Saves[0].Time.Equal(start.AddDate(0, 0, -30)) || old.ID == current.ID {
		t.Errorf("old playthrough %+v", old)
	}
}

type questLog struct {
	Save     summary `json:"save"`
	Language string  `json:"language"`
	Quests   struct {
		Active    []quest `json:"active"`
		Succeeded []quest `json:"succeeded"`
		Failed    []quest `json:"failed"`
	} `json:"quests"`
	Ignored []struct {
		File   string `json:"file"`
		Reason string `json:"reason"`
	} `json:"ignored"`
	Error string `json:"error"`
}

type quest struct {
	Path       string `json:"path"`
	Title      string `json:"title"`
	Type       string `json:"type"`
	Tracked    bool   `json:"tracked"`
	Objectives []struct {
		Text     string `json:"text"`
		Optional bool   `json:"optional"`
		Counter  int    `json:"counter"`
		Tracked  bool   `json:"tracked"`
	} `json:"objectives"`
}

func (f *fixture) sidecar(folder string) (s struct{ Tracked string }) {
	f.t.Helper()
	data, err := os.ReadFile(filepath.Join(f.opt.Saves, folder, "metadata.json"))
	if err == nil {
		err = json.Unmarshal(data, &s)
	}
	if err != nil {
		f.t.Fatal(err)
	}
	return s
}

func TestQuestLogOfTheNewestSave(t *testing.T) {
	f := newFixture(t)
	f.play(10 * time.Minute)
	var got questLog
	if status := f.getJSON("quests", &got); status != 200 || got.Save.Folder != "ManualSave-2" || got.Language != "en-us" {
		t.Fatalf("%d %+v", status, got)
	}
	if len(got.Quests.Active) == 0 || len(got.Quests.Succeeded) == 0 || got.Ignored == nil || len(got.Ignored) != 0 {
		t.Fatalf("%+v", got)
	}
	var tracked []quest
	for _, q := range got.Quests.Active {
		if q.Type != "side" && !strings.HasPrefix(q.Title, "Parcel ") || len(q.Objectives) == 0 {
			t.Errorf("active quest %+v", q)
		}
		if q.Tracked {
			tracked = append(tracked, q)
		}
	}
	sidecar := f.sidecar("ManualSave-2")
	if len(tracked) != 1 || !strings.HasPrefix(sidecar.Tracked, tracked[0].Path+"/") {
		t.Fatalf("tracked %+v, the save tracks %q", tracked, sidecar.Tracked)
	}
	if objs := tracked[0].Objectives; len(objs) != 1 || !objs[0].Tracked || objs[0].Text == "" {
		t.Fatalf("tracked objectives %+v", objs)
	}
}

func TestQuestLogOfANamedSave(t *testing.T) {
	f := newFixture(t)
	f.play(10 * time.Minute)
	var got questLog
	if status := f.getJSON("quests?save=OldRun-Final", &got); status != 200 || got.Save.Folder != "OldRun-Final" {
		t.Fatalf("%d %+v", status, got)
	}
	if len(got.Quests.Active) != 0 || len(got.Quests.Succeeded) != 7 || len(got.Quests.Failed) != 0 {
		t.Fatalf("%+v", got.Quests)
	}
	for _, folder := range []string{"NoSuchSave", "autosave-3", "AutoSave-3/", "../saves/AutoSave-3", "OldRun-Final/metadata.json"} {
		var missing questLog
		if status := f.getJSON("quests?save="+url.QueryEscape(folder), &missing); status != http.StatusNotFound || missing.Error == "" {
			t.Errorf("%s: %d %+v", folder, status, missing)
		}
	}
}

func TestQuestLogOfASaveCutShortByACrash(t *testing.T) {
	f := newFixture(t)
	g := f.play(590 * time.Second)
	g.CrashDuringNextSave()
	f.step(g, 20*time.Second)

	var got questLog
	if status := f.getJSON("quests", &got); status != 200 || got.Save.Folder != "AutoSave-2" || len(got.Quests.Active) == 0 {
		t.Fatalf("default: %d %+v", status, got)
	}
	var named questLog
	if status := f.getJSON("quests?save=AutoSave-3", &named); status != http.StatusServiceUnavailable || named.Error == "" {
		t.Fatalf("named: %d %+v", status, named)
	}
}

func TestFoldersFoundAfterTheFirstRequest(t *testing.T) {
	f := newFixture(t)
	found := *f.folders.Load()
	f.folders.Store(&core.Folders{})
	for _, path := range []string{"playthroughs", "quests"} {
		var got questLog
		if status := f.getJSON(path, &got); status != http.StatusServiceUnavailable || got.Error == "" {
			t.Errorf("%s before: %d %+v", path, status, got)
		}
	}
	f.folders.Store(&core.Folders{Profile: found.Profile})
	f.play(10 * time.Minute)
	var got questLog
	if status := f.getJSON("quests", &got); status != http.StatusServiceUnavailable || got.Error == "" {
		t.Errorf("quests without the install: %d %+v", status, got)
	}
	if res, _ := f.get("tiles/r1/0/0/0"); res.StatusCode != http.StatusNotFound {
		t.Errorf("tile without the install: %d", res.StatusCode)
	}

	f.folders.Store(&found)
	var after questLog
	if status := f.getJSON("quests", &after); status != 200 || len(after.Quests.Active) == 0 {
		t.Errorf("quests after: %d %+v", status, after)
	}
	var s state
	if f.getJSON("state", &s); len(s.Players) != 2 || s.Map == nil {
		t.Errorf("state after: %+v", s)
	}
	if res, _ := f.get("tiles/r1/0/0/0"); res.StatusCode != 200 {
		t.Errorf("tile after: %d", res.StatusCode)
	}
}

func TestManualSavesDoNotAccumulateInALongRun(t *testing.T) {
	f := newFixture(t)
	f.play(time.Hour)
	entries, err := os.ReadDir(f.opt.Saves)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) > 8 {
		t.Fatalf("%d save folders after an hour", len(entries))
	}
}
