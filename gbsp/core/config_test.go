package core_test

import (
	"encoding/json"
	"maps"
	"path/filepath"
	"strings"
	"testing"

	"gbsp/core"
)

func TestConfigDefaultsWhenMissing(t *testing.T) {
	cfg, err := core.LoadConfig(filepath.Join(t.TempDir(), "config.json"))
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Port != 8787 {
		t.Fatalf("port %d", cfg.Port)
	}
}

// quoted is s as a JSON string, since an absolute folder on Windows holds backslashes.
func quoted(s string) string {
	data, _ := json.Marshal(s)
	return string(data)
}

func TestConfigReadsPortFoldersAndOutsidePlugins(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.json")
	install, profile := filepath.Join(t.TempDir(), "bw"), t.TempDir()
	write(t, path, `{
		"port": 9000,
		"games": {"big-walk": {"install": `+quoted(install)+`, "profile": `+quoted(profile)+`}},
		"outside": [{"id": "hello", "name": "Hello", "address": "127.0.0.1:9100"}]
	}`)
	cfg, err := core.LoadConfig(path)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Port != 9000 || cfg.Games["big-walk"] != (core.GameConfig{Folders: core.Folders{Install: install, Profile: profile}}) ||
		len(cfg.Outside) != 1 || cfg.Outside[0] != (core.Outside{ID: "hello", Name: "Hello", Address: "127.0.0.1:9100"}) {
		t.Fatalf("got %+v", cfg)
	}
}

func TestConfigReadsTheTierEachGameIsKeptTo(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.json")
	install := t.TempDir()
	write(t, path, `{"games": {"noita": {"tier": "saves"}, "big-walk": {"install": `+quoted(install)+`}, "no-such-game": {"tier": "saves"}}}`)
	cfg, err := core.LoadConfig(path)
	if err != nil {
		t.Fatal(err)
	}
	if got, want := cfg.SavesOnly(), map[string]bool{"noita": true, "no-such-game": true}; !maps.Equal(got, want) {
		t.Errorf("saves only: %v, want %v", got, want)
	}
	if got := cfg.Folders(); got["big-walk"] != (core.Folders{Install: install}) || got["noita"] != (core.Folders{}) {
		t.Errorf("folders: %v", got)
	}
}

func TestConfigRefusesATierThatCannotBeChosen(t *testing.T) {
	for _, tier := range []string{`"live"`, `"Saves"`, `"mod"`} {
		path := filepath.Join(t.TempDir(), "config.json")
		write(t, path, `{"games": {"noita": {"tier": `+tier+`}}}`)
		_, err := core.LoadConfig(path)
		if err == nil || !strings.Contains(err.Error(), "games.noita.tier") {
			t.Errorf("tier %s: got %v, want an error naming games.noita.tier", tier, err)
		}
	}
}

// A relative folder would be taken from wherever a command was run, and gbsp adapter remove
// deletes under it.
func TestConfigRefusesAFolderThatIsNotAbsolute(t *testing.T) {
	for key, folder := range map[string]string{"install": "Big Walk", "profile": filepath.Join("games", "profile")} {
		path := filepath.Join(t.TempDir(), "config.json")
		write(t, path, `{"games": {"big-walk": {`+quoted(key)+`: `+quoted(folder)+`}}}`)
		_, err := core.LoadConfig(path)
		if err == nil || !strings.Contains(err.Error(), "games.big-walk."+key) {
			t.Errorf("%s %q: got %v, want an error naming games.big-walk.%s", key, folder, err, key)
		}
	}
}
