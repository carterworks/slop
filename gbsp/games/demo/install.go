package demo

import (
	"encoding/json"

	"gbsp/core"
)

// adapter is a settings file that makes the game autosave more often, so its saves are fresher,
// and the switch the player must turn on for the game to read it.
var adapter = core.Adapter{
	Files: []core.AdapterFile{{
		Path:    "gbsp.settings.json",
		Content: func() ([]byte, error) { return []byte(`{"autosaveSeconds":30}` + "\n"), nil },
	}},
	Needs: []core.Need{{
		Name:  "Custom settings turned on",
		Help:  "In Harbour Courier's settings, turn on Custom settings, then restart the game.",
		Check: func(f core.Folders) core.NeedState { return core.MetIf(customSettingsOn(f)) },
	}},
}

func customSettingsOn(f core.Folders) bool {
	d := locate(f)
	if d.settings == "" {
		return false
	}
	data, err := readFile(d.settings)
	var settings struct{ CustomSettings bool }
	return err == nil && json.Unmarshal(data, &settings) == nil && settings.CustomSettings
}
