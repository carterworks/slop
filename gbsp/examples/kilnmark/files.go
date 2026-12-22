package kilnmark

import (
	"bytes"
	"compress/gzip"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"slices"
	"time"
)

const (
	autosaveEvery = 180 * time.Second
	autosaveSlots = 3
	manualAt      = 60 * time.Second
)

func (g *Game) installPath(elem ...string) string {
	return filepath.Join(append([]string{g.opt.Install}, elem...)...)
}

func (g *Game) savePath(slot string) string {
	return filepath.Join(g.opt.Profile, "saves", slot+".kmsave")
}

func (g *Game) write() error {
	if err := g.runMods(); err != nil {
		return err
	}
	switch {
	case g.elapsed == manualAt:
		return g.save("manual-1", "Before the second row")
	case g.elapsed%autosaveEvery == 0:
		g.autosaves++
		return g.save(fmt.Sprintf("autosave-%d", (g.autosaves-1)%autosaveSlots+1), "Autosave")
	}
	return nil
}

type saveFile struct {
	Format      int                           `json:"format"`
	Name        string                        `json:"name"`
	Factory     string                        `json:"factory"`
	PlaySeconds int                           `json:"playSeconds"`
	Saved       string                        `json:"saved"`
	Machines    map[string]int                `json:"machines"`
	Stock       map[string]float64            `json:"stock"`
	Shipped     map[string]map[string]float64 `json:"shipped"`
	Stats       []tallyFile                   `json:"stats"`
}

type tallyFile struct {
	Made map[string]float64 `json:"made"`
	Used map[string]float64 `json:"used"`
}

func (g *Game) save(slot, name string) error {
	s := saveFile{
		Format: 1, Name: name, Factory: "Kilnmark Works", PlaySeconds: int(g.elapsed / time.Second),
		Saved: g.Now().Format(time.RFC3339), Machines: g.count, Stock: whole(g.stock), Shipped: g.shippedFile(), Stats: g.statsFile(),
	}
	data, err := json.Marshal(s)
	if err != nil {
		return err
	}
	var packed bytes.Buffer
	z := gzip.NewWriter(&packed)
	z.ModTime = time.Time{}
	z.Write(data)
	if err := z.Close(); err != nil {
		return err
	}
	body := packed.Bytes()
	if g.crashSave {
		g.crashSave, g.closed = false, true
		body = body[:len(body)/2]
	}
	return g.putInPlace(g.savePath(slot), body)
}

func (g *Game) shippedFile() map[string]map[string]float64 {
	out := map[string]map[string]float64{}
	for id, shipped := range g.shipped {
		if len(shipped) > 0 {
			out[id] = whole(shipped)
		}
	}
	return out
}

func (g *Game) statsFile() []tallyFile {
	stats := []tallyFile{}
	for _, t := range g.stats {
		stats = append(stats, tallyFile{tenths(t.made), tenths(t.used)})
	}
	return stats
}

func (g *Game) writeSettings() error {
	data, err := json.Marshal(map[string]bool{"mods": g.opt.Mods})
	if err != nil {
		return err
	}
	return g.put(filepath.Join(g.opt.Profile, "settings.json"), append(data, '\n'))
}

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

func (g *Game) putInPlace(path string, data []byte) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	if err := os.WriteFile(path, data, 0o644); err != nil {
		return err
	}
	return os.Chtimes(path, g.Now(), g.Now())
}

func round(v, per float64) float64 { return math.Round(v*per) / per }

func whole(m map[string]float64) map[string]float64 {
	out := map[string]float64{}
	for id, v := range m {
		out[id] = math.Floor(v + 1e-9)
	}
	return out
}

func tenths(m map[string]float64) map[string]float64 {
	out := map[string]float64{}
	for id, v := range m {
		if v := round(v, 10); v != 0 {
			out[id] = v
		}
	}
	return out
}

func sortedKeys[V any](m map[string]V) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	slices.Sort(keys)
	return keys
}
