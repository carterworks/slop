// Package island reads what Big Walk's world holds from the game's own data, with nothing
// installed: the gourd puzzles and where they are, the radio stations, and the terrain. The
// adapter reads the same things from the running game; this reads them from the bundle the game
// loads them from, and names them with the IL2CPP metadata beside it.
package island

import (
	"encoding/binary"
	"errors"
	"fmt"
	"maps"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	"gbsp/games/big-walk/unity"
)

type Puzzle struct {
	Name    string  `json:"name"`
	X       float32 `json:"x"`
	Z       float32 `json:"z"`
	Variant bool    `json:"variant"`
}

type Station struct {
	Name  string  `json:"name"`
	X     float32 `json:"x"`
	Z     float32 `json:"z"`
	Color string  `json:"color,omitempty"`
	// Key is the name the save files the station under.
	Key string `json:"-"`
}

// Terrain is one tile of the island's ground, from its corner at X, Z.
type Terrain struct {
	X, Y, Z float32
	unity.Heightmap
}

type Island struct {
	Puzzles []Puzzle
	// Hidden are the puzzles the game's positions list holds and its in-world map leaves out.
	Hidden   []string
	Stations []Station
	Terrains []Terrain
}

// ErrNotFound is returned when the install holds no Unity data folder.
var ErrNotFound = errors.New("island: no game data in the install folder")

const assembly = "Assembly-CSharp"

// Files finds the bundle and the metadata in an install folder: the bundle in the one
// <name>_Data folder that has one. It does not glob, since an install folder's path may hold
// brackets.
func Files(install string) (bundle, metadata string, err error) {
	entries, _ := os.ReadDir(install)
	var matches []string
	for _, e := range entries {
		path := filepath.Join(install, e.Name(), "data.unity3d")
		if _, err := os.Stat(path); err == nil && e.IsDir() && strings.HasSuffix(e.Name(), "_Data") {
			matches = append(matches, path)
		}
	}
	if len(matches) != 1 {
		return "", "", ErrNotFound
	}
	data := filepath.Dir(matches[0])
	return matches[0], filepath.Join(data, "il2cpp_data", "Metadata", "global-metadata.dat"), nil
}

func Read(install string) (*Island, error) {
	bundlePath, metaPath, err := Files(install)
	if err != nil {
		return nil, err
	}
	meta, err := os.ReadFile(metaPath)
	if err != nil {
		return nil, err
	}
	f, err := os.Open(bundlePath)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return nil, err
	}
	return read(f, info.Size(), meta)
}

func read(r interface {
	ReadAt([]byte, int64) (int, error)
}, size int64, metaBytes []byte) (*Island, error) {
	meta, err := unity.ParseMetadata(metaBytes)
	if err != nil {
		return nil, err
	}
	names, err := loadNames(meta)
	if err != nil {
		return nil, err
	}
	b, err := unity.OpenBundle(r, size)
	if err != nil {
		return nil, err
	}
	files, err := unity.OpenFiles(b)
	if err != nil {
		return nil, err
	}
	found, err := files.Behaviours(assembly, "GourdPositionData", "GourdMap", "BroadcastStation", "MusicSetter")
	if err != nil {
		return nil, err
	}
	byClass := map[string][]unity.FoundBehaviour{}
	for _, f := range found {
		byClass[f.Class] = append(byClass[f.Class], f)
	}
	if len(byClass["GourdMap"]) != 1 {
		return nil, fmt.Errorf("%w: %d in-world gourd maps", unity.ErrFormat, len(byClass["GourdMap"]))
	}
	gourdMap := byClass["GourdMap"][0]
	world := gourdMap.File

	island := &Island{}
	if island.Puzzles, island.Hidden, err = puzzles(files, names, gourdMap, byClass["GourdPositionData"]); err != nil {
		return nil, err
	}
	if island.Stations, err = stations(files, names, world, byClass["BroadcastStation"], byClass["MusicSetter"]); err != nil {
		return nil, err
	}
	if island.Terrains, err = terrains(files, world); err != nil {
		return nil, err
	}
	return island, nil
}

// names holds the enums the world's objects and the saves are keyed by.
type names struct {
	props   map[int32]string
	systems map[int32]string
}

