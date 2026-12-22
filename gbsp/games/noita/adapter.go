package noita

import (
	"embed"
	"encoding/xml"
	"errors"
	"os"
	"path/filepath"

	"gbsp/core"
)

//go:embed adapter/init.lua adapter/mod.xml
var adapterFiles embed.FS

// modID is the adapter's folder name under the game's mods folder, which the game takes as its mod id.
const modID = "gbsp"

const (
	modEnabledNeed = "GBSP turned on in the Mods menu"
	unsafeModsNeed = "Unsafe mods allowed"
	// sandboxSetting is the game's setting that keeps mods from the full Lua library; the
	// adapter needs io and os to write its state file.
	sandboxSetting = "mods_sandbox_enabled"
)

var adapter = core.Adapter{
	Files: []core.AdapterFile{
		{Path: "mods/" + modID + "/mod.xml", Content: adapterFile("adapter/mod.xml")},
		{Path: "mods/" + modID + "/init.lua", Content: adapterFile("adapter/init.lua")},
	},
	Needs: []core.Need{{
		Name:  modEnabledNeed,
		Help:  "In Noita's main menu, open Mods, turn on GBSP, then start or continue a game.",
		Check: func(f core.Folders) core.NeedState { return profileCheck(f, modEnabled) },
	}, {
		Name:  unsafeModsNeed,
		Help:  "In Noita's Mods menu, allow unsafe mods, so that GBSP's adapter can write its state file, then close the game once: it saves the setting only when it closes.",
		Check: func(f core.Folders) core.NeedState { return profileCheck(f, unsafeAllowed) },
	}},
}

// live is the run in progress, as the adapter writes it.
var live = core.StateFiles{
	Dir:       "mods/" + modID,
	Documents: map[string]core.Document{"live": {File: "live.json", Default: `{"player":null}`}},
}

func adapterFile(name string) func() ([]byte, error) {
	return func() ([]byte, error) { return adapterFiles.ReadFile(name) }
}

var errUnknown = errors.New("the game's settings do not say")

func profileCheck(f core.Folders, met func(games string) (bool, error)) core.NeedState {
	if f.Profile == "" {
		return core.NotChecked
	}
	ok, err := met(filepath.Join(f.Profile, filepath.FromSlash(savesPath)))
	if errors.Is(err, os.ErrNotExist) {
		return core.NotMet
	}
	if err != nil {
		return core.NotChecked
	}
	return core.MetIf(ok)
}

// modEnabled reads the game's list of mods, in which it adds each mod it finds turned off.
func modEnabled(games string) (bool, error) {
	data, err := readSaveFile(filepath.Join(games, "save00", "mod_config.xml"))
	if err != nil {
		return false, err
	}
	var mods struct {
		Mods []struct {
			Name    string `xml:"name,attr"`
			Enabled string `xml:"enabled,attr"`
		} `xml:"Mod"`
	}
	if err := xml.Unmarshal(data, &mods); err != nil {
		return false, err
	}
	for _, m := range mods.Mods {
		if m.Name == modID {
			return m.Enabled == "1", nil
		}
	}
	return false, nil
}

func unsafeAllowed(games string) (bool, error) {
	data, err := readSaveFile(filepath.Join(games, "save_shared", "config.xml"))
	if err != nil {
		return false, err
	}
	_, attrs, err := rootAttrs(data)
	if err != nil {
		return false, err
	}
	switch attrs[sandboxSetting] {
	case "0":
		return true, nil
	case "1":
		return false, nil
	}
	return false, errUnknown
}
