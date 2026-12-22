// Command play runs the simulated Kilnmark in a folder until it is stopped, and prints on standard
// output the config that points a hub at the game's folders, as for a game no launcher has.
package main

import (
	"context"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"os"
	"os/signal"
	"path/filepath"
	"time"

	"gbsp/examples/kilnmark"
)

func main() {
	dir := flag.String("dir", "", "an empty folder to play the game in, made if missing (required)")
	speed := flag.Float64("speed", 1, "how many times faster than real time the clock runs")
	head := flag.Duration("head", 5*time.Minute, "play this much at once first, so there are saves to show")
	mods := flag.Bool("mods", true, "the game's setting that lets it run the scripts in its mods folder")
	flag.Parse()
	if *dir == "" || *speed <= 0 || *speed > 100 {
		flag.Usage()
		os.Exit(2)
	}
	root, err := filepath.Abs(*dir)
	if err != nil {
		log.Fatal(err)
	}
	// A second game in the same folder would mix its saves and log with the first one's.
	if entries, _ := os.ReadDir(root); len(entries) > 0 {
		log.Fatalf("%s is not empty: play each game in a folder of its own", root)
	}
	install, profile := filepath.Join(root, "install"), filepath.Join(root, "profile")
	game, err := kilnmark.New(kilnmark.Options{Install: install, Profile: profile, Start: time.Now().Add(-*head), Mods: *mods})
	if err == nil {
		err = game.Step(*head)
	}
	if err != nil {
		log.Fatal(err)
	}
	config, _ := json.MarshalIndent(map[string]any{"games": map[string]any{"kilnmark": map[string]string{"install": install, "profile": profile}}}, "", "  ")
	fmt.Fprintf(os.Stderr, "Kilnmark is running in %s; the config on standard output points a hub at its folders.\n", root)
	fmt.Printf("%s\n", config)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	if err := game.Run(ctx, *speed); err != nil {
		log.Fatal(err)
	}
}
