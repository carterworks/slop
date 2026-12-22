// Package deeprockgalactic is the hub side of the Deep Rock Galactic game plugin. It has no
// adapter: its sources are the player's save, which the game keeps under its install folder, and
// the game's own packages, which name what the save holds.
package deeprockgalactic

import (
	"embed"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"sync"
	"time"

	"gbsp/core"
	"gbsp/games/deep-rock-galactic/gamedata"
	"gbsp/games/deep-rock-galactic/save"
)

// client/dist is build output, so a fresh clone holds only its tracked .gitignore (hence all:).
//
//go:embed all:client/dist
var embedded embed.FS

var Game = core.Game{
	ID:        id,
	Name:      "Deep Rock Galactic",
	Launchers: core.Launchers{Steam: 548430},
	Client:    core.BuiltClient(embedded),
	NewReader: func() core.Reader { return newReader(gamedata.Load) },
	Tiers:     core.Tiers{Saves: "Season challenges, class levels, the season and your stock."},
	Owner:     "Carter McBride",
	Checked:   core.Checked{Date: "2026-11-19", Build: "Steam build 26107973"},
}

const id = "deep-rock-galactic"

// cacheVersion changes when what Load makes from the same packages changes.
const cacheVersion = "1"

// loadRetry is how long a failed read of the game's data is remembered, so that every poll does
// not read the packages again.
var loadRetry = time.Minute

type loadFunc func(paks []string, progress func(float64)) (gamedata.Data, error)

type plugin struct {
	load loadFunc

	mu        sync.Mutex
	data      *gamedata.Data
	key       string
	building  bool
	progress  float64
	failedKey string
	failedAt  time.Time

	savesMu sync.Mutex
	// lastGood is the last save that parsed, kept for while the game is writing the next.
	lastGood     save.Progress
	lastGoodFile string
	lastGoodTime time.Time
}

func newReader(load loadFunc) core.Reader {
	p := &plugin{load: load}
	return core.Reader{Documents: map[string]core.Read{"progress": p.progressDocument}}
}

// gameData returns the game's data for this install, reading it in the background the first
// time and after a game update, and from the cache otherwise.
func (p *plugin) gameData(install string) (gamedata.Data, error) {
	paks, err := gamedata.Paks(install)
	if err != nil {
		return gamedata.Data{}, core.Unavailable("the game's packages were not found in its install folder")
	}
	files := map[string]string{}
	for _, pak := range paks {
		files[filepath.Base(pak)] = pak
	}
	key, err := core.Fingerprint(files, cacheVersion, core.ShapeOf(reflect.TypeFor[gamedata.Data]()))
	if err != nil {
		return gamedata.Data{}, core.Unavailable("the game's packages cannot be read right now")
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	switch {
	case p.data != nil && p.key == key:
		return *p.data, nil
	case p.building:
		return gamedata.Data{}, core.Building(p.progress)
	case p.failedKey == key && time.Since(p.failedAt) < loadRetry:
		return gamedata.Data{}, core.Unavailable("the game's data could not be read")
	}
	cache := cacheFile()
	var d gamedata.Data
	if cache != "" && core.ReadCache(cache, key, &d) {
		p.data, p.key = &d, key
		return d, nil
	}
	p.building, p.progress = true, 0
	go p.build(paks, key, cache)
	return gamedata.Data{}, core.Building(0)
}

func (p *plugin) build(paks []string, key, cache string) {
	d, err := p.loadSafely(paks)
	if err == nil && cache != "" {
		if err := core.WriteCache(cache, key, d); err != nil {
			log.Printf("deep-rock-galactic: cache: %v", err)
		}
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	p.building = false
	if err != nil {
		log.Printf("deep-rock-galactic: game data: %v", err)
		p.failedKey, p.failedAt = key, time.Now()
		return
	}
	p.data, p.key = &d, key
}

// loadSafely turns a panic into a failure: the read runs outside core's handlers, so a panic
// there would end the whole hub.
func (p *plugin) loadSafely(paks []string) (d gamedata.Data, err error) {
	defer func() {
		if r := recover(); r != nil {
			err = fmt.Errorf("panic: %v", r)
		}
	}()
	return p.load(paks, func(f float64) {
		p.mu.Lock()
		p.progress = f
		p.mu.Unlock()
	})
}

func cacheFile() string {
	dir, err := core.CacheDir(id)
	if err != nil {
		return ""
	}
	return filepath.Join(dir, "gamedata.gob")
}

// newestSave is the player save written last; there is one per account. Its name holds the
// account's Steam id, so it is never logged or served.
func newestSave(install string) (string, time.Time, error) {
	files, _ := filepath.Glob(filepath.Join(install, "*", "Saved", "SaveGames", "*_Player.sav"))
	var newest string
	var at time.Time
	for _, f := range files {
		info, err := os.Stat(f)
		if err == nil && info.Mode().IsRegular() && info.ModTime().After(at) {
			newest, at = f, info.ModTime()
		}
	}
	if newest == "" {
		return "", time.Time{}, fs.ErrNotExist
	}
	return newest, at, nil
}

// readSave reads the newest save, and while the game is writing it serves the last that parsed.
func (p *plugin) readSave(install string) (save.Progress, time.Time, error) {
	file, at, err := newestSave(install)
	if err != nil {
		return save.Progress{}, time.Time{}, core.Unavailable("no save was found: play the game once")
	}
	p.savesMu.Lock()
	defer p.savesMu.Unlock()
	if file == p.lastGoodFile && at.Equal(p.lastGoodTime) {
		return p.lastGood, at, nil
	}
	b, err := os.ReadFile(file)
	if err != nil {
		// The error names the file, whose name holds the account's Steam id.
		log.Printf("deep-rock-galactic: the newest save cannot be opened")
		return p.lastWhileWriting(file, at)
	}
	progress, err := save.Parse(b)
	if errors.Is(err, save.ErrNotASave) {
		return save.Progress{}, time.Time{}, core.Unavailable("the save is not one this version of GBSP can read")
	}
	if err != nil {
		log.Printf("deep-rock-galactic: the newest save cannot be read: %v", err)
		return p.lastWhileWriting(file, at)
	}
	p.lastGood, p.lastGoodFile, p.lastGoodTime = progress, file, at
	return progress, at, nil
}

func (p *plugin) progressDocument(f core.Folders, _ url.Values) (any, error) {
	if f.Install == "" {
		return nil, core.Unavailable("the game's install folder was not found")
	}
	progress, at, err := p.readSave(f.Install)
	if err != nil {
		return nil, err
	}
	data, err := p.gameData(f.Install)
	if err != nil {
		return nil, err
	}
	return document(progress, data, at), nil
}

// writeGrace is how long after a save changes the last one read stands in for it: long enough for
// the game to finish writing it, short enough that a save this reader cannot read is reported.
var writeGrace = 30 * time.Second

func (p *plugin) lastWhileWriting(file string, at time.Time) (save.Progress, time.Time, error) {
	if p.lastGoodFile == file && time.Since(at) < writeGrace {
		return p.lastGood, p.lastGoodTime, nil
	}
	return save.Progress{}, time.Time{}, core.Unavailable("the save cannot be read")
}
