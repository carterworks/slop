package bigwalk

import (
	"errors"
	"fmt"
	"log"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"gbsp/core"
	"gbsp/games/big-walk/island"
	"gbsp/games/big-walk/save"
	"gbsp/games/big-walk/unity"
)

// The saves tier joins two sources: the island as the game's data describes it, read once per
// version of that data and cached with its map, and the saves, read on every request since they
// are small and change while the game runs.

type saveRef struct {
	Name string    `json:"name"`
	Time time.Time `json:"time"`
}

// The lists mirror the adapter's puzzles.json and stations.json, with what the save says added,
// so that the client draws both tiers with the same code.
type puzzle struct {
	island.Puzzle
	Solved bool `json:"solved"`
}

type station struct {
	island.Station
	Unlocked bool `json:"unlocked"`
}

type mapInfo struct {
	Version string `json:"version"`
	island.Map
}

type saved struct {
	Saves    []saveRef `json:"saves"`
	Save     *saveRef  `json:"save"`
	Puzzles  []puzzle  `json:"puzzles"`
	Stations []station `json:"stations"`
	Map      mapInfo   `json:"map"`
	// Unplaced counts puzzles the save has solved that the game's map leaves out.
	Unplaced int `json:"unplaced"`
	// Coordinates are the game's own, as its GPS device and signs show them; null when its code
	// could not be read.
	Coordinates *island.Coordinates `json:"coordinates"`
}

func newSavesReader() core.Reader {
	c := &islandCache{}
	coords := &coordinatesCache{}
	return core.Reader{
		Documents: map[string]core.Read{
			"saved": func(f core.Folders, q url.Values) (any, error) {
				doc, err := readSaved(f, q, c.get)
				if err != nil {
					return nil, err
				}
				doc.Coordinates = coords.get(f.Install)
				return doc, nil
			},
			"island-tile": func(_ core.Folders, q url.Values) (any, error) { return c.tile(q) },
		},
	}
}

func readSaved(f core.Folders, q url.Values, get func(install string) (*builtIsland, error)) (*saved, error) {
	if f.Install == "" {
		return nil, core.Unavailable("Big Walk's install folder was not found")
	}
	is, err := get(f.Install)
	if err != nil {
		return nil, err
	}
	keys := map[string]bool{}
	for _, p := range is.Puzzles {
		keys[p.Name] = true
	}
	for _, h := range is.Hidden {
		keys[h] = true
	}
	for _, s := range is.Stations {
		keys[s.Key] = true
	}
	var saves []save.Save
	if f.Profile != "" {
		var skipped int
		saves, skipped, err = save.List(filepath.Join(f.Profile, filepath.FromSlash(save.Dir)), func(k string) bool { return keys[k] })
		if err != nil {
			log.Printf("big-walk: listing the saves: %v", err)
			return nil, core.Unavailable("Big Walk's saves could not be listed")
		}
		if skipped > 0 {
			log.Printf("big-walk: %d save files could not be read", skipped)
		}
	}
	doc := saved{Saves: []saveRef{}, Map: mapInfo{Version: is.Version, Map: is.Map}}
	for _, s := range saves {
		doc.Saves = append(doc.Saves, saveRef{s.Name, s.Time})
	}
	chosen, ok := save.Newest(saves, q.Get("save"))
	if !ok && q.Get("save") != "" {
		return nil, core.NotFound("there is no save of that name")
	}
	if ok {
		doc.Save = &saveRef{chosen.Name, chosen.Time}
	}
	for _, p := range is.Puzzles {
		doc.Puzzles = append(doc.Puzzles, puzzle{p, chosen.Keys[p.Name]})
	}
	for _, h := range is.Hidden {
		if chosen.Keys[h] {
			doc.Unplaced++
		}
	}
	for _, s := range is.Stations {
		doc.Stations = append(doc.Stations, station{s, chosen.Keys[s.Key]})
	}
	return &doc, nil
}

