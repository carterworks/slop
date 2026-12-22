package journal

import (
	"encoding/json"
	"os"
	"path/filepath"
)

// DefaultLanguage is the language used when the player's cannot be found.
const DefaultLanguage = "en-us"

const settingsPath = "AppData/Local/CD Projekt Red/Cyberpunk 2077/UserSettings.json"

// Language returns the game's on-screen text language, such as "en-us",
// from the settings in the game's profile folder. It falls back to DefaultLanguage.
func Language(profile string) string {
	if profile == "" {
		return DefaultLanguage
	}
	raw, err := os.ReadFile(filepath.Join(profile, settingsPath))
	if err != nil {
		return DefaultLanguage
	}
	var settings struct {
		Data []struct {
			GroupName string `json:"group_name"`
			Options   []struct {
				Name  string
				Value any
			}
		}
	}
	if json.Unmarshal(raw, &settings) != nil {
		return DefaultLanguage
	}
	for _, g := range settings.Data {
		if g.GroupName != "/language" {
			continue
		}
		for _, o := range g.Options {
			if lang, ok := o.Value.(string); ok && o.Name == "OnScreen" && validLanguage(lang) {
				return lang
			}
		}
	}
	return DefaultLanguage
}

// validLanguage keeps a language safe to put in resource and file names.
func validLanguage(lang string) bool {
	if lang == "" {
		return false
	}
	for _, r := range lang {
		if (r < 'a' || r > 'z') && (r < '0' || r > '9') && r != '-' {
			return false
		}
	}
	return true
}