// The field lists the layouts below are read by. A game update that changes one is refused,
// not read wrongly.
var layouts = map[string][]string{
	"GourdPositionData": {"gourdListings"},
	"GourdListing":      {"saveablePropName", "position", "isVariantChallenge"},
	"GourdMap":          {"refreshFlag", "positionData", "flagPrefab", "flagPrefabVariantChallenge", "gourdMapReferences", "revealSystem", "worldScaleOffset", "scale", "blacklist", "logVerbose", "initialized", "flags"},
	"MusicSetter":       {"musicGroup", "saveName", "color"},
}

func loadNames(meta *unity.Metadata) (names, error) {
	for class, want := range layouts {
		t, err := meta.Type("", class)
		if err != nil {
			return names{}, err
		}
		fields, err := meta.Fields(t)
		if err != nil {
			return names{}, err
		}
		if !slices.Equal(fields, want) {
			return names{}, fmt.Errorf("%w: %s has fields %v", unity.ErrFormat, class, fields)
		}
	}
	station, err := meta.Type("", "BroadcastStation")
	if err != nil {
		return names{}, err
	}
	if fields, err := meta.Fields(station); err != nil || len(fields) == 0 || fields[0] != "musicGroup" {
		return names{}, fmt.Errorf("%w: BroadcastStation does not start with its music group", unity.ErrFormat)
	}
	var n names
	for _, e := range []struct {
		name string
		into *map[int32]string
	}{{"SaveablePropName", &n.props}, {"SavableSystem", &n.systems}} {
		t, err := meta.Type("", e.name)
		if err != nil {
			return names{}, err
		}
		if *e.into, err = meta.Enum(t); err != nil {
			return names{}, err
		}
	}
	return n, nil
}

const listingSize = 20

// puzzles reads the positions asset the in-world map points at, minus its blacklist, in the
// asset's order, as the adapter does.
func puzzles(files *unity.Files, n names, gourdMap unity.FoundBehaviour, assets []unity.FoundBehaviour) ([]Puzzle, []string, error) {
	c := cursor{b: gourdMap.Fields}
	ref, ok := files.Resolve(gourdMap.File, c.pptr())
	var asset *unity.FoundBehaviour
	for i := range assets {
		if ok && assets[i].Ref == ref {
			asset = &assets[i]
		}
	}
	if asset == nil {
		return nil, nil, fmt.Errorf("%w: the gourd map's positions are not a positions asset", unity.ErrFormat)
	}
	blacklist, err := blacklistOf(gourdMap.Fields, n.props)
	if err != nil {
		return nil, nil, err
	}

	c = cursor{b: asset.Fields}
	count := int(c.u32())
	if c.err != nil || count < 0 || len(asset.Fields) != 4+count*listingSize {
		return nil, nil, fmt.Errorf("%w: positions asset of %d bytes", unity.ErrFormat, len(asset.Fields))
	}
	var list []Puzzle
	var hidden []string
	seen := map[string]bool{}
	for range count {
		value := int32(c.u32())
		x, _, z := c.f32(), c.f32(), c.f32()
		variant := c.u32()
		name, ok := n.props[value]
		if !ok || variant > 1 || !finite(x) || !finite(z) || seen[name] {
			return nil, nil, fmt.Errorf("%w: unreadable gourd listing", unity.ErrFormat)
		}
		seen[name] = true
		if slices.Contains(blacklist, value) {
			hidden = append(hidden, name)
			continue
		}
		list = append(list, Puzzle{Name: name, X: x, Z: z, Variant: variant == 1})
	}
	if len(list) == 0 {
		return nil, nil, fmt.Errorf("%w: no puzzles", unity.ErrFormat)
	}
	return list, hidden, nil
}