// builtIsland is what is cached of the island: everything but the terrain, which is drawn into
// the tiles beside it.
type builtIsland struct {
	Version  string
	Puzzles  []island.Puzzle
	Hidden   []string
	Stations []island.Station
	Map      island.Map
}

const (
	// islandCacheVersion changes whenever the tiles' look or what is read changes.
	islandCacheVersion = "1"
	// The sea is at the world's zero: the coast drawn there is where the live tier's own render,
	// taken by a camera in the game, draws it.
	seaLevel = 0
	// recheck is how long the island's files are trusted unchanged, so a request does not stat
	// them each time.
	recheck = 5 * time.Second
	// retryAfterFailure is how long a failed read is returned before the data is read again. Data
	// the reader does not know is not read again until its files change.
	retryAfterFailure = 30 * time.Second
)

var versionPattern = regexp.MustCompile(`^[0-9a-f]{16}$`)

// islandCache reads the island and draws its map in the background, once per version of the
// game's data.
type islandCache struct {
	mu            sync.Mutex
	root          string
	current       *builtIsland
	key           string
	checkedAt     time.Time
	running       bool
	progress      atomic.Uint64
	failed        error
	failedKey     string
	failedAt      time.Time
	failedForGood bool
}

func (c *islandCache) get(install string) (*builtIsland, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.rootDir() == "" {
		return nil, core.Unavailable("GBSP has no folder to keep Big Walk's map in")
	}
	if c.current != nil && time.Since(c.checkedAt) < recheck {
		return c.current, nil
	}
	key, err := islandKey(install)
	if errors.Is(err, island.ErrNotFound) || errors.Is(err, os.ErrNotExist) {
		return nil, core.Unavailable("Big Walk's game data was not found in its install folder")
	}
	if err != nil {
		log.Printf("big-walk: reading the game data's files: %v", err)
		return nil, core.Unavailable("Big Walk's game data could not be read")
	}
	c.checkedAt = time.Now()
	if c.current != nil && c.key == key {
		return c.current, nil
	}
	var cached builtIsland
	if core.ReadCache(filepath.Join(c.root, key[:16], "island.gob"), key, &cached) {
		c.current, c.key = &cached, key
		return c.current, nil
	}
	if c.failedKey == key && (c.failedForGood || time.Since(c.failedAt) < retryAfterFailure) {
		return nil, c.failed
	}
	if !c.running {
		c.running = true
		c.progress.Store(0)
		go c.build(install, key)
	}
	// An island of other files is not served while this one is read: after a game update its
	// puzzles may not be the game's.
	return nil, core.Building(float64(c.progress.Load()) / 1000)
}

func islandKey(install string) (string, error) {
	bundle, metadata, err := island.Files(install)
	if err != nil {
		return "", err
	}
	return core.Fingerprint(map[string]string{"bundle": bundle, "metadata": metadata},
		islandCacheVersion, core.ShapeOf(reflect.TypeFor[builtIsland]()))
}

func (c *islandCache) build(install, key string) {
	dir := filepath.Join(c.root, key[:16])
	b, err := c.drawSafely(install, key, dir)
	c.mu.Lock()
	defer c.mu.Unlock()
	c.running = false
	if err != nil {
		log.Printf("big-walk: reading the island from the game's data: %v", err)
		c.failed, c.failedKey, c.failedAt = core.Unavailable("Big Walk's game data could not be read"), key, time.Now()
		c.failedForGood = errors.Is(err, unity.ErrFormat)
		if c.failedForGood {
			c.failed = core.Unavailable("Big Walk's game data is laid out in a way GBSP does not know: the game may have been updated")
		}
		return
	}
	previous := c.key
	c.current, c.key, c.checkedAt = b, key, time.Now()
	entries, _ := os.ReadDir(c.root)
	for _, e := range entries {
		if e.Name() != key[:16] && (previous == "" || e.Name() != previous[:16]) {
			os.RemoveAll(filepath.Join(c.root, e.Name()))
		}
	}
}

