package sim

import (
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"time"
)

type mapInfo struct {
	Version string  `json:"version"`
	MinX    float64 `json:"minX"`
	MinZ    float64 `json:"minZ"`
	MaxX    float64 `json:"maxX"`
	MaxZ    float64 `json:"maxZ"`
	MaxZoom int     `json:"maxZoom"`
}

type mover struct {
	Name    string  `json:"name"`
	Local   bool    `json:"local,omitempty"`
	X       float64 `json:"x"`
	Z       float64 `json:"z"`
	Heading float64 `json:"heading"`
}

type state struct {
	Players   []mover  `json:"players"`
	Vehicles  []mover  `json:"vehicles"`
	Found     int      `json:"found"`
	Rendering bool     `json:"rendering"`
	Map       *mapInfo `json:"map"`
}

func (g *Game) adapterPath(name string) string { return filepath.Join(g.opt.Install, "adapter", name) }

func round(v float64) float64 { return math.Round(v*100) / 100 }

// roundHeading keeps FILES.md's promise of [0, 360): a heading just under 360 rounds to 360.
func roundHeading(v float64) float64 { return math.Mod(round(v), 360) }

func (g *Game) writeState() error {
	fx, fz, fh := ferryAt(g.elapsed.Seconds(), g.ferryPhase)
	s := state{
		Players: []mover{
			{"Wren", true, round(g.courier.x), round(g.courier.z), roundHeading(g.courier.heading)},
			{"Marl", false, round(g.wanderer.x), round(g.wanderer.z), roundHeading(g.wanderer.heading)},
		},
		Vehicles:  []mover{{Name: "Ferry", X: round(fx), Z: round(fz), Heading: roundHeading(fh)}},
		Found:     g.found,
		Rendering: g.mapInfo == nil,
		Map:       g.mapInfo,
	}
	data, err := json.Marshal(s)
	if err != nil {
		return err
	}
	data = append(data, '\n')
	if g.tearState {
		g.tearState = false
		return g.putInPlace(g.adapterPath("state.json"), data[:len(data)/2], g.Now())
	}
	return g.put(g.adapterPath("state.json"), data)
}

func (g *Game) writePlaces() error {
	data, err := json.MarshalIndent(places, "", "  ")
	if err != nil {
		return err
	}
	return g.put(g.adapterPath("places.json"), append(data, '\n'))
}

// put writes through a temp file and a rename, as the real adapter does, and stamps the
// file with simulated time so a reader judging staleness by age sees the game's clock.
func (g *Game) put(path string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, data, 0o644); err != nil {
		return err
	}
	if err := os.Chtimes(tmp, g.Now(), g.Now()); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

func (g *Game) putInPlace(path string, data []byte, when time.Time) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	if err := os.WriteFile(path, data, 0o644); err != nil {
		return err
	}
	return os.Chtimes(path, when, when)
}