// blacklistOf reads the in-world map's blacklist from the end of its fields: it is an array of
// prop names followed only by a flag. The fields before it hold structs whose layout the
// metadata cannot give, so the array is found as the one count, counting back from the flag,
// that matches the number of prop names after it.
func blacklistOf(fields []byte, props map[int32]string) ([]int32, error) {
	end := len(fields) - 4
	if end < 4 || fields[end] > 1 || fields[end+1] != 0 || fields[end+2] != 0 || fields[end+3] != 0 {
		return nil, fmt.Errorf("%w: gourd map does not end in a flag", unity.ErrFormat)
	}
	var found []int32
	matches := 0
	// Counting back, every value read must be a prop name, so the search ends at the first that is
	// not; a blacklist cannot hold more names than there are.
	for k := 0; k <= len(props) && end-4-4*k >= 0; k++ {
		at := end - 4 - 4*k
		if binary.LittleEndian.Uint32(fields[at:]) == uint32(k) {
			matches++
			found = make([]int32, k)
			for i := range found {
				found[i] = int32(binary.LittleEndian.Uint32(fields[at+4+4*i:]))
			}
		}
		if _, ok := props[int32(binary.LittleEndian.Uint32(fields[at:]))]; !ok {
			break
		}
	}
	if matches != 1 {
		return nil, fmt.Errorf("%w: %d candidate blacklists in the gourd map", unity.ErrFormat, matches)
	}
	return found, nil
}

const musicSetterSize = 12 + 4 + 16

// stations reads each radio station in the world with the music setter of its group. A station
// counts only where that setter is on one of its own parents, the area it plays in: copies
// elsewhere share a group with one that does, and the running game does not list them.
func stations(files *unity.Files, n names, world string, broadcasts, setters []unity.FoundBehaviour) ([]Station, error) {
	type setter struct {
		group unity.Ref
		key   string
		color string
	}
	byObject := map[int64][]setter{}
	for _, s := range setters {
		if s.File != world {
			continue
		}
		c := cursor{b: s.Fields}
		group, ok := files.Resolve(s.File, c.pptr())
		value := int32(c.u32())
		r, g, b := c.f32(), c.f32(), c.f32()
		c.f32()
		key, named := n.systems[value]
		if c.err != nil || len(s.Fields) != musicSetterSize || !named || !finite(r) || !finite(g) || !finite(b) {
			return nil, fmt.Errorf("%w: unreadable music setter", unity.ErrFormat)
		}
		if ok && s.GameObject.File == 0 {
			byObject[s.GameObject.PathID] = append(byObject[s.GameObject.PathID], setter{group, key, hex(r, g, b)})
		}
	}
	var list []Station
	for _, s := range broadcasts {
		if s.File != world {
			continue
		}
		c := cursor{b: s.Fields}
		group, ok := files.Resolve(s.File, c.pptr())
		if c.err != nil || !ok {
			continue
		}
		chain, err := files.Chain(s.File, s.GameObject)
		if err != nil {
			return nil, err
		}
		var set *setter
		for _, t := range chain {
			for _, candidate := range byObject[t.GameObject.PathID] {
				if candidate.group == group && set == nil {
					set = &candidate
				}
			}
		}
		if set == nil {
			continue
		}
		p, err := unity.WorldPosition(chain)
		if err != nil {
			return nil, err
		}
		if slices.ContainsFunc(list, func(s Station) bool { return s.Key == set.key }) {
			return nil, fmt.Errorf("%w: two stations play %s", unity.ErrFormat, set.key)
		}
		prefix, err := stationPrefix(set.key, slices.Collect(maps.Values(n.systems)))
		if err != nil {
			return nil, err
		}
		list = append(list, Station{Name: Label(set.key, prefix), X: p.X, Z: p.Z, Color: set.color, Key: set.key})
	}
	if len(list) == 0 {
		return nil, fmt.Errorf("%w: no radio stations", unity.ErrFormat)
	}
	slices.SortFunc(list, func(a, b Station) int { return strings.Compare(a.Name, b.Name) })
	return list, nil
}

// stationPrefix is the longest run of whole words at the start of key that another member of its
// enum also starts with, as whole words: the family name the stations' keys share. The adapter
// has the game's own family name written in (adapter/RadioStations.cs), so the two tiers name a
// station alike only while the game keeps that name.
func stationPrefix(key string, members []string) (string, error) {
	prefix := ""
	for i := 1; i < len(key); i++ {
		if !wordStart(key, i) {
			continue
		}
		shares := func(m string) bool { return m != key && strings.HasPrefix(m, key[:i]) && wordStart(m, i) }
		if !slices.ContainsFunc(members, shares) {
			break
		}
		prefix = key[:i]
	}
	if prefix == "" {
		return "", fmt.Errorf("%w: radio station %s shares no word with another system", unity.ErrFormat, key)
	}
	return prefix, nil
}

