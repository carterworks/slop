package save

import (
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"time"
)

type Position struct{ X, Y, Z float64 }

type Metadata struct {
	Name              string   `json:"name"`
	TimestampString   string   `json:"timestampString"`
	PlayerPosition    Position `json:"playerPosition"`
	TrackedQuestEntry string   `json:"trackedQuestEntry"`
	TrackedQuest      string   `json:"trackedQuest"`
	MainQuest         string   `json:"mainQuest"`
	LocationName      string   `json:"locationName"`
	FinishedQuests    string   `json:"finishedQuests"`
	PlaythroughID     string   `json:"playthroughID"`
	PlayTime          float64  `json:"playTime"`
	Level             float64  `json:"level"`
	StreetCred        float64  `json:"streetCred"`
	LifePath          string   `json:"lifePath"`
	Difficulty        string   `json:"difficulty"`
	BrainGender       string   `json:"brainGender"`
	GameVersion       int      `json:"gameVersion"`
	SaveVersion       int      `json:"saveVersion"`
	BuildPatch        string   `json:"buildPatch"`
}

type Save struct {
	Metadata
	Dir string
	// Time is when sav.dat was written. The sidecar's TimestampString is the
	// game's wall clock, whose zone under Wine or Proton is not the host's.
	Time time.Time
}

type Playthrough struct {
	ID    string
	Saves []Save
}

// ReadSave reads the metadata.9.json sidecar of one save folder and the
// modification time of its sav.dat.
func ReadSave(dir string) (Save, error) {
	raw, err := os.ReadFile(filepath.Join(dir, "metadata.9.json"))
	if err != nil {
		return Save{}, err
	}
	var doc struct{ Data struct{ Metadata Metadata } }
	if err := json.Unmarshal(raw, &doc); err != nil {
		return Save{}, err
	}
	m := doc.Data.Metadata
	info, err := os.Stat(filepath.Join(dir, "sav.dat"))
	if err != nil {
		return Save{}, err
	}
	return Save{Metadata: m, Dir: dir, Time: info.ModTime()}, nil
}

// Skipped is a save folder that exists but could not be read, such as one
// whose sidecar is half written.
type Skipped struct {
	Dir string
	Err error
}

// List returns the saves under root, newest first. A folder without a
// sidecar or a sav.dat is not a save (yet) and is left out silently; any
// other folder that cannot be read is returned in skipped, so that a caller
// can tell a save that vanished from one it should retry.
func List(root string) (saves []Save, skipped []Skipped, err error) {
	entries, err := os.ReadDir(root)
	if err != nil {
		return nil, nil, err
	}
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		dir := filepath.Join(root, e.Name())
		switch s, err := ReadSave(dir); {
		case err == nil:
			saves = append(saves, s)
		case !errors.Is(err, fs.ErrNotExist):
			skipped = append(skipped, Skipped{dir, err})
		}
	}
	slices.SortStableFunc(saves, newestFirst)
	return saves, skipped, nil
}

// Playthroughs groups saves by playthroughID, newest group first, each group
// newest save first, whatever order saves come in. Saves with no
// playthroughID, from before the game wrote one, share one group with an
// empty ID: nothing says which playthrough they belong to, and a group per
// save would bury the real ones.
func Playthroughs(saves []Save) []Playthrough {
	var groups []Playthrough
	index := map[string]int{}
	for _, s := range slices.SortedStableFunc(slices.Values(saves), newestFirst) {
		i, ok := index[s.PlaythroughID]
		if !ok {
			i = len(groups)
			index[s.PlaythroughID] = i
			groups = append(groups, Playthrough{ID: s.PlaythroughID})
		}
		groups[i].Saves = append(groups[i].Saves, s)
	}
	return groups
}

func newestFirst(a, b Save) int { return b.Time.Compare(a.Time) }
