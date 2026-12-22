package sim

import (
	"encoding/binary"
	"encoding/json"
	"fmt"
	"hash/fnv"
	"os"
	"path/filepath"
	"time"
)

const (
	defaultAutosaveEvery = 120
	quicksaveEvery       = 200
	manualEvery          = 300
	autosaveSlots        = 3
	manualSlots          = 3
	oldRunAge            = 30 * 24 * time.Hour
)

type sidecar struct {
	Name        string  `json:"name"`
	Playthrough string  `json:"playthrough"`
	X           float64 `json:"x"`
	Z           float64 `json:"z"`
	Level       int     `json:"level"`
	PlaySeconds int     `json:"playSeconds"`
	Tracked     string  `json:"tracked"`
	Saved       string  `json:"saved"`
}

func pathHash(path string) uint32 {
	h := fnv.New32a()
	h.Write([]byte(path))
	return h.Sum32()
}

func encodeJournal(entries []entry, tracked string) []byte {
	b := make([]byte, 16, 16+16*len(entries))
	copy(b, "HRBR")
	binary.LittleEndian.PutUint16(b[4:], 1)
	binary.LittleEndian.PutUint32(b[8:], uint32(len(entries)))
	if tracked != "" {
		binary.LittleEndian.PutUint32(b[12:], pathHash(tracked))
	}
	for _, e := range entries {
		rec := make([]byte, 16)
		binary.LittleEndian.PutUint32(rec, pathHash(e.path))
		rec[4] = e.state
		binary.LittleEndian.PutUint64(rec[8:], uint64(e.stamp))
		b = append(b, rec...)
	}
	return b
}

func (g *Game) tracked() string {
	if g.current >= len(g.deliveries) {
		return ""
	}
	q := g.quests[g.current]
	return q.ID + "/" + q.Objectives[g.stop].ID
}

// Saves due in the same second are written in this order, which FILES.md gives as the tie-break.
func (g *Game) saveIfDue() error {
	secs := int(g.elapsed / time.Second)
	if secs%g.autosaveEvery == 0 {
		slot := secs/g.autosaveEvery%autosaveSlots + 1
		if err := g.save(fmt.Sprintf("AutoSave-%d", slot), "Autosave"); err != nil {
			return err
		}
	}
	if secs%quicksaveEvery == 0 {
		if err := g.save("QuickSave", "Quick save"); err != nil {
			return err
		}
	}
	if secs%manualEvery == 0 {
		n := secs / manualEvery
		return g.save(fmt.Sprintf("ManualSave-%d", (n-1)%manualSlots+1), fmt.Sprintf("Manual save %d", n))
	}
	return nil
}

func (g *Game) save(folder, name string) error {
	if g.closed {
		return nil
	}
	card := sidecar{
		Name: name, Playthrough: g.playthrough, X: round(g.courier.x), Z: round(g.courier.z),
		Level: 1 + g.current, PlaySeconds: int(g.elapsed / time.Second),
		Tracked: g.tracked(), Saved: g.Now().Format(time.RFC3339),
	}
	dat := encodeJournal(g.entries, card.Tracked)
	if g.crashSave {
		dat, g.closed = dat[:len(dat)/2], true
	}
	return g.writeSave(folder, card, dat, g.Now())
}

func (g *Game) readAutosavePeriod() int {
	var settings struct{ AutosaveSeconds int }
	data, err := os.ReadFile(filepath.Join(g.opt.Install, "gbsp.settings.json"))
	if !g.opt.CustomSettings || err != nil || json.Unmarshal(data, &settings) != nil || settings.AutosaveSeconds < 1 {
		return defaultAutosaveEvery
	}
	return settings.AutosaveSeconds
}

// writeSave overwrites in place, sidecar first, the way a game saving straight to its folder does.
func (g *Game) writeSave(folder string, card sidecar, dat []byte, when time.Time) error {
	dir := filepath.Join(g.opt.Saves, folder)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	meta, err := json.MarshalIndent(card, "", "  ")
	if err != nil {
		return err
	}
	for _, f := range []struct {
		name string
		data []byte
	}{{"metadata.json", append(meta, '\n')}, {"save.dat", dat}} {
		if err := g.putInPlace(filepath.Join(dir, f.name), f.data, when); err != nil {
			return err
		}
	}
	return os.Chtimes(dir, when, when)
}

func (g *Game) writeOldRun() error {
	when := g.start.Add(-oldRunAge)
	entries := make([]entry, len(g.entries))
	for i, e := range g.entries {
		entries[i] = entry{path: e.path}
		entries[i].state = succeeded
		entries[i].stamp = when.Add(-time.Duration(len(g.entries)-i) * time.Hour).Unix()
	}
	card := sidecar{
		Name: "Old run: final delivery", Playthrough: g.oldPlaythrough, X: places[0].X, Z: places[0].Z,
		Level: parcelCount + 1, PlaySeconds: 41230, Saved: when.Format(time.RFC3339),
	}
	return g.writeSave("OldRun-Final", card, encodeJournal(entries, ""), when)
}
