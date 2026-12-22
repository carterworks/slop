// The save source is Cyberpunk 2077's in miniature (games/cyberpunk-2077/save and questlog): with
// no adapter, the hub reads the saves the game writes for itself, so it knows the game as of the
// last save. The full-size version parses compressed CDPR saves; this one reads FILES.md's save.dat.

package demo

import (
	"cmp"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io/fs"
	"log"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"gbsp/core"
)

func newReader() core.Reader {
	names := &namesCache{}
	return core.Reader{Documents: map[string]core.Read{
		"playthroughs": func(f core.Folders, _ url.Values) (any, error) { return playthroughs(locate(f)) },
		"quests":       func(f core.Folders, q url.Values) (any, error) { return quests(locate(f), q.Get("save"), names) },
	}}
}

type saveSummary struct {
	Folder      string    `json:"folder"`
	Name        string    `json:"name"`
	Playthrough string    `json:"playthrough"`
	Time        time.Time `json:"time"`
	Level       int       `json:"level"`
	PlaySeconds int       `json:"playSeconds"`
	X           float64   `json:"x"`
	Z           float64   `json:"z"`
}

func playthroughs(d dirs) (any, error) {
	saves, skipped, err := listSaves(d)
	if err != nil {
		return nil, err
	}
	type playthrough struct {
		ID    string        `json:"id"`
		Saves []saveSummary `json:"saves"`
	}
	groups := []playthrough{}
	index := map[string]int{}
	for _, s := range saves {
		i, ok := index[s.Playthrough]
		if !ok {
			i = len(groups)
			index[s.Playthrough] = i
			groups = append(groups, playthrough{ID: s.Playthrough})
		}
		groups[i].Saves = append(groups[i].Saves, s)
	}
	return map[string]any{"playthroughs": groups, "skipped": skipped}, nil
}

// listSaves returns the saves newest first and how many folders hold a metadata.json that does
// not parse.
func listSaves(d dirs) ([]saveSummary, int, error) {
	if d.saves == "" {
		return nil, 0, core.Unavailable("the game's profile folder was not found")
	}
	entries, err := os.ReadDir(d.saves)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, 0, core.Unavailable("the saves folder cannot be read")
	}
	saves := []saveSummary{}
	skipped := 0
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		// A folder without both files is not a save yet.
		switch s, err := readSave(filepath.Join(d.saves, e.Name())); {
		case err == nil:
			saves = append(saves, s)
		case !errors.Is(err, fs.ErrNotExist):
			skipped++
		}
	}
	slices.SortFunc(saves, func(a, b saveSummary) int {
		return cmp.Or(b.Time.Compare(a.Time), cmp.Compare(writeOrder(b.Folder), writeOrder(a.Folder)), cmp.Compare(a.Folder, b.Folder))
	})
	return saves, skipped, nil
}

// writeOrder ranks saves that share a modification time: within one second the game writes
// its autosave first, then the quick save, then a manual save, so the manual save is the newest.
func writeOrder(folder string) int {
	switch {
	case strings.HasPrefix(folder, "ManualSave"):
		return 2
	case strings.HasPrefix(folder, "QuickSave"):
		return 1
	}
	return 0
}

// readSave dates a save by save.dat, which the game writes after metadata.json.
func readSave(dir string) (saveSummary, error) {
	var s saveSummary
	data, err := readFile(filepath.Join(dir, "metadata.json"))
	if err != nil {
		return s, err
	}
	if err := json.Unmarshal(data, &s); err != nil {
		return s, err
	}
	info, err := os.Stat(filepath.Join(dir, "save.dat"))
	if err != nil {
		return s, err
	}
	s.Folder, s.Time = filepath.Base(dir), info.ModTime().UTC()
	return s, nil
}

