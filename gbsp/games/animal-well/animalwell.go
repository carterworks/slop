// Package animalwell is the hub side of the Animal Well game plugin. It has no adapter: its one
// source is the save file the game keeps in the player's profile folder, which holds all three
// slots, so the hub knows each slot as of its last save at a telephone.
package animalwell

import (
	"embed"
	"encoding/base64"
	"errors"
	"io"
	"io/fs"
	"log"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"time"

	"gbsp/core"
	"gbsp/games/animal-well/save"
)

// client/dist is build output, so a fresh clone holds only its tracked .gitignore (hence all:).
//
//go:embed all:client/dist
var embedded embed.FS

var Game = core.Game{
	ID:        "animal-well",
	Name:      "Animal Well",
	Launchers: core.Launchers{Steam: 813230},
	Client:    core.BuiltClient(embedded),
	NewReader: func() core.Reader {
		p := &plugin{}
		return core.Reader{Documents: map[string]core.Read{"slots": p.slots, "map": p.mapOf}}
	},
	Tiers:   core.Tiers{Saves: "The map you have seen, with your own stamps and pencil marks, as of the last telephone save."},
	Owner:   "Carter McBride",
	Checked: core.Checked{Date: "2026-11-19", Build: "Steam build 16245418"},
}

const savePath = "AppData/LocalLow/Billy Basso/Animal Well/AnimalWell.sav"

type plugin struct {
	mu sync.Mutex
	// The last file that parsed, kept while the game rewrites it.
	path    string
	modTime time.Time
	size    int64
	file    save.File
	// The last file that did not parse, so that each poll does not log it again.
	failedPath    string
	failedModTime time.Time
}

// settled is how long a file that does not parse must stay unchanged before it is taken to be
// unreadable rather than half-written, and the last good copy is no longer served for it.
const settled = 5 * time.Second

var errChanged = errors.New("the save changed while it was read")

func (p *plugin) load(f core.Folders) (save.File, time.Time, error) {
	if f.Profile == "" {
		return save.File{}, time.Time{}, core.Unavailable("the game's profile folder was not found")
	}
	path := filepath.Join(f.Profile, filepath.FromSlash(savePath))
	// Held from the first look at the file, so that a request that read it earlier cannot replace a
	// newer copy with its own.
	p.mu.Lock()
	defer p.mu.Unlock()
	file, err := os.Open(path)
	if errors.Is(err, fs.ErrNotExist) {
		return save.File{}, time.Time{}, core.Unavailable("Animal Well has not saved yet")
	}
	if err != nil {
		log.Printf("animal-well: %v", err)
		return save.File{}, time.Time{}, core.Unavailable("the save cannot be opened")
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		log.Printf("animal-well: %v", err)
		return save.File{}, time.Time{}, core.Unavailable("the save cannot be opened")
	}
	if path == p.path && info.ModTime().Equal(p.modTime) && info.Size() == p.size {
		return p.file, p.modTime, nil
	}

	b, err := io.ReadAll(io.LimitReader(file, save.Size+1))
	if err == nil {
		// The one-byte checksum lets through some files cut short while the game writes them.
		if after, statErr := file.Stat(); statErr != nil || !after.ModTime().Equal(info.ModTime()) || after.Size() != info.Size() {
			err = errChanged
		}
	}
	var parsed save.File
	if err == nil {
		if parsed, err = save.Parse(b); err == nil {
			p.path, p.modTime, p.size, p.file = path, info.ModTime(), info.Size(), parsed
			return parsed, p.modTime, nil
		}
	}
	isSettled := time.Since(info.ModTime()) > settled
	if path == p.path && !isSettled {
		return p.file, p.modTime, nil
	}
	if path != p.failedPath || !info.ModTime().Equal(p.failedModTime) {
		p.failedPath, p.failedModTime = path, info.ModTime()
		log.Printf("animal-well: %v", err)
	}
	switch {
	case !isSettled && (errors.Is(err, save.ErrDamaged) || errors.Is(err, errChanged) || errors.Is(err, save.ErrUnknown)):
		return save.File{}, time.Time{}, core.Unavailable("the game is writing its save; try again in a moment")
	case errors.Is(err, save.ErrDamaged):
		return save.File{}, time.Time{}, core.Unavailable("the save's checksum does not match, so GBSP does not trust it")
	case errors.Is(err, save.ErrUnknown):
		return save.File{}, time.Time{}, core.Unavailable("the save cannot be read: it may be from a version of Animal Well that GBSP does not know")
	}
	return save.File{}, time.Time{}, core.Unavailable("the save cannot be read")
}

type slot struct {
	Slot  int  `json:"slot"`
	Empty bool `json:"empty"`
	*summary
}

type summary struct {
	SavedAt      string  `json:"savedAt"`
	PlayTime     int     `json:"playTime"`
	TotalTime    int     `json:"totalTime"`
	Steps        int     `json:"steps"`
	Deaths       int     `json:"deaths"`
	Hits         int     `json:"hits"`
	Eggs         []bool  `json:"eggs"`
	Flames       [4]bool `json:"flames"`
	Tools        int     `json:"tools"`
	Items        int     `json:"items"`
	Matches      int     `json:"matches"`
	Firecrackers int     `json:"firecrackers"`
	Keys         int     `json:"keys"`
	Bunnies      int     `json:"bunnies"`
}

func (p *plugin) slots(f core.Folders, _ url.Values) (any, error) {
	file, modTime, err := p.load(f)
	if err != nil {
		return nil, err
	}
	slots := make([]slot, len(file.Slots))
	for i, s := range file.Slots {
		slots[i] = slot{Slot: i + 1, Empty: s.Empty}
		if !s.Empty {
			slots[i].summary = &summary{
				SavedAt: s.SavedAt, PlayTime: s.PlaySeconds, TotalTime: s.TotalSeconds, Steps: s.Steps, Deaths: s.Deaths,
				Hits: s.Hits, Eggs: s.Eggs, Flames: s.Flames, Tools: s.Tools, Items: s.Items, Matches: s.Matches,
				Firecrackers: s.Firecrackers, Keys: s.Keys, Bunnies: s.Bunnies,
			}
		}
	}
	return map[string]any{"fileTime": modTime.UTC(), "lastPlayed": file.LastPlayed, "slots": slots}, nil
}

func (p *plugin) mapOf(f core.Folders, q url.Values) (any, error) {
	n, err := strconv.Atoi(q.Get("slot"))
	if err != nil || n < 1 || n > len(save.File{}.Slots) {
		return nil, core.NotFound("no such slot")
	}
	file, _, err := p.load(f)
	if err != nil {
		return nil, err
	}
	s := file.Slots[n-1]
	if s.Empty {
		return nil, core.NotFound("this slot is empty")
	}
	return map[string]any{
		"slot": n, "width": save.MapWidth, "height": save.MapHeight, "roomWidth": save.RoomWidth, "roomHeight": save.RoomHeight,
		"revealed": base64.StdEncoding.EncodeToString(s.Revealed), "saveRoom": s.SaveRoom,
		"pencil": base64.StdEncoding.EncodeToString(s.Pencil), "stamps": s.Stamps,
	}, nil
}
