package core

import (
	"encoding/json"
	"os"
	"os/user"
	"path/filepath"
	"strconv"
)

// HeroicLauncher is the launcher HeroicFinder names in Folders.Launcher.
const HeroicLauncher = "heroic"

// HeroicFinder finds a GOG game installed through Heroic, whose records are in the Heroic folders
// roots, by its GOG product id. It reads only gog_store/installed.json and the game's file in
// GamesConfig: Heroic's other files hold sign-in tokens.
func HeroicFinder(roots []string) Finder {
	return Finder{Launcher: HeroicLauncher, Find: func(g Game) Folders { return heroicFolders(roots, g.Launchers.GOG) }}
}

func heroicFolders(roots []string, productID int) Folders {
	if productID == 0 {
		return Folders{}
	}
	id := strconv.Itoa(productID)
	for _, root := range roots {
		var installed struct {
			Installed []struct {
				AppName     string `json:"appName"`
				Platform    string `json:"platform"`
				InstallPath string `json:"install_path"`
			} `json:"installed"`
		}
		if !readJSON(filepath.Join(root, "gog_store", "installed.json"), &installed) {
			continue
		}
		for _, game := range installed.Installed {
			if game.AppName != id || !isDir(game.InstallPath) {
				continue
			}
			if game.Platform != "windows" {
				return Folders{Install: game.InstallPath}
			}
			// A game found without a profile folder is never looked for again, so one whose profile
			// folder these records do not give yet, or at all, is "not found" until next time.
			if profile := heroicProfile(root, id); profile != "" {
				return Folders{Install: game.InstallPath, Profile: profile}
			}
		}
	}
	return Folders{}
}

// heroicProfile is the user's folder in the Wine prefix Heroic runs the game in. Proton keeps its
// prefix in pfx under the folder Heroic records, which is a link back to that folder when Heroic
// starts Proton through umu, and names the user steamuser; Wine names it after the Linux user.
// Any other runner keeps the game somewhere these records do not say.
func heroicProfile(root, id string) string {
	var config map[string]json.RawMessage
	var game struct {
		WinePrefix  string `json:"winePrefix"`
		WineVersion struct {
			Type string `json:"type"`
		} `json:"wineVersion"`
	}
	if !readJSON(filepath.Join(root, "GamesConfig", id+".json"), &config) || json.Unmarshal(config[id], &game) != nil || game.WinePrefix == "" {
		return ""
	}
	switch game.WineVersion.Type {
	case "proton":
		return filepath.Join(game.WinePrefix, "pfx", "drive_c", "users", "steamuser")
	case "wine":
		if me, err := user.Current(); err == nil {
			return filepath.Join(game.WinePrefix, "drive_c", "users", me.Username)
		}
	}
	return ""
}

func readJSON(path string, v any) bool {
	data, err := os.ReadFile(path)
	return err == nil && json.Unmarshal(data, v) == nil
}
