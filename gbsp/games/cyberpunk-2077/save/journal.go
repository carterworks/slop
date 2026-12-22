package save

import (
	"encoding/binary"
	"fmt"
	"os"
	"path/filepath"
)

type State uint32

const (
	Inactive State = iota + 1
	Active
	Succeeded
	Failed
)

func (s State) String() string {
	switch s {
	case Inactive:
		return "Inactive"
	case Active:
		return "Active"
	case Succeeded:
		return "Succeeded"
	case Failed:
		return "Failed"
	}
	return fmt.Sprintf("State(%d)", uint32(s))
}

type Entry struct {
	Hash      uint32
	State     State
	Timestamp uint32
}

type Journal struct {
	Entries []Entry
	Tracked uint32
}

const recordSize = 15

// ParseJournal reads the quest journal out of the bytes of a sav.dat.
func ParseJournal(data []byte) (Journal, error) {
	a, err := openArchive(data)
	if err != nil {
		return Journal{}, err
	}
	b, err := a.node("JournalManager")
	if err != nil {
		return Journal{}, err
	}
	if len(b) < 8 {
		return Journal{}, errFormat
	}
	count := uint64(binary.LittleEndian.Uint32(b[4:]))
	if 12+recordSize*count > uint64(len(b)) {
		return Journal{}, errFormat
	}
	j := Journal{Entries: make([]Entry, count)}
	for i := range j.Entries {
		rec := b[8+recordSize*i:]
		j.Entries[i] = Entry{
			Hash:      binary.LittleEndian.Uint32(rec),
			State:     State(binary.LittleEndian.Uint32(rec[4:])),
			Timestamp: binary.LittleEndian.Uint32(rec[8:]),
		}
	}
	j.Tracked = binary.LittleEndian.Uint32(b[8+recordSize*count:])
	return j, nil
}

func (s Save) Journal() (Journal, error) {
	data, err := os.ReadFile(filepath.Join(s.Dir, "sav.dat"))
	if err != nil {
		return Journal{}, err
	}
	return ParseJournal(data)
}
