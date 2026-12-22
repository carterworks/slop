// Package bigwalk is the hub side of the Big Walk game plugin. For the saves tier its sources are
// the game's data and compiled code in its install folder, which give the island and its
// coordinates, and the saves in its profile folder; for the live tier, the state files and tiles
// the adapter writes into the install folder.
package bigwalk

import (
	"embed"

	"gbsp/core"
)

// client/dist is build output, so a fresh clone holds only its tracked .gitignore (hence all:).
//
//go:embed all:client/dist
var embedded embed.FS

var Game = core.Game{
	ID:        "big-walk",
	Name:      "Big Walk",
	Launchers: core.Launchers{Steam: steamAppID},
	Client:    core.BuiltClient(embedded),
	Tiers: core.Tiers{
		Saves: "A map of the island with the puzzles and radio stations your last save has left.",
		Live:  "A live map with your position, the puzzles and the radio stations.",
	},
	NewReader: newSavesReader,
	Owner:     "Carter McBride",
	Checked:   core.Checked{Date: "2026-11-19", Build: "Steam build 25723723"},
	StateFiles: core.StateFiles{
		Dir: "BepInEx/config/minimap",
		Documents: map[string]core.Document{
			"state":    {File: "state.json", Default: `{"players":[],"map":null,"rendering":false}`},
			"puzzles":  {File: "puzzles.json", Default: `[]`},
			"stations": {File: "stations.json", Default: `[]`},
		},
		// The adapter renders PNGs; tools/avif-tiles.sh adds AVIFs beside them, which core prefers.
		Tiles: "tiles",
	},
	Adapter: adapter,
}
