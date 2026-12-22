package citymap

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/draw"
	"image/png"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Map is a built map: where it sits in the world, and the folder holding
// its tiles as {z}/{x}/{y}.png, x from the west and y from the north.
type Map struct {
	Info
	Dir string `json:"-"`
}

// stored is the content of map.json: the map and the key of the archives
// it was built from.
type stored struct {
	Info
	Key string `json:"key"`
}

// build renders g into a new version folder under root, then points
// root/map.json at it and removes the versions other than it and the one
// map.json pointed at before, so that a page still showing that one keeps its
// tiles until the build after next. Until map.json is replaced, readers keep the
// previous map whole.
func build(ctx context.Context, g *geometry, root, key string, zoom int, progress func(done, total int)) (Map, error) {
	info, err := layout(g)
	if err != nil {
		return Map{}, err
	}
	info.MaxZoom = zoom
	info.Version = versionPrefix + strconv.FormatInt(time.Now().UnixNano(), 36)
	if err := os.MkdirAll(root, 0o755); err != nil {
		return Map{}, err
	}
	tmp, err := os.MkdirTemp(root, info.Version+".tmp")
	if err != nil {
		return Map{}, err
	}
	defer os.RemoveAll(tmp)
	if err := writeTiles(ctx, g, info, tmp, progress); err != nil {
		return Map{}, err
	}
	previous, _, _ := readMap(root)
	dir := filepath.Join(root, info.Version)
	if err := os.Rename(tmp, dir); err != nil {
		return Map{}, err
	}
	if err := writeJSON(filepath.Join(root, "map.json"), stored{info, key}); err != nil {
		os.RemoveAll(dir)
		return Map{}, err
	}
	prune(root, info.Version, previous.Version)
	return Map{info, dir}, nil
}

// versionPrefix marks the folders this package made, which it alone deletes.
const versionPrefix = "v"

// staleAfter is how long a temp folder or file may sit unchanged before it
// is taken for the leftover of a crashed build rather than a build running
// in another process, which takes seconds.
const staleAfter = time.Hour

// Sibling returns the folder of another version of the map, such as the one a
// page still shows, if version names one of this package's finished versions
// that is on disk.
func (m Map) Sibling(version string) (string, bool) {
	if version == m.Version {
		return m.Dir, true
	}
	if !finishedVersion(version) {
		return "", false
	}
	dir := filepath.Join(filepath.Dir(m.Dir), version)
	info, err := os.Stat(dir)
	return dir, err == nil && info.IsDir()
}

// finishedVersion reports whether name is one this package gave a version
// folder: the prefix and a base 36 number, written the way strconv writes it.
func finishedVersion(name string) bool {
	n, err := strconv.ParseUint(strings.TrimPrefix(name, versionPrefix), 36, 64)
	return strings.HasPrefix(name, versionPrefix) && err == nil && name == versionPrefix+strconv.FormatUint(n, 36)
}

// prune removes finished versions but those kept and temp folders and
// files that stale builds left, and nothing else, as other processes share
// the folder.
func prune(root string, keep ...string) {
	entries, _ := os.ReadDir(root)
	for _, e := range entries {
		name := e.Name()
		base, _, isTemp := strings.Cut(name, ".tmp")
		info, err := e.Info()
		switch {
		case err != nil:
		case e.IsDir() && isTemp && finishedVersion(base), !e.IsDir() && strings.HasPrefix(name, "map.json."):
			if time.Since(info.ModTime()) > staleAfter {
				os.RemoveAll(filepath.Join(root, name))
			}
		case e.IsDir() && finishedVersion(name) && !slices.Contains(keep, name):
			os.RemoveAll(filepath.Join(root, name))
		}
	}
}

// readMap returns the map root/map.json describes and the key of the archives
// it was built from.
func readMap(root string) (Map, string, bool) {
	data, err := os.ReadFile(filepath.Join(root, "map.json"))
	if err != nil {
		return Map{}, "", false
	}
	var s stored
	if json.Unmarshal(data, &s) != nil || s.Version == "" || strings.ContainsAny(s.Version, `/\.`) {
		return Map{}, "", false
	}
	dir := filepath.Join(root, s.Version)
	if info, err := os.Stat(dir); err != nil || !info.IsDir() {
		return Map{}, "", false
	}
	return Map{s.Info, dir}, s.Key, true
}

// writeJSON replaces file whole so that a reader never sees half of one.
func writeJSON(file string, v any) error {
	data, err := json.Marshal(v)
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(file), filepath.Base(file)+".*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	_, err = tmp.Write(data)
	if err := errors.Join(err, tmp.Close()); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), file)
}

type tile struct{ z, x, y int }

// workers leaves most cores to a game running on the same machine.
var workers = max(1, runtime.NumCPU()/4)

func writeTiles(ctx context.Context, g *geometry, info Info, dir string, progress func(done, total int)) error {
	var tiles []tile
	for z := range info.MaxZoom + 1 {
		for x := range 1 << z {
			if err := os.MkdirAll(filepath.Join(dir, fmt.Sprint(z), fmt.Sprint(x)), 0o755); err != nil {
				return err
			}
			for y := range 1 << z {
				tiles = append(tiles, tile{z, x, y})
			}
		}
	}
	blank := image.NewRGBA(image.Rect(0, 0, TileSize, TileSize))
	draw.Draw(blank, blank.Rect, image.NewUniform(background), image.Point{}, draw.Src)
	var blankPNG bytes.Buffer
	if err := png.Encode(&blankPNG, blank); err != nil {
		return err
	}
	blankFile := filepath.Join(dir, "blank.png")
	if err := os.WriteFile(blankFile, blankPNG.Bytes(), 0o644); err != nil {
		return err
	}

	ix := newIndex(g, info)
	ctx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)
	jobs := make(chan tile)
	var mu sync.Mutex
	done := 0
	var wg sync.WaitGroup
	for range workers {
		wg.Go(func() {
			cov := newCoverage(TileSize, TileSize)
			img := image.NewRGBA(image.Rect(0, 0, TileSize, TileSize))
			var buf bytes.Buffer
			render := func(t tile) (err error) {
				defer func() {
					if p := recover(); p != nil {
						err = fmt.Errorf("citymap: drawing tile %d/%d/%d panicked: %v", t.z, t.x, t.y, p)
					}
				}()
				file := filepath.Join(dir, fmt.Sprint(t.z), fmt.Sprint(t.x), fmt.Sprintf("%d.png", t.y))
				ix.draw(g, img, cov, t.z, t.x*TileSize, t.y*TileSize)
				if bytes.Equal(img.Pix, blank.Pix) {
					// Hard links are not available on every file system.
					if os.Link(blankFile, file) != nil {
						err = os.WriteFile(file, blankPNG.Bytes(), 0o644)
					}
				} else {
					buf.Reset()
					err = png.Encode(&buf, img)
					if err == nil {
						err = os.WriteFile(file, buf.Bytes(), 0o644)
					}
				}
				if err != nil {
					return err
				}
				mu.Lock()
				defer mu.Unlock()
				done++
				if progress != nil {
					progress(done, len(tiles))
				}
				return nil
			}
			for t := range jobs {
				if err := render(t); err != nil {
					cancel(err)
				}
			}
		})
	}
	for _, t := range tiles {
		select {
		case jobs <- t:
			continue
		case <-ctx.Done():
		}
		break
	}
	close(jobs)
	wg.Wait()
	return context.Cause(ctx)
}