// drawSafely runs draw in the background goroutine, where a panic would stop the hub: core
// recovers only inside a Read.
func (c *islandCache) drawSafely(install, key, dir string) (b *builtIsland, err error) {
	defer func() {
		if r := recover(); r != nil {
			b, err = nil, fmt.Errorf("%w: panic: %v", unity.ErrFormat, r)
		}
	}()
	return c.draw(install, key, dir)
}

func (c *islandCache) draw(install, key, dir string) (*builtIsland, error) {
	is, err := island.Read(install)
	if err != nil {
		return nil, err
	}
	c.progress.Store(100)
	if err := os.RemoveAll(dir); err != nil {
		return nil, err
	}
	m, err := island.RenderTiles(filepath.Join(dir, "tiles"), is.Terrains, seaLevel, func(done float64) {
		c.progress.Store(100 + uint64(done*900))
	})
	if err != nil {
		return nil, err
	}
	b := &builtIsland{Version: key[:16], Puzzles: is.Puzzles, Hidden: is.Hidden, Stations: is.Stations, Map: m}
	return b, core.WriteCache(filepath.Join(dir, "island.gob"), key, b)
}

// tile serves one PNG tile of a map this cache drew, as {"png": base64}. It is a document and
// not core's tiles because core serves one pyramid per game, and the live tier's state files
// hold that one. Only a version whose island.gob is written, after its tiles, is served.
func (c *islandCache) tile(q url.Values) (any, error) {
	c.mu.Lock()
	root := c.rootDir()
	c.mu.Unlock()
	version := q.Get("v")
	z, errZ := strconv.Atoi(q.Get("z"))
	x, errX := strconv.Atoi(q.Get("x"))
	y, errY := strconv.Atoi(q.Get("y"))
	if root == "" || !versionPattern.MatchString(version) || errors.Join(errZ, errX, errY) != nil ||
		z < 0 || z > maxTileZoom || x < 0 || y < 0 || x >= 1<<z || y >= 1<<z {
		return nil, core.NotFound("no such tile")
	}
	dir := filepath.Join(root, version)
	if _, err := os.Stat(filepath.Join(dir, "island.gob")); err != nil {
		return nil, core.NotFound("no such map")
	}
	png, err := os.ReadFile(filepath.Join(dir, "tiles", strconv.Itoa(z), strconv.Itoa(x), strconv.Itoa(y)+".png"))
	if err != nil {
		return nil, core.NotFound("no such tile")
	}
	return struct {
		PNG []byte `json:"png"`
	}{png}, nil
}

const maxTileZoom = 8

// coordinatesCache reads the game's coordinates once per version of its code and metadata. Code
// it does not know is logged once and served as null, so the rest of the saves tier still works.
type coordinatesCache struct {
	mu        sync.Mutex
	key       string
	checkedAt time.Time
	got       *island.Coordinates
}

func (c *coordinatesCache) get(install string) *island.Coordinates {
	c.mu.Lock()
	defer c.mu.Unlock()
	if time.Since(c.checkedAt) < recheck {
		return c.got
	}
	c.checkedAt = time.Now()
	_, metadata, err := island.Files(install)
	if err != nil {
		return nil
	}
	key, err := core.Fingerprint(map[string]string{"code": filepath.Join(install, "GameAssembly.dll"), "metadata": metadata})
	if err != nil || key == c.key {
		return c.got
	}
	c.key, c.got = key, nil
	got, err := island.ReadCoordinates(install)
	if err != nil {
		log.Printf("big-walk: reading the game's coordinates from its code: %v", err)
		return nil
	}
	c.got = &got
	return c.got
}

// rootDir is the cache's folder, or "" when there is none; c.mu is held.
func (c *islandCache) rootDir() string {
	if c.root == "" {
		dir, err := core.CacheDir("big-walk")
		if err != nil {
			log.Printf("big-walk: no cache folder: %v", err)
			return ""
		}
		c.root = filepath.Join(dir, "island")
	}
	return c.root
}
