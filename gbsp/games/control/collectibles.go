package control

import (
	"bytes"
	"cmp"
	"encoding/binary"
	"errors"
	"fmt"
	"log"
	"maps"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf16"

	"gbsp/core"
)

// The game's table of collectibles lists every one by the id a save records it under when found,
// with text keys for its category (a tab of the game's Collectibles screen), its group within that
// and its title; the language pack's string table gives the text. Checked against the game: the
// ids one save had found fell into the categories exactly as many times as that screen counts.
const (
	narrativeFile    = "cid_narrative_obj.bin"
	stringsFile      = "string_table.bin"
	narrativeVersion = 19
	// language is the only one read: the game's choice is in preferences_data, whose layout
	// is not known. The other language packs hold string tables too.
	language = "en"
)

var errTable = errors.New("not a collectibles table this reader knows")

type record struct {
	id                   uint64
	category, group, key string
}

// parseNarrative finds the record for each of the table's ids, in the same order, by the 8-byte tag
// every record starts with. Exactly one tag per id must be found.
func parseNarrative(b []byte) ([]record, error) {
	r := reader{b: b}
	if r.u32() != narrativeVersion {
		return nil, errTable
	}
	r.skip(4)
	// Each id has a record of at least a tag, two words and three one-letter keys.
	n := r.count(8 + 8 + 8 + 3*5)
	if r.u32() != 0 {
		return nil, errTable
	}
	records := make([]record, n)
	seen := map[uint64]bool{}
	for i := range records {
		records[i].id = r.u64()
		if seen[records[i].id] {
			return nil, fmt.Errorf("%w: an id is listed twice", errTable)
		}
		seen[records[i].id] = true
	}
	r.skip(12)
	tag := r.bytes(8)
	if r.err != nil || n == 0 {
		return nil, errTable
	}
	at := r.off - 8
	for i := range records {
		next := bytes.Index(b[at:], tag)
		if next < 0 {
			return nil, fmt.Errorf("%w: fewer records than ids", errTable)
		}
		rec := reader{b: b, off: at + next + 16}
		keys := [3][]byte{rec.str(), rec.str(), rec.str()}
		for _, k := range keys {
			if !isName(k) {
				return nil, fmt.Errorf("%w: a record without its keys", errTable)
			}
		}
		records[i].category, records[i].group, records[i].key = string(keys[0]), string(keys[1]), string(keys[2])
		at = rec.off
	}
	if bytes.Contains(b[at:], tag) {
		return nil, fmt.Errorf("%w: more records than ids", errTable)
	}
	return records, nil
}

func parseStrings(b []byte, wanted map[string]bool) (map[string]string, error) {
	r := reader{b: b}
	r.skip(12)
	texts := map[string]string{}
	for r.err == nil && r.off < len(b) {
		key := r.str()
		raw := r.bytes(r.count(2) * 2)
		if r.err != nil || !wanted[string(key)] {
			continue
		}
		units := make([]uint16, len(raw)/2)
		for i := range units {
			units[i] = binary.LittleEndian.Uint16(raw[2*i:])
		}
		texts[string(key)] = string(utf16.Decode(units))
	}
	if r.err != nil {
		return nil, fmt.Errorf("%w: string table", errTable)
	}
	return texts, nil
}

type collectible struct {
	category, group, title string
}

type table struct {
	order []uint64
	byID  map[uint64]collectible
}

func loadTable(install string) (table, error) {
	raw, err := readPacked(install, narrativeFile, allPacks)
	if err != nil {
		return table{}, err
	}
	records, err := parseNarrative(raw)
	if err != nil {
		return table{}, err
	}
	raw, err = readPacked(install, stringsFile, func(pack string) bool { return strings.HasSuffix(pack, "-"+language) })
	if err != nil {
		return table{}, err
	}
	wanted := map[string]bool{}
	for _, r := range records {
		wanted[r.category], wanted[r.group], wanted[r.key] = true, true, true
	}
	texts, err := parseStrings(raw, wanted)
	if err != nil {
		return table{}, err
	}
	t := table{byID: map[uint64]collectible{}}
	for _, r := range records {
		c := collectible{texts[r.category], texts[r.group], texts[r.key]}
		if c.category == "" || c.group == "" || c.title == "" {
			return table{}, fmt.Errorf("%w: the string table lacks a collectible's text", errTable)
		}
		t.order = append(t.order, r.id)
		t.byID[r.id] = c
	}
	return t, nil
}

