package main

import (
	"context"
	"log"
	"os"
	"path/filepath"
	"time"

	"gbsp/core"
	"gbsp/games/demo"
	"gbsp/games/demo/sim"
)

// setUpDemo returns the hub's folder overrides with the demo game's in them. If the config or a
// launcher gives the demo's install folder, those are the demo's folders and nothing is
// simulated. Otherwise a simulated game's folders replace whatever the config set for the demo:
// a profile folder alone is no game to serve. status says which of the two it is; stop ends the
// simulation and removes its folder.
func setUpDemo(cfg core.Config, speed float64) (folders map[string]core.Folders, status string, stop func(), err error) {
	set := cfg.Games[demo.Game.ID].Folders
	install := demo.Game.FindFolders(set, core.Finders()).Install
	if install != "" {
		if _, err := os.Stat(install); err != nil {
			return cfg.Folders(), "Demo game (" + install + " does not exist yet)", func() {}, nil
		}
		return cfg.Folders(), "Demo game (from " + install + ")", func() {}, nil
	}
	if set.Profile != "" {
		log.Printf("demo: games.demo.profile %s is ignored: without games.demo.install the demo is simulated", set.Profile)
	}
	simulated, stop, err := playDemo(speed)
	if err != nil {
		return nil, "", nil, err
	}
	folders = cfg.Folders()
	folders[demo.Game.ID] = simulated
	return folders, "Demo game (simulated)", stop, nil
}

// maxDemoSpeed keeps the simulated clock slow enough to watch, and the simulator able to keep up
// with it.
const maxDemoSpeed = 100

// playDemo plays five minutes first so that the first page already has saves and a map to show.
func playDemo(speed float64) (core.Folders, func(), error) {
	root, err := os.MkdirTemp("", "gbsp-demo")
	if err != nil {
		return core.Folders{}, nil, err
	}
	folders := core.Folders{Install: filepath.Join(root, "install"), Profile: filepath.Join(root, "profile")}
	const head = 5 * time.Minute
	game, err := sim.New(sim.Options{Install: folders.Install, Saves: filepath.Join(folders.Profile, "saves"),
		Seed: 1, Start: time.Now().Add(-head), BrokenMod: true})
	if err == nil {
		err = game.Step(head)
	}
	if err != nil {
		os.RemoveAll(root)
		return core.Folders{}, nil, err
	}
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		if err := game.Run(ctx, speed); err != nil {
			log.Printf("demo: the simulated game stopped: %v", err)
		}
		close(done)
	}()
	return folders, func() { cancel(); <-done; os.RemoveAll(root) }, nil
}
