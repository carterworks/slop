// Package journal builds the table that names Cyberpunk 2077's journal
// entries, the quest log among them, from the player's own game archives.
package journal

import (
	"encoding/binary"
	"errors"
	"strings"

	"gbsp/games/cyberpunk-2077/cr2w"
	"gbsp/games/cyberpunk-2077/save"
)

// Kind is an entry's class without its "gameJournal" prefix.
type Kind string

const (
	Quest     Kind = "Quest"
	Phase     Kind = "QuestPhase"
	Objective Kind = "QuestObjective"
	// Description is a paragraph of a quest's description in the journal
	// screen, under the quest or under one of its objectives.
	Description Kind = "QuestDescription"
)

// Entry is one journal entry.
type Entry struct {
	Path string
	Kind Kind
	// Parent is the save.Hash of the parent's path, or zero for a top-level
	// folder of the journal.
	Parent uint32
	// QuestType is set on quests, as the game names the quest's type.
	QuestType string
	// Text is the entry's title or, lacking one, its description: a quest's
	// name or an objective's instruction.
	Text string
	// MaleText is Text as shown to a male V, when it differs.
	MaleText string
	Optional bool
	Counter  uint32
	// Order is set on descriptions and objectives: the game shows a quest's
	// in the order a walk of the journals, parents before children, reaches
	// them.
	Order int
}

// Table maps the save.Hash of a journal path to its entry.
type Table map[uint32]Entry

var errFormat = errors.New("journal: malformed journal resource")

// maxDepth bounds how deep entries nest, because each entry's path repeats
// its ancestors' and so a chain's total size grows with the square of its
// length. Every real journal loads under it.
const maxDepth = 32

// DefaultQuestType is the first member of the game's enum of quest types, which a resource leaves
// out as it leaves out every field at its default: a quest without a type is of this one.
const DefaultQuestType = "MainQuest"

// readJournal walks a .journal resource from its root folder. Each entry's
// Text holds the unresolved localisation string.
func readJournal(data []byte) ([]Entry, error) {
	f, err := cr2w.Parse(data)
	if err != nil {
		return nil, err
	}
	if len(f.Exports) == 0 {
		return nil, errFormat
	}
	w := walker{f: f, seen: make([]bool, len(f.Exports))}
	props, _, err := f.Props(f.Exports[0].Data)
	if err != nil {
		return nil, err
	}
	root, ok := cr2w.Handle(cr2w.Get(props, "entry"))
	if !ok {
		return nil, errFormat
	}
	rootProps, err := w.props(root)
	if err != nil {
		return nil, err
	}
	// The game's own journal has a root without an id, Phantom Liberty's has
	// one, and the save hashes every path from the root's id.
	var rootID string
	if v := cr2w.Get(rootProps, "id"); v != nil {
		if rootID, err = cr2w.String(v); err != nil {
			return nil, err
		}
	}
	children, err := handles(rootProps)
	if err != nil {
		return nil, err
	}
	for _, c := range children {
		if err := w.walk(c, rootID, 1); err != nil {
			return nil, err
		}
	}
	return w.entries, nil
}

type walker struct {
	f       *cr2w.File
	seen    []bool
	entries []Entry
}

func (w *walker) props(i int) ([]cr2w.Prop, error) {
	if i < 0 || i >= len(w.f.Exports) || w.seen[i] {
		return nil, errFormat
	}
	w.seen[i] = true
	props, _, err := w.f.Props(w.f.Exports[i].Data)
	return props, err
}

func handles(props []cr2w.Prop) ([]int, error) {
	v := cr2w.Get(props, "entries")
	if v == nil {
		return nil, nil
	}
	return cr2w.Handles(v)
}

func (w *walker) walk(i int, parent string, depth int) error {
	if depth > maxDepth {
		return errFormat
	}
	props, err := w.props(i)
	if err != nil {
		return err
	}
	var id string
	if v := cr2w.Get(props, "id"); v != nil {
		if id, err = cr2w.String(v); err != nil {
			return err
		}
	}
	e := Entry{Path: id, Kind: Kind(strings.TrimPrefix(w.f.Exports[i].Class, "gameJournal"))}
	if parent != "" {
		e.Path = parent + "/" + id
	}
	if depth > 1 {
		e.Parent = save.Hash(parent)
	}
	for _, name := range []string{"description", "title"} {
		if v := cr2w.Get(props, name); v != nil {
			if e.Text, err = cr2w.LocalizationString(v); err != nil {
				return err
			}
		}
	}
	if e.Kind == Quest {
		e.QuestType = DefaultQuestType
		if v := cr2w.Get(props, "type"); v != nil {
			if e.QuestType, err = w.f.Name(v); err != nil {
				return err
			}
		}
	}
	if v := cr2w.Get(props, "optional"); len(v) > 0 {
		e.Optional = v[0] != 0
	}
	if v := cr2w.Get(props, "counter"); len(v) >= 4 {
		e.Counter = binary.LittleEndian.Uint32(v)
	}
	w.entries = append(w.entries, e)

	children, err := handles(props)
	if err != nil {
		return err
	}
	for _, c := range children {
		if err := w.walk(c, e.Path, depth+1); err != nil {
			return err
		}
	}
	return nil
}
