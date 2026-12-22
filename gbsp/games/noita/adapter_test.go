package noita

import (
	"os"
	"path/filepath"
	"testing"

	"gbsp/core"
)

func TestTheAdapterIsAModTheGameRunsAsText(t *testing.T) {
	install, profile := t.TempDir(), t.TempDir()
	folders := core.Folders{Install: install, Profile: profile}
	if err := Game.InstallAdapter(folders); err == nil {
		t.Fatal("installed into a game folder with no mods folder")
	}
	os.Mkdir(filepath.Join(install, "mods"), 0o755)
	if err := Game.InstallAdapter(folders); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"init.lua", "mod.xml"} {
		if _, err := os.Stat(filepath.Join(install, "mods", "gbsp", name)); err != nil {
			t.Error(err)
		}
	}
	if err := Game.RemoveAdapter(folders); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(install, "mods", "gbsp")); !os.IsNotExist(err) {
		t.Errorf("mods/gbsp left behind: %v", err)
	}
}

func TestTheAdaptersNeedsAreReadFromTheGamesSettings(t *testing.T) {
	needs := map[string]core.Need{}
	for _, n := range Game.Adapter.Needs {
		needs[n.Name] = n
	}
	enabled, unsafe := needs[modEnabledNeed], needs[unsafeModsNeed]
	if enabled.Check == nil || unsafe.Check == nil {
		t.Fatalf("needs = %v", Game.Adapter.Needs)
	}
	if enabled.Check(core.Folders{}) != core.NotChecked || unsafe.Check(core.Folders{}) != core.NotChecked {
		t.Error("checked without a profile folder")
	}

	profile := t.TempDir()
	f := core.Folders{Install: t.TempDir(), Profile: profile}
	write := func(name, content string) {
		path := filepath.Join(profile, filepath.FromSlash(savesPath), name)
		os.MkdirAll(filepath.Dir(path), 0o755)
		if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	if enabled.Check(f) != core.NotMet || unsafe.Check(f) != core.NotMet {
		t.Error("met before the game wrote its settings")
	}
	write("save00/mod_config.xml", `<Mods><Mod enabled="1" name="other" ></Mod><Mod enabled="0" name="gbsp" ></Mod></Mods>`)
	write("save_shared/config.xml", `<!-- made up --><Config `+sandboxSetting+`="1" ></Config>`)
	if enabled.Check(f) != core.NotMet || unsafe.Check(f) != core.NotMet {
		t.Error("met while turned off")
	}
	write("save_shared/config.xml", `<Config other="1" ></Config>`)
	if unsafe.Check(f) != core.NotChecked {
		t.Error("checked from settings that do not hold it")
	}
	write("save00/mod_config.xml", `<Mods><Mod enabled="0" name="other" ></Mod><Mod enabled="1" name="gbsp" ></Mod></Mods>`)
	write("save_shared/config.xml", `<!-- made up --><Config `+sandboxSetting+`="0" ></Config>`)
	if enabled.Check(f) != core.Met || unsafe.Check(f) != core.Met {
		t.Error("not met while turned on")
	}
}

func TestTheModsStateIsServedAsWritten(t *testing.T) {
	f := newFixture(t)
	var doc map[string]any
	if status := f.get("live", &doc); status != 200 || doc["player"] != nil {
		t.Fatalf("before the adapter writes: status %d, %v", status, doc)
	}
	f.write(f.install, "mods/gbsp/live.json", `{"frame":60,"player":{"gold":12}}`)
	f.get("live", &doc)
	if player, _ := doc["player"].(map[string]any); player["gold"] != 12.0 {
		t.Errorf("live = %v", doc)
	}
}
