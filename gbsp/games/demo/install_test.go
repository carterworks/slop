package demo_test

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"gbsp/core"
	"gbsp/games/demo"
	"gbsp/games/demo/sim"
)

func (f *fixture) installAdapter() {
	f.t.Helper()
	folders := *f.folders.Load()
	// A game is installed before it first runs, and GBSP does not create a game's folder.
	if err := os.MkdirAll(folders.Install, 0o755); err != nil {
		f.t.Fatal(err)
	}
	if err := demo.Game.InstallAdapter(folders); err != nil {
		f.t.Fatal(err)
	}
}

// autosaves counts the autosaves the game writes over d, watching each slot after every second
// because a later autosave overwrites an earlier one's slot.
func (f *fixture) autosaves(g *sim.Game, d time.Duration) int {
	f.t.Helper()
	seen := map[int]bool{}
	for range int(d / time.Second) {
		f.step(g, time.Second)
		for slot := 1; slot <= 3; slot++ {
			data, err := os.ReadFile(filepath.Join(f.opt.Saves, fmt.Sprintf("AutoSave-%d", slot), "metadata.json"))
			if err != nil {
				continue
			}
			var card struct{ PlaySeconds int }
			if err := json.Unmarshal(data, &card); err != nil {
				f.t.Fatal(err)
			}
			seen[card.PlaySeconds] = true
		}
	}
	return len(seen)
}

func TestTheInstalledAdapterMakesTheGameAutosaveEvery30Seconds(t *testing.T) {
	plain := newFixture(t, func(o *sim.Options) { o.CustomSettings = true })
	if got := plain.autosaves(plain.play(0), 10*time.Minute); got != 5 {
		t.Fatalf("without the adapter: %d autosaves in ten minutes, want 5", got)
	}

	f := newFixture(t, func(o *sim.Options) { o.CustomSettings = true })
	f.installAdapter()
	if got := f.autosaves(f.play(0), 10*time.Minute); got != 20 {
		t.Fatalf("with the adapter: %d autosaves in ten minutes, want 20", got)
	}
}

func TestTheInstalledAdapterChangesNothingWithCustomSettingsOff(t *testing.T) {
	f := newFixture(t)
	f.installAdapter()
	if got := f.autosaves(f.play(0), 10*time.Minute); got != 5 {
		t.Fatalf("%d autosaves in ten minutes, want 5", got)
	}
}

func TestTheAdapterDeclarationIsValid(t *testing.T) {
	if err := demo.Game.ValidateAdapter(); err != nil {
		t.Fatal(err)
	}
}

func (f *fixture) adapterStatus(folders core.Folders) (core.FileState, bool) {
	f.t.Helper()
	s, err := demo.Game.AdapterStatus(folders)
	if err != nil {
		f.t.Fatal(err)
	}
	if len(s.Files) != 1 || len(s.Needs) != 1 {
		f.t.Fatalf("%+v", s)
	}
	if s.Needs[0].State != core.Met && s.Needs[0].Help == "" {
		f.t.Fatalf("an unmet need with no help: %+v", s.Needs[0])
	}
	return s.Files[0].State, s.Needs[0].State == core.Met
}

func TestAdapterStatusFollowsTheGamesFiles(t *testing.T) {
	f := newFixture(t)
	if file, met := f.adapterStatus(core.Folders{}); file != core.FolderUnknown || met {
		t.Fatalf("no folders known: file %v, need met %v", file, met)
	}
	folders := *f.folders.Load()
	if file, met := f.adapterStatus(folders); file != core.Missing || met {
		t.Fatalf("before the game ran: file %v, need met %v", file, met)
	}

	f.play(0)
	if file, met := f.adapterStatus(folders); file != core.Missing || met {
		t.Fatalf("custom settings off: file %v, need met %v", file, met)
	}
	f.installAdapter()
	if file, _ := f.adapterStatus(folders); file != core.Placed {
		t.Fatalf("after installing: file %v", file)
	}

	f.opt.CustomSettings = true
	f.play(0)
	if _, met := f.adapterStatus(folders); !met {
		t.Fatal("custom settings on, need not met")
	}

	settings := filepath.Join(folders.Profile, "user_settings.json")
	for _, content := range []string{`{"customSettings":tr`, `{"language":"en-us"}`, `{"customSettings":"true"}`} {
		if err := os.WriteFile(settings, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
		if _, met := f.adapterStatus(folders); met {
			t.Errorf("user settings %s: need met", content)
		}
	}
}
