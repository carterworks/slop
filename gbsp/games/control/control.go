// Package control is the hub side of the Control game plugin. It has no adapter: its sources are
// the save folder the GOG copy keeps in the player's profile folder, and the game's own data packs
// in the install folder, which name the collectibles a save records.
//
// The game keeps one save per slot, savegame-slot-NN, split over files named by suffix: one for
// each area of the game's world the player has been to, and _persistent, _global and _meta. Slot
// 00 is what the main menu continues from. Slots 01 and up are the checkpoints the game offers to
// replay missions from, in the order its menu lists them. NOTES.md says what is known about the
// rest of the files.
package control

import (
	"embed"
	"errors"
	"io"
	"io/fs"
	"log"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"sync"
	"time"

	"gbsp/core"
)

// client/dist is build output, so a fresh clone holds only its tracked .gitignore (hence all:).
//
//go:embed all:client/dist
var embedded embed.FS

var Game = core.Game{
	ID:   "control",
	Name: "Control",
	// The Steam copy keeps its saves in Steam's own folder, which GBSP never reads; Steam finds it
	// so that the page can say so rather than that the game was not found.
	Launchers: core.Launchers{GOG: 2049187585, Steam: 870780},
	Client:    core.BuiltClient(embedded),
	NewReader: func() core.Reader {
		s := &saves{last: map[string]readFile{}, failed: map[string]fileStamp{}}
		return core.Reader{Documents: map[string]core.Read{"saves": s.read, "collectibles": s.collectibles(&tables{})}}
	},
	Tiers:   core.Tiers{Saves: "A checklist of collectibles: found, total and, if you ask, what is missing."},
	Owner:   "Carter McBride",
	Checked: core.Checked{Date: "2026-11-19", Build: "GOG 1.32"},
}

const savesPath = "Documents/My Games/Control/Saves"

var slotFile = regexp.MustCompile(`^savegame-slot-(\d{2})_([a-z]+)$`)

type slot struct {
	Slot    int       `json:"slot"`
	Kind    string    `json:"kind"`
	Mission int       `json:"mission,omitempty"`
	SavedAt time.Time `json:"savedAt"`
	// save is nil when the slot's persistent file cannot be read.
	save *persistent
}

// fileStamp tells one version of a file from the next.
type fileStamp struct {
	size     int64
	modified time.Time
}

func stampOf(info fs.FileInfo) fileStamp { return fileStamp{info.Size(), info.ModTime()} }

// readFile is the last copy of a persistent file that parsed.
type readFile struct {
	stamp fileStamp
	save  persistent
}

type saves struct {
	mu   sync.Mutex
	last map[string]readFile
	// failed holds the version of each file that last failed to parse, so that a poll does not
	// read and log it again.
	failed map[string]fileStamp
}

func (s *saves) read(f core.Folders, _ url.Values) (any, error) {
	slots, err := s.slots(f)
	if err != nil {
		return nil, err
	}
	return map[string]any{"saves": slots}, nil
}

func (s *saves) slots(f core.Folders) ([]slot, error) {
	if f.Profile == "" {
		return nil, core.Unavailable("Control's profile folder was not found")
	}
	dir := filepath.Join(f.Profile, filepath.FromSlash(savesPath))
	entries, err := os.ReadDir(dir)
	if errors.Is(err, fs.ErrNotExist) && f.Launcher == core.SteamLauncher {
		return nil, core.Unavailable("the Steam copy of Control keeps its saves in Steam's own folder, which GBSP does not read")
	}
	if errors.Is(err, fs.ErrNotExist) {
		return nil, core.Unavailable("Control's saves folder was not found yet")
	}
	if err != nil {
		log.Printf("control: saves: %v", err)
		return nil, core.Unavailable("cannot read the saves folder")
	}
	slots := map[int]*slot{}
	for _, e := range entries {
		m := slotFile.FindStringSubmatch(e.Name())
		info, err := e.Info()
		if m == nil || err != nil || !info.Mode().IsRegular() {
			continue
		}
		n, _ := strconv.Atoi(m[1])
		sl := slots[n]
		if sl == nil {
			sl = &slot{Slot: n, Kind: "continue"}
			if n > 0 {
				sl.Kind, sl.Mission = "mission", n
			}
			slots[n] = sl
		}
		if t := info.ModTime().UTC(); t.After(sl.SavedAt) {
			sl.SavedAt = t
		}
		if m[2] != "persistent" {
			continue
		}
		sl.save = s.progress(filepath.Join(dir, e.Name()), info)
	}
	out := []slot{}
	for _, sl := range slots {
		out = append(out, *sl)
	}
	slices.SortFunc(out, func(a, b slot) int { return a.Slot - b.Slot })
	return out, nil
}

// writing is how long after its last change a file that does not parse is taken to be one the game
// is still writing: until then the last copy of it that parsed stands in for it. Past that, it is
// a layout this reader does not know, and stale numbers would be a wrong answer.
const writing = 10 * time.Second

// progress reads a persistent file; nil when it cannot be read and no earlier copy may stand in.
func (s *saves) progress(path string, info fs.FileInfo) *persistent {
	stamp := stampOf(info)
	s.mu.Lock()
	last, seen := s.last[path]
	failed := s.failed[path] == stamp
	s.mu.Unlock()
	if seen && last.stamp == stamp {
		return &last.save
	}
	beingWritten := time.Since(info.ModTime()) < writing
	if failed && !beingWritten {
		return nil
	}
	p, err := readProgress(path)
	s.mu.Lock()
	defer s.mu.Unlock()
	switch {
	case err == nil:
		s.last[path] = readFile{stamp: stamp, save: p}
		return &p
	case beingWritten:
		if seen {
			return &last.save
		}
	case errors.Is(err, errUnknown):
		log.Printf("control: %s: %v", filepath.Base(path), err)
		s.failed[path] = stamp
	default:
		log.Printf("control: %s: %v", filepath.Base(path), err)
	}
	return nil
}

func readProgress(path string) (persistent, error) {
	f, err := os.Open(path)
	if err != nil {
		return persistent{}, err
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, maxFileSize+1))
	if err != nil {
		return persistent{}, err
	}
	return parseProgress(b)
}
