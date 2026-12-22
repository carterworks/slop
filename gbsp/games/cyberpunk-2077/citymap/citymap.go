// Package citymap draws a top-down map of the game's city from the world map
// in the player's own archives, as PNG tiles cached on their machine.
//
// The game plugin's reader calls Get on every request. Get never waits: it
// returns the map, or ErrBuilding while the first one is built in the
// background (Building reports its progress), or the reason the build failed.
// While a map for older archives is on disk Get keeps returning it, so a page
// never loses its map to a rebuild.
//
// A client keeps the map's Version and asks for its description again
// when tile requests fail or at the next page load. A changed Version means
// the tiles it holds are of an old map; the one before the current stays on
// disk, so tiles of a page that is mid-pan do not disappear.
package citymap

import (
	"context"
	"errors"
	"fmt"
	"log"
	"math"
	"path/filepath"
	"sync"
	"sync/atomic"
	"time"

	"gbsp/core"
	"gbsp/games/cyberpunk-2077/archive"
)

// retryAfterFailure is how long a failed build is returned to callers before
// the archives are read again.
const retryAfterFailure = 10 * time.Second

// cacheVersion changes whenever the tiles' layout does. Their colours are in
// the key already.
const cacheVersion = "1"

// ErrBuilding is what Get returns while there is no map yet.
var ErrBuilding = errors.New("citymap: the map is being built")

// Get returns at once with the map of the install if there is one, even
// when it was built from older archives, and starts a build in the
// background when the archives have no map of their own. With no map at all
// it returns ErrBuilding, or the error of the last build while that is
// remembered.
func Get(install string) (Map, error) {
	c, key, err := open(install)
	if err != nil {
		return Map{}, err
	}
	return c.get(key, readInstall(install))
}

// Building reports whether a map is being built and the share of its
// tiles done, from 0 to 1.
func Building() (progress float64, ok bool) {
	c, err := shared()
	if err != nil {
		return 0, false
	}
	return c.building()
}

func open(install string) (*cache, string, error) {
	c, err := shared()
	if err != nil {
		return nil, "", err
	}
	key, err := fingerprint(install)
	return c, key, err
}

func readInstall(install string) func() (*geometry, error) {
	return func() (*geometry, error) {
		in, err := archive.OpenInstall(install)
		if err != nil {
			return nil, err
		}
		defer in.Close()
		g, err := readGeometry(in)
		for _, s := range in.Skipped() {
			log.Printf("citymap: ignoring mod archive %s: %v", s.Path, s.Err)
		}
		return g, err
	}
}

var shared = sync.OnceValues(func() (*cache, error) {
	dir, err := core.CacheDir("cyberpunk-2077")
	if err != nil {
		return nil, err
	}
	return &cache{root: filepath.Join(dir, "citymap"), maxZoom: maxZoom, retry: retryAfterFailure}, nil
})

// cache is a folder holding built maps, and the build in progress.
type cache struct {
	root    string
	maxZoom int
	retry   time.Duration
	mu      sync.Mutex
	running *run

	failed      error
	failedKey   string
	failedUntil time.Time
}

type run struct {
	err      error
	progress atomic.Uint64
}

// poll returns the map built with key if there is one. Otherwise it starts
// a build unless one is running or just failed, and returns the map of
// older archives if there is one, the running build, or the
// failure to report.
func (c *cache) poll(key string, read func() (*geometry, error)) (m Map, r *run, err error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	m, built, ok := readMap(c.root)
	if ok && built == key {
		return m, nil, nil
	}
	if c.running == nil && (c.failed == nil || c.failedKey != key || !time.Now().Before(c.failedUntil)) {
		c.running = &run{}
		go c.run(c.running, key, read)
	}
	if c.running == nil {
		return m, nil, c.failed
	}
	return m, c.running, nil
}

func (c *cache) get(key string, read func() (*geometry, error)) (Map, error) {
	m, r, err := c.poll(key, read)
	switch {
	case m.Version != "":
		return m, nil
	case r != nil:
		return Map{}, ErrBuilding
	}
	return Map{}, err
}

// run builds the map. A panic becomes the build's error so that waiting
// callers are released and the next call can build again.
func (c *cache) run(r *run, key string, read func() (*geometry, error)) {
	defer func() {
		if p := recover(); p != nil {
			r.err = fmt.Errorf("citymap: build panicked: %v", p)
		}
		c.mu.Lock()
		if r.err != nil && (c.failed == nil || c.failed.Error() != r.err.Error()) {
			log.Printf("citymap: build failed, any older map stays in use: %v", r.err)
		}
		c.running = nil
		c.failed, c.failedKey, c.failedUntil = r.err, key, time.Now().Add(c.retry)
		c.mu.Unlock()
	}()
	g, err := read()
	if err != nil {
		r.err = err
		return
	}
	_, r.err = build(context.Background(), g, c.root, key, c.maxZoom, func(done, total int) {
		r.progress.Store(math.Float64bits(float64(done) / float64(total)))
	})
}

func (c *cache) building() (float64, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.running == nil {
		return 0, false
	}
	return math.Float64frombits(c.running.progress.Load()), true
}

// fingerprint avoids hashing gigabytes of archives: a game update or a mod
// changes the size or modification time of one.
func fingerprint(install string) (string, error) {
	paths, err := archive.Paths(install)
	if err != nil {
		return "", err
	}
	files := map[string]string{}
	for _, p := range paths {
		files[p] = p
	}
	return core.Fingerprint(files, cacheVersion, fmt.Sprint(background, palette), install)
}
