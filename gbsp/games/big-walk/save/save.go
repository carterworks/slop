// Package save reads Big Walk's saves: JSON files, one per save slot, each with a .bak copy
// beside it. A save holds a multiplayer password and players' platform ids; neither is read into
// a struct here. Of the save's entries only the keys a caller asks for are kept.
package save

import (
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

// Dir is where the saves are under the profile folder.
const Dir = "AppData/LocalLow/House House/Big Walk/user_data/save_games"

// maxSize is far above any save seen, and keeps a damaged or unrelated file from being read
// whole.
const maxSize = 16 << 20

var ErrUnreadable = errors.New("save: not a Big Walk save")

// Save is what one save says about the world, as of Time, when the game last wrote it.
type Save struct {
	Name string
	Time time.Time
	// Keys are the entries' keys that were asked for.
	Keys map[string]bool
}

// Parse reads a save's name and those of its entries' keys that wanted accepts.
func Parse(r io.Reader, wanted func(key string) bool) (Save, error) {
	var file struct {
		SlotName *string `json:"slotName"`
		Entries  *[]struct {
			Key *string `json:"key"`
		} `json:"entries"`
	}
	data, err := io.ReadAll(io.LimitReader(r, maxSize+1))
	if err != nil {
		return Save{}, err
	}
	if len(data) > maxSize || json.Unmarshal(data, &file) != nil || file.SlotName == nil || file.Entries == nil {
		return Save{}, ErrUnreadable
	}
	s := Save{Name: *file.SlotName, Keys: map[string]bool{}}
	for _, e := range *file.Entries {
		if e.Key == nil {
			return Save{}, ErrUnreadable
		}
		if wanted(*e.Key) {
			s.Keys[*e.Key] = true
		}
	}
	return s, nil
}

// List reads every save in dir, newest first. A save whose file does not parse, as when the
// game is writing it, is read from its .bak copy instead, and is skipped when neither parses.
// Two saves with one name keep only the newer. Skipped files are only counted: a save's file
// name can hold a platform id.
func List(dir string, wanted func(key string) bool) (saves []Save, skipped int, err error) {
	entries, err := os.ReadDir(dir)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, 0, nil
	}
	if err != nil {
		return nil, 0, err
	}
	for _, e := range entries {
		if !strings.HasPrefix(e.Name(), "save_") || !strings.HasSuffix(e.Name(), ".sav") {
			continue
		}
		file := filepath.Join(dir, e.Name())
		s, err := readFile(file, wanted)
		if err != nil {
			s, err = readFile(file+".bak", wanted)
		}
		if err != nil {
			skipped++
			continue
		}
		saves = append(saves, s)
	}
	slices.SortStableFunc(saves, func(a, b Save) int { return b.Time.Compare(a.Time) })
	seen := map[string]bool{}
	return slices.DeleteFunc(saves, func(s Save) bool {
		dup := seen[s.Name]
		seen[s.Name] = true
		return dup
	}), skipped, nil
}

func readFile(path string, wanted func(string) bool) (Save, error) {
	f, err := os.Open(path)
	if err != nil {
		return Save{}, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return Save{}, err
	}
	s, err := Parse(f, wanted)
	s.Time = info.ModTime()
	return s, err
}

// Newest returns the save with that name, or the newest when name is "".
func Newest(saves []Save, name string) (Save, bool) {
	i := slices.IndexFunc(saves, func(s Save) bool { return name == "" || s.Name == name })
	if i < 0 {
		return Save{}, false
	}
	return saves[i], true
}