// quests is the quest log of the save folder named, or with "" of the newest save that can be
// read: the game writes its saves in place, so the newest may be half-written.
func quests(d dirs, folder string, names *namesCache) (any, error) {
	saves, _, err := listSaves(d)
	if err != nil {
		return nil, err
	}
	if d.data == "" {
		return nil, core.Unavailable("the game's install folder was not found")
	}
	candidates := saves
	if folder != "" {
		i := slices.IndexFunc(saves, func(s saveSummary) bool { return s.Folder == folder })
		if i < 0 {
			return nil, core.NotFound("no such save")
		}
		candidates = saves[i : i+1]
	}
	if len(candidates) == 0 {
		return nil, core.NotFound("no saves")
	}
	n, err := names.get(d)
	if err != nil {
		log.Printf("demo: names: %v", err)
		return nil, core.Unavailable("the game's data cannot be read")
	}
	for _, s := range candidates {
		if j, err := readJournal(filepath.Join(d.saves, s.Folder, "save.dat")); err == nil {
			return map[string]any{"save": s, "language": n.Language, "quests": buildLog(j, n), "ignored": n.Ignored}, nil
		}
	}
	return nil, core.Unavailable("the save cannot be read; the game may still be writing it")
}

type journal struct {
	tracked uint32
	records []record
}

type record struct {
	hash  uint32
	state byte
}

const (
	stateActive    = 1
	stateSucceeded = 2
	stateFailed    = 3
)

func readJournal(path string) (journal, error) {
	data, err := readFile(path)
	if err != nil {
		return journal{}, err
	}
	if len(data) < 16 || string(data[:4]) != "HRBR" || binary.LittleEndian.Uint16(data[4:]) != 1 {
		return journal{}, errors.New("not a version 1 journal")
	}
	if count := uint64(binary.LittleEndian.Uint32(data[8:])); uint64(len(data)) != 16+16*count {
		return journal{}, errors.New("journal cut short")
	}
	j := journal{tracked: binary.LittleEndian.Uint32(data[12:])}
	for rec := data[16:]; len(rec) >= 16; rec = rec[16:] {
		j.records = append(j.records, record{binary.LittleEndian.Uint32(rec), rec[4]})
	}
	return j, nil
}

type questLog struct {
	Active    []quest `json:"active"`
	Succeeded []quest `json:"succeeded"`
	Failed    []quest `json:"failed"`
}

type quest struct {
	Path       string      `json:"path"`
	Title      string      `json:"title"`
	Type       string      `json:"type"`
	Tracked    bool        `json:"tracked,omitempty"`
	Objectives []objective `json:"objectives,omitempty"`
}

type objective struct {
	Text     string `json:"text"`
	Optional bool   `json:"optional,omitempty"`
	Counter  int    `json:"counter,omitempty"`
	Tracked  bool   `json:"tracked,omitempty"`
}

// buildLog lists the quests in journal order. A record the names do not know, or a quest they
// do not title, is left out: it belongs to a mod that is not installed or could not be read.
func buildLog(j journal, n *names) questLog {
	ql := questLog{Active: []quest{}, Succeeded: []quest{}, Failed: []quest{}}
	lists := map[byte]*[]quest{stateActive: &ql.Active, stateSucceeded: &ql.Succeeded, stateFailed: &ql.Failed}
	tracked, isTracked := n.Entries[j.tracked]
	trackedQuest, _, _ := strings.Cut(tracked.Path, "/")
	for _, r := range j.records {
		e, ok := n.Entries[r.hash]
		list := lists[r.state]
		if !ok || list == nil || strings.Contains(e.Path, "/") || e.Text == "" {
			continue
		}
		*list = append(*list, quest{Path: e.Path, Title: e.Text, Type: e.Type, Tracked: isTracked && e.Path == trackedQuest})
	}
	for _, r := range j.records {
		e, ok := n.Entries[r.hash]
		questPath, _, isObjective := strings.Cut(e.Path, "/")
		i := slices.IndexFunc(ql.Active, func(q quest) bool { return q.Path == questPath })
		if ok && isObjective && r.state == stateActive && i >= 0 {
			ql.Active[i].Objectives = append(ql.Active[i].Objectives, objective{e.Text, e.Optional, e.Counter, r.hash == j.tracked})
		}
	}
	return ql
}
