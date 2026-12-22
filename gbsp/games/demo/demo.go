// Package demo is the hub side of the demo game plugin, for "Harbour Courier", a small game that
// games/demo/sim simulates. It is the reference game plugin, with every kind of source side by
// side: an adapter source, a save source and a game data source, each read from the files FILES.md
// describes.
package demo

import (
	"embed"
	"fmt"
	"io"
	"os"
	"path/filepath"

	"gbsp/core"
)

//go:embed all:client/dist
var embedded embed.FS

// steamAppID belongs to no real Steam application. It exists so that an end-to-end test can find
// the demo through Steam discovery in a made-up Steam library.
const steamAppID = 1234567890

var Game = core.Game{
	ID:         "demo",
	Name:       "Harbour Courier (demo)",
	Launchers:  core.Launchers{Steam: steamAppID},
	Client:     core.BuiltClient(embedded),
	StateFiles: stateFiles,
	NewReader:  newReader,
	Adapter:    adapter,
	Owner:      "Carter McBride",
	Simulated:  true,
	Tiers: core.Tiers{
		Live:  "The courier and a second player moving about the town, once a second.",
		Saves: "Your playthroughs, newest first, and the newest save's quest log.",
	},
}

// dirs are the folders FILES.md describes that the reader reads; one whose root has not been
// found yet is "".
type dirs struct {
	data, mods      string
	settings, saves string
}

// locate knows where the game keeps what the reader reads, as stateFiles knows where the adapter
// writes: FILES.md's install is the hub's Folders.Install and its profile is Folders.Profile.
func locate(f core.Folders) dirs {
	var d dirs
	if f.Install != "" {
		d.data = filepath.Join(f.Install, "data")
		d.mods = filepath.Join(f.Install, "mods")
	}
	if f.Profile != "" {
		d.settings = filepath.Join(f.Profile, "user_settings.json")
		d.saves = filepath.Join(f.Profile, "saves")
	}
	return d
}

// maxFile bounds what any one of the game's files may make the hub allocate, far above anything
// the simulated game writes.
const maxFile = 4 << 20

func readFile(path string) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return nil, err
	}
	if info.Size() > maxFile {
		return nil, fmt.Errorf("larger than %d bytes", maxFile)
	}
	return io.ReadAll(io.LimitReader(f, maxFile))
}