// wordStart reports whether a word of the camel-cased name s starts at i. The capitals of an
// acronym make one word, whose last capital starts the next word only before a lower-case letter.
func wordStart(s string, i int) bool {
	upper := func(c byte) bool { return 'A' <= c && c <= 'Z' }
	lower := func(c byte) bool { return 'a' <= c && c <= 'z' }
	digit := func(c byte) bool { return '0' <= c && c <= '9' }
	if i <= 0 || i >= len(s) || !upper(s[i]) && !digit(s[i]) {
		return false
	}
	return lower(s[i-1]) || upper(s[i]) && i+1 < len(s) && lower(s[i+1])
}

var wordBreak = regexp.MustCompile("([a-z])([A-Z])")

// Label is the adapter's rule for a station's name, so that both tiers show the same one.
func Label(key, prefix string) string {
	return strings.ReplaceAll(wordBreak.ReplaceAllString(strings.TrimPrefix(key, prefix), "$1 $2"), " Fm", " FM")
}

// hex is the adapter's rule for a colour.
func hex(r, g, b float32) string {
	channel := func(v float32) int { return int(min(max(v, 0), 1) * 255) }
	return fmt.Sprintf("#%02x%02x%02x", channel(r), channel(g), channel(b))
}

const (
	classTerrain     = 218
	classTerrainData = 156
	maxTerrainData   = 64 << 20
	// maxTerrains and maxSamples are far above what the game's own island holds, and bound what
	// damaged data can make the reader hold and the map draw.
	maxTerrains = 16
	maxSamples  = 1 << 26
)

func terrains(files *unity.Files, world string) ([]Terrain, error) {
	var list []Terrain
	samples := 0
	for _, o := range files.File(world).Objects {
		if files.File(world).ClassID(o) != classTerrain {
			continue
		}
		head, err := files.File(world).Read(o, 1<<16)
		if err != nil {
			return nil, err
		}
		c := cursor{b: head}
		gameObject := c.pptr()
		c.u32()
		data, ok := files.Resolve(world, c.pptr())
		if c.err != nil || !ok {
			return nil, fmt.Errorf("%w: unreadable terrain", unity.ErrFormat)
		}
		raw, err := files.Read(data, classTerrainData, maxTerrainData)
		if err != nil {
			return nil, err
		}
		h, err := unity.ParseHeightmap(raw)
		if err != nil {
			return nil, err
		}
		chain, err := files.Chain(world, gameObject)
		if err != nil {
			return nil, err
		}
		p, err := unity.WorldPosition(chain)
		if err != nil {
			return nil, err
		}
		samples += h.Resolution * h.Resolution
		if len(list) == maxTerrains || samples > maxSamples {
			return nil, fmt.Errorf("%w: too much terrain", unity.ErrFormat)
		}
		list = append(list, Terrain{X: p.X, Y: p.Y, Z: p.Z, Heightmap: h})
	}
	if len(list) == 0 {
		return nil, fmt.Errorf("%w: no terrain", unity.ErrFormat)
	}
	return list, nil
}

func finite(f float32) bool { return !math.IsNaN(float64(f)) && !math.IsInf(float64(f), 0) }

// cursor reads little-endian fields of a MonoBehaviour and remembers the first overrun.
type cursor struct {
	b   []byte
	pos int
	err error
}

func (c *cursor) u32() uint32 {
	if c.err != nil || c.pos+4 > len(c.b) {
		c.err = unity.ErrFormat
		return 0
	}
	v := binary.LittleEndian.Uint32(c.b[c.pos:])
	c.pos += 4
	return v
}

func (c *cursor) f32() float32 { return math.Float32frombits(c.u32()) }

func (c *cursor) pptr() unity.PPtr {
	file := int32(c.u32())
	lo, hi := c.u32(), c.u32()
	return unity.PPtr{File: file, PathID: int64(uint64(hi)<<32 | uint64(lo))}
}
