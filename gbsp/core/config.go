package core

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
)

type Config struct {
	Port int `json:"port"`
	// Games are the player's settings by game ID. An ID the hub has no game for is ignored, as the
	// demo's are without -demo.
	Games   map[string]GameConfig `json:"games"`
	Outside []Outside             `json:"outside"`
}

// GameConfig is the player's settings for one game: folders that override what the finders find,
// and the tier they want.
type GameConfig struct {
	Folders
	// Tier is SavesTier for a player who wants no adapter in the game; "" is the best the game has.
	Tier string `json:"tier,omitempty"`
}

// SavesTier keeps a game to what it writes anyway (ADR 0009).
const SavesTier = "saves"

// Folders are the folder overrides by game ID, as Hub.Folders takes them.
func (c Config) Folders() map[string]Folders {
	folders := map[string]Folders{}
	for id, g := range c.Games {
		folders[id] = g.Folders
	}
	return folders
}

// SavesOnly holds the IDs of the games the player keeps to the saves tier, as Hub.SavesOnly takes
// them.
func (c Config) SavesOnly() map[string]bool {
	ids := map[string]bool{}
	for id, g := range c.Games {
		if g.Tier == SavesTier {
			ids[id] = true
		}
	}
	return ids
}

func DefaultConfigPath() string {
	dir, err := os.UserConfigDir()
	if err != nil {
		return ""
	}
	return filepath.Join(dir, "gbsp", "config.json")
}

// LoadConfig reads the config file; a missing file is the default config.
func LoadConfig(path string) (Config, error) {
	cfg := Config{Port: 8787}
	data, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return cfg, nil
	}
	if err != nil {
		return cfg, err
	}
	if err := json.Unmarshal(data, &cfg); err != nil {
		return cfg, err
	}
	for id, g := range cfg.Games {
		if g.Tier != "" && g.Tier != SavesTier {
			return cfg, fmt.Errorf("games.%s.tier is %q: the one tier to choose is %q, which keeps the game to what it writes with no adapter; leave tier out for the best the game has", id, g.Tier, SavesTier)
		}
		// A relative folder would be found from wherever gbsp was run, and gbsp adapter remove
		// deletes under it.
		for key, dir := range map[string]string{"install": g.Install, "profile": g.Profile} {
			if dir != "" && !filepath.IsAbs(dir) {
				return cfg, fmt.Errorf("games.%s.%s is %q: give the whole path of the folder, from the start of its drive", id, key, dir)
			}
		}
	}
	return cfg, nil
}
