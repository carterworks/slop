// The adapter source is Big Walk's in miniature (games/big-walk/bigwalk.go): a mod inside the
// game writes live state as JSON files, and the map tiles the game rendered, into a folder that
// the hub serves as it changes. Here the simulator plays both the game and its adapter.

package demo

import "gbsp/core"

var stateFiles = core.StateFiles{
	Dir: "adapter",
	Documents: map[string]core.Document{
		"state":  {File: "state.json", Default: `{"players":[],"vehicles":[],"found":0,"rendering":false,"map":null}`},
		"places": {File: "places.json", Default: `[]`},
	},
	Tiles: "tiles",
}