// tables keeps the table read from the packs as they last were, and a failure to read them, until
// a pack changes.
type tables struct {
	mu      sync.Mutex
	install string
	stamps  map[string]fileStamp
	table   table
	err     error
	// misfits are the saves already logged as not fitting the table, so a poll does not log again.
	misfits map[int]time.Time
}

func (t *tables) logMisfit(sl slot) {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.misfits[sl.Slot].Equal(sl.SavedAt) {
		return
	}
	if t.misfits == nil {
		t.misfits = map[int]time.Time{}
	}
	t.misfits[sl.Slot] = sl.SavedAt
	log.Printf("control: slot %d lists a collectible twice or one the game's table does not", sl.Slot)
}

func (t *tables) get(install string) (table, error) {
	stamps := map[string]fileStamp{}
	entries, _ := os.ReadDir(filepath.Join(install, packsPath))
	for _, e := range entries {
		if info, err := e.Info(); err == nil {
			stamps[e.Name()] = stampOf(info)
		}
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.stamps == nil || t.install != install || !maps.Equal(t.stamps, stamps) {
		t.install, t.stamps = install, stamps
		t.table, t.err = loadTable(install)
		if t.err != nil {
			log.Printf("control: collectibles table: %v", t.err)
		}
	}
	return t.table, t.err
}

type group struct {
	Name    string   `json:"name"`
	Found   int      `json:"found"`
	Total   int      `json:"total"`
	Missing []string `json:"missing"`
}

type category struct {
	Name   string  `json:"name"`
	Found  int     `json:"found"`
	Total  int     `json:"total"`
	Groups []group `json:"groups"`
}

func (s *saves) collectibles(t *tables) core.Read {
	return func(f core.Folders, query url.Values) (any, error) {
		if f.Install == "" {
			return nil, core.Unavailable("Control's install folder was not found")
		}
		want := 0
		if q := query.Get("slot"); q != "" {
			n, err := strconv.Atoi(q)
			if err != nil || n < 0 {
				return nil, core.NotFound("no such save")
			}
			want = n
		}
		slots, err := s.slots(f)
		if err != nil {
			return nil, err
		}
		i := slices.IndexFunc(slots, func(sl slot) bool { return sl.Slot == want })
		if len(slots) == 0 {
			return nil, core.Unavailable("Control has no save yet")
		}
		if i < 0 {
			return nil, core.NotFound("no such save")
		}
		sl := slots[i]
		if sl.save == nil {
			return nil, core.Unavailable("this save's progress could not be read")
		}
		tab, err := t.get(f.Install)
		if err != nil {
			return nil, core.Unavailable("cannot read the game's collectibles table")
		}
		found := map[uint64]bool{}
		for _, id := range sl.save.collected {
			if _, ok := tab.byID[id]; !ok || found[id] {
				t.logMisfit(sl)
				return nil, core.Unavailable("this save does not fit the game's collectibles table")
			}
			found[id] = true
		}
		return map[string]any{
			"slot": sl.Slot, "savedAt": sl.SavedAt, "found": len(found), "total": len(tab.order),
			"categories": summarize(tab, found),
		}, nil
	}
}

func summarize(tab table, found map[uint64]bool) []category {
	groups := map[[2]string]*group{}
	for _, id := range tab.order {
		c := tab.byID[id]
		g := groups[[2]string{c.category, c.group}]
		if g == nil {
			g = &group{Name: c.group, Missing: []string{}}
			groups[[2]string{c.category, c.group}] = g
		}
		g.Total++
		if found[id] {
			g.Found++
		} else {
			g.Missing = append(g.Missing, c.title)
		}
	}
	byName := map[string]*category{}
	for k, g := range groups {
		slices.Sort(g.Missing)
		c := byName[k[0]]
		if c == nil {
			c = &category{Name: k[0]}
			byName[k[0]] = c
		}
		c.Found += g.Found
		c.Total += g.Total
		c.Groups = append(c.Groups, *g)
	}
	out := []category{}
	for _, c := range byName {
		slices.SortFunc(c.Groups, func(a, b group) int { return cmp.Compare(a.Name, b.Name) })
		out = append(out, *c)
	}
	slices.SortFunc(out, func(a, b category) int { return cmp.Compare(a.Name, b.Name) })
	return out
}
