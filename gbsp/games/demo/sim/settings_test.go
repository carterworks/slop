package sim

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// autosavesIn counts the autosaves written over d by watching every slot after each second, since
// a later autosave overwrites the slot of an earlier one.
func autosavesIn(t *testing.T, g *Game, opt Options, d time.Duration) []int {
	t.Helper()
	seen := map[int]bool{}
	var times []int
	for range int(d / time.Second) {
		step(t, g, time.Second)
		for slot := 1; slot <= 3; slot++ {
			if _, err := os.Stat(filepath.Join(opt.Saves, fmt.Sprintf("AutoSave-%d", slot))); err != nil {
				continue
			}
			card, _ := readSave(t, opt, fmt.Sprintf("AutoSave-%d", slot))
			if !seen[card.PlaySeconds] {
				seen[card.PlaySeconds] = true
				times = append(times, card.PlaySeconds)
			}
		}
	}
	return times
}

func writeSettingsFile(t *testing.T, opt Options, content string) {
	t.Helper()
	if err := os.MkdirAll(opt.Install, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(opt.Install, "gbsp.settings.json"), []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestAutosavesFollowASettingsFileOnlyWithCustomSettingsOn(t *testing.T) {
	for _, c := range []struct {
		name     string
		custom   bool
		settings string
		want     int
	}{
		{"custom settings on", true, `{"autosaveSeconds":30}`, 20},
		{"custom settings off", false, `{"autosaveSeconds":30}`, 5},
		{"no settings file", true, "", 5},
		{"a settings file that does not parse", true, `{"autosaveSeconds":`, 5},
		{"a period of zero", true, `{"autosaveSeconds":0}`, 5},
		{"a negative period", true, `{"autosaveSeconds":-30}`, 5},
		{"a fractional period", true, `{"autosaveSeconds":0.5}`, 5},
	} {
		t.Run(c.name, func(t *testing.T) {
			g, opt := newGame(t, func(o *Options) {
				o.CustomSettings = c.custom
				if c.settings != "" {
					writeSettingsFile(t, *o, c.settings)
				}
			})
			if got := autosavesIn(t, g, opt, 600*time.Second); len(got) != c.want {
				t.Fatalf("%d autosaves at %v, want %d", len(got), got, c.want)
			}
		})
	}
}

func TestTheSlotFormulaHoldsForAShorterPeriod(t *testing.T) {
	g, opt := newGame(t, func(o *Options) {
		o.CustomSettings = true
		writeSettingsFile(t, *o, `{"autosaveSeconds":30}`)
	})
	step(t, g, 600*time.Second)
	for slot, want := range map[int]int{3: 600, 2: 570, 1: 540} {
		if card, _ := readSave(t, opt, fmt.Sprintf("AutoSave-%d", slot)); card.PlaySeconds != want {
			t.Errorf("AutoSave-%d holds %d s, want %d", slot, card.PlaySeconds, want)
		}
	}
}

func TestUserSettingsSayWhetherCustomSettingsAreOn(t *testing.T) {
	for _, on := range []bool{false, true} {
		_, opt := newGame(t, func(o *Options) { o.CustomSettings = on })
		var settings map[string]any
		readJSON(t, filepath.Join(filepath.Dir(opt.Saves), "user_settings.json"), &settings)
		if settings["customSettings"] != on {
			t.Errorf("CustomSettings %v wrote %v", on, settings)
		}
	}
}
