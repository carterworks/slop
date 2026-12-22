package journal

import (
	"path/filepath"
	"testing"
)

func TestLanguage(t *testing.T) {
	profile := t.TempDir()
	if got := Language(profile); got != DefaultLanguage {
		t.Errorf("Language without settings = %q, want %q", got, DefaultLanguage)
	}
	writeFile(t, filepath.Join(profile, "AppData", "Local", "CD Projekt Red", "Cyberpunk 2077", "UserSettings.json"), []byte(`{"version":1,"data":[
		{"group_name":"/audio","options":[{"name":"OnScreen","value":"xx-xx"}]},
		{"group_name":"/language","options":[{"name":"VoiceOver","value":"en-us"},{"name":"OnScreen","value":"pl-pl"}]}]}`))
	if got := Language(profile); got != "pl-pl" {
		t.Errorf("Language = %q, want pl-pl", got)
	}
}

func TestLanguageWithoutAProfileFolderIsTheDefault(t *testing.T) {
	dir := t.TempDir()
	t.Chdir(dir)
	settings := []byte(`{"data":[{"group_name":"/language","options":[{"name":"OnScreen","value":"pl-pl"}]}]}`)
	writeFile(t, filepath.Join(dir, settingsPath), settings)
	t.Setenv("LOCALAPPDATA", filepath.Join(dir, "AppData", "Local"))
	if got := Language(""); got != DefaultLanguage {
		t.Errorf("Language = %q, want %q", got, DefaultLanguage)
	}
}
