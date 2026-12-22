package citymap

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"image/color"
	"image/png"
	"log"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// testZoom keeps the pyramids of lifecycle tests small rather than the real map's.
const testZoom = 3

func TestPixelAndWorldRoundTrip(t *testing.T) {
	info := Info{TileSize: TileSize, MaxZoom: maxZoom, West: -6000.5, North: 4800.25, Size: 12000}
	for _, p := range [][2]float64{{-1500, 2500}, {0, 0}, {-6000.5, 4800.25}, {5000, -7000}} {
		for z := range maxZoom + 1 {
			px, py := info.Pixel(p[0], p[1], z)
			x, y := info.World(px, py, z)
			if math.Abs(x-p[0]) > 1e-6 || math.Abs(y-p[1]) > 1e-6 {
				t.Errorf("zoom %d: %v -> (%v, %v) -> (%v, %v)", z, p, px, py, x, y)
			}
		}
	}
	if px, py := info.Pixel(info.West+info.Size, info.North-info.Size, 2); px != 1024 || py != 1024 {
		t.Errorf("bottom-right corner at zoom 2 is pixel (%v, %v), want (1024, 1024)", px, py)
	}
}

func rect(x0, y0, x1, y1 float32) []float32 {
	return []float32{x0, y0, x1, y0, x1, y1, x0, y0, x1, y1, x0, y1}
}

// synthetic is a small town: a sea to the west, a crossroads and a building.
func synthetic() *geometry {
	var g geometry
	g[layerWater] = rect(-1000, -1000, -400, 1000)
	g[layerRoads] = append(rect(-500, -20, 500, 20), rect(-20, -500, 20, 500)...)
	g[layerBuildings] = rect(100, 100, 200, 200)
	return &g
}

func readInfo(t *testing.T, root string) (Info, string) {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(root, "map.json"))
	if err != nil {
		t.Fatal(err)
	}
	var m struct {
		Info
		Key string `json:"key"`
	}
	if err := json.Unmarshal(data, &m); err != nil {
		t.Fatal(err)
	}
	return m.Info, m.Key
}

func colorAt(t *testing.T, m Map, x, y float64, z int) color.RGBA {
	t.Helper()
	px, py := m.Pixel(x, y, z)
	tx, ty := int(px)/TileSize, int(py)/TileSize
	f, err := os.Open(filepath.Join(m.Dir, fmt.Sprint(z), fmt.Sprint(tx), fmt.Sprintf("%d.png", ty)))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	return color.RGBAModel.Convert(img.At(int(px)%TileSize, int(py)%TileSize)).(color.RGBA)
}

func TestBuildWritesATilePyramid(t *testing.T) {
	root := t.TempDir()
	m, err := build(context.Background(), synthetic(), root, "key", testZoom, nil)
	if err != nil {
		t.Fatal(err)
	}
	info, key := readInfo(t, root)
	if info != m.Info || key != "key" || m.Dir != filepath.Join(root, m.Version) {
		t.Fatalf("map.json says %+v with key %q, Build returned %+v", info, key, m)
	}
	for z := range m.MaxZoom + 1 {
		for x := range 1 << z {
			entries, err := os.ReadDir(filepath.Join(m.Dir, fmt.Sprint(z), fmt.Sprint(x)))
			if err != nil || len(entries) != 1<<z {
				t.Fatalf("zoom %d column %d: %d tiles, %v", z, x, len(entries), err)
			}
		}
	}
	f, err := os.Open(filepath.Join(m.Dir, "0", "0", "0.png"))
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if cfg, err := png.DecodeConfig(f); err != nil || cfg.Width != TileSize || cfg.Height != TileSize {
		t.Fatalf("tile is %+v, %v", cfg, err)
	}
	for _, c := range []struct {
		x, y float64
		want color.RGBA
	}{
		{0, 300, palette[layerRoads]},
		{300, 0, palette[layerRoads]},
		{150, 150, palette[layerBuildings]},
		{-450, 300, palette[layerWater]},
		{300, 300, background},
	} {
		for _, z := range []int{m.MaxZoom, m.MaxZoom - 2} {
			if got := colorAt(t, m, c.x, c.y, z); got != c.want {
				t.Errorf("zoom %d (%v, %v) = %v, want %v", z, c.x, c.y, got, c.want)
			}
		}
	}
}

func TestRebuildReplacesTheMapWhole(t *testing.T) {
	root := t.TempDir()
	old, err := build(context.Background(), synthetic(), root, "old", testZoom, nil)
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	_, err = build(ctx, synthetic(), root, "new", testZoom, func(done, total int) {
		if done == total/2 {
			cancel()
		}
	})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("cancelled build returned %v", err)
	}
	if info, key := readInfo(t, root); info != old.Info || key != "old" {
		t.Fatalf("after a cancelled build map.json says %+v, %q", info, key)
	}
	assertHolds(t, root, old.Version)

	m, err := build(context.Background(), synthetic(), root, "new", testZoom, nil)
	if err != nil {
		t.Fatal(err)
	}
	if m.Version == old.Version {
		t.Fatal("rebuild kept the version")
	}
	assertHolds(t, root, old.Version, m.Version)

	latest, err := build(context.Background(), synthetic(), root, "newer", testZoom, nil)
	if err != nil {
		t.Fatal(err)
	}
	assertHolds(t, root, m.Version, latest.Version)
}

func assertHolds(t *testing.T, root string, versions ...string) {
	t.Helper()
	entries, err := os.ReadDir(root)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, e := range entries {
		names = append(names, e.Name())
	}
	want := append(versions, "map.json")
	slices.Sort(names)
	slices.Sort(want)
	if !slices.Equal(names, want) {
		t.Fatalf("cache holds %q, want %q", names, want)
	}
}

func TestGetBuildsOnceAndRebuildsWhenTheKeyChanges(t *testing.T) {
	root := t.TempDir()
	reads := 0
	source := func() (*geometry, error) { reads++; return synthetic(), nil }
	c := &cache{root: root, maxZoom: testZoom}

	var wg sync.WaitGroup
	maps := make([]Map, 4)
	for i := range maps {
		wg.Go(func() {
			var err error
			if maps[i], err = load(t, c, "a", source); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	if reads != 1 {
		t.Fatalf("concurrent loads read the geometry %d times", reads)
	}
	for _, m := range maps[1:] {
		if m != maps[0] {
			t.Fatalf("concurrent loads returned %+v and %+v", maps[0], m)
		}
	}
	if m, err := load(t, c, "a", source); err != nil || m != maps[0] || reads != 1 {
		t.Fatalf("cached load: %+v, %v after %d reads", m, err, reads)
	}
	m, err := load(t, c, "b", source)
	if err != nil || reads != 2 || m.Version == maps[0].Version {
		t.Fatalf("load with a new key: %+v, %v after %d reads", m, err, reads)
	}
	os.WriteFile(filepath.Join(root, "map.json"), []byte("{"), 0o644)
	if _, err := load(t, c, "b", source); err != nil || reads != 3 {
		t.Fatalf("load over a corrupt map.json: %v after %d reads", err, reads)
	}
}

func TestFingerprintFollowsTheArchivesAndTheColours(t *testing.T) {
	install := t.TempDir()
	content := filepath.Join(install, "archive", "pc", "content")
	os.MkdirAll(content, 0o755)
	archive := filepath.Join(content, "basegame.archive")
	os.WriteFile(archive, []byte("one"), 0o644)
	key := func() string {
		k, err := fingerprint(install)
		if err != nil {
			t.Fatal(err)
		}
		return k
	}
	seen := map[string]string{}
	check := func(what string) {
		k := key()
		if prev, dup := seen[k]; dup {
			t.Fatalf("%s left the key as it was after %s", what, prev)
		}
		seen[k] = what
	}
	check("start")
	if first, second := key(), key(); first != second {
		t.Fatal("the key changes by itself")
	}
	os.WriteFile(archive, []byte("one, longer"), 0o644)
	check("resizing an archive")
	os.Chtimes(archive, time.Now(), time.Now().Add(time.Hour))
	check("touching an archive")
	os.MkdirAll(filepath.Join(install, "archive", "pc", "mod"), 0o755)
	os.WriteFile(filepath.Join(install, "archive", "pc", "mod", "a.archive"), nil, 0o644)
	check("adding a mod")
	defer func(old color.RGBA) { palette[layerRoads] = old }(palette[layerRoads])
	palette[layerRoads].G++
	check("recolouring the roads")
	defer func(old color.RGBA) { background = old }(background)
	background.B++
	check("recolouring the ground")
}

func within(t *testing.T, what string, f func()) {
	t.Helper()
	done := make(chan any)
	go func() {
		defer func() { done <- recover() }()
		f()
	}()
	select {
	case p := <-done:
		if p != nil {
			t.Fatalf("%s panicked: %v", what, p)
		}
	case <-time.After(10 * time.Second):
		t.Fatalf("%s did not return", what)
	}
}

func TestGetTurnsAPanicIntoAnErrorForEveryCaller(t *testing.T) {
	c := &cache{root: t.TempDir(), maxZoom: testZoom, retry: time.Hour}
	release := make(chan struct{})
	first := make(chan error)
	go func() {
		_, err := load(t, c, "a", func() (*geometry, error) { <-release; panic("boom") })
		first <- err
	}()
	for _, ok := c.building(); !ok; _, ok = c.building() {
		time.Sleep(time.Millisecond)
	}
	second := make(chan error)
	go func() {
		_, err := load(t, c, "a", func() (*geometry, error) { return synthetic(), nil })
		second <- err
	}()
	time.Sleep(20 * time.Millisecond)
	close(release)
	within(t, "waiting for the panicked build", func() {
		for _, ch := range []chan error{first, second} {
			if err := <-ch; err == nil || !strings.Contains(err.Error(), "boom") {
				t.Errorf("load after a panic returned %v", err)
			}
		}
	})
	if _, ok := c.building(); ok {
		t.Error("a panicked build is still reported as building")
	}
	c.failedUntil = time.Now()
	within(t, "the load after the panic", func() {
		if _, err := load(t, c, "a", func() (*geometry, error) { return synthetic(), nil }); err != nil {
			t.Error(err)
		}
	})
}

func TestGetRemembersAFailureUntilTheRetryTime(t *testing.T) {
	c := &cache{root: t.TempDir(), maxZoom: testZoom, retry: time.Hour}
	reads := 0
	fail := func() (*geometry, error) { reads++; return nil, errors.New("archives unreadable") }
	for range 3 {
		if _, err := load(t, c, "a", fail); err == nil || err.Error() != "archives unreadable" {
			t.Fatalf("load returned %v", err)
		}
	}
	if reads != 1 {
		t.Fatalf("a remembered failure read the archives %d times", reads)
	}
	if _, err := load(t, c, "b", fail); err == nil || reads != 2 {
		t.Fatalf("changed archives did not retry: %v after %d reads", err, reads)
	}
	c.failedUntil = time.Now()
	if _, err := load(t, c, "b", fail); err == nil || reads != 3 {
		t.Fatalf("no retry after the retry time: %v after %d reads", err, reads)
	}
	c.failedUntil = time.Now()
	if _, err := load(t, c, "b", func() (*geometry, error) { return synthetic(), nil }); err != nil {
		t.Fatalf("retry that can succeed: %v", err)
	}
	if c.failed != nil {
		t.Fatal("a success left the failure remembered")
	}
}

// load is what Get returns once the build it started or joined is over.
func load(t *testing.T, c *cache, key string, read func() (*geometry, error)) (Map, error) {
	t.Helper()
	c.get(key, read)
	awaitIdle(t, c)
	return c.get(key, read)
}

func awaitIdle(t *testing.T, c *cache) {
	t.Helper()
	for range 5000 {
		if _, ok := c.building(); !ok {
			return
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatal("the build did not finish")
}

func TestGetReturnsAtOnceAndServesTheOldMapWhileRebuilding(t *testing.T) {
	c := &cache{root: t.TempDir(), maxZoom: testZoom, retry: time.Hour}
	release := make(chan struct{})
	slow := func() (*geometry, error) { <-release; return synthetic(), nil }

	within(t, "get with no map", func() {
		if _, err := c.get("old", slow); !errors.Is(err, ErrBuilding) {
			t.Errorf("get with no map returned %v, want ErrBuilding", err)
		}
	})
	if _, ok := c.building(); !ok {
		t.Fatal("get did not start a build")
	}
	close(release)
	awaitIdle(t, c)
	old, err := c.get("old", slow)
	if err != nil {
		t.Fatal(err)
	}

	release = make(chan struct{})
	within(t, "get with an old map", func() {
		m, err := c.get("new", slow)
		if err != nil || m != old {
			t.Errorf("get while rebuilding returned %+v, %v; want the old map", m, err)
		}
	})
	if _, ok := c.building(); !ok {
		t.Fatal("get did not start the rebuild")
	}
	close(release)
	awaitIdle(t, c)
	m, err := c.get("new", slow)
	if err != nil || m.Version == old.Version {
		t.Fatalf("after the rebuild get returned %+v, %v", m, err)
	}
}

func TestGetGivesTheFirstBuildsFailureToEveryCaller(t *testing.T) {
	c := &cache{root: t.TempDir(), maxZoom: testZoom, retry: time.Hour}
	var reads atomic.Int32
	release := make(chan struct{})
	fail := func() (*geometry, error) { reads.Add(1); <-release; return nil, errors.New("archives unreadable") }
	errs := make(chan error, 4)
	for range cap(errs) {
		go func() { _, err := load(t, c, "a", fail); errs <- err }()
	}
	time.Sleep(20 * time.Millisecond)
	close(release)
	within(t, "waiting callers", func() {
		for range cap(errs) {
			if err := <-errs; err == nil || err.Error() != "archives unreadable" {
				t.Errorf("load returned %v", err)
			}
		}
	})
	if reads.Load() != 1 {
		t.Fatalf("the archives were read %d times", reads.Load())
	}
}

func TestBuildLeavesWhatItDoesNotKnowToBeItsOwn(t *testing.T) {
	root := t.TempDir()
	first, err := build(context.Background(), synthetic(), root, "a", testZoom, nil)
	if err != nil {
		t.Fatal(err)
	}
	staleTime := time.Now().Add(-48 * time.Hour)
	mkdir := func(name string, mtime time.Time) {
		t.Helper()
		if err := os.Mkdir(filepath.Join(root, name), 0o755); err != nil {
			t.Fatal(err)
		}
		os.Chtimes(filepath.Join(root, name), mtime, mtime)
	}
	mkfile := func(name string, mtime time.Time) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(root, name), nil, 0o644); err != nil {
			t.Fatal(err)
		}
		os.Chtimes(filepath.Join(root, name), mtime, mtime)
	}
	mkdir("my-files", staleTime)
	mkdir("backup", staleTime)
	mkdir("vzzzzzzzzzzzz", time.Now())
	mkdir("vzzzzzzzzzzzz.tmp123", time.Now())
	mkfile("map.json.123", time.Now())
	mkdir("v1.tmp456", staleTime)
	mkfile("map.json.456", staleTime)
	mkdir("v1", staleTime)

	second, err := build(context.Background(), synthetic(), root, "b", testZoom, nil)
	if err != nil {
		t.Fatal(err)
	}
	entries, _ := os.ReadDir(root)
	var got []string
	for _, e := range entries {
		got = append(got, e.Name())
	}
	want := []string{"backup", "map.json", "map.json.123", "my-files", first.Version, second.Version, "vzzzzzzzzzzzz.tmp123"}
	slices.Sort(want)
	if !slices.Equal(got, want) {
		t.Fatalf("cache holds %q, want %q", got, want)
	}
}

func TestNothingSentToAClientNamesALocalFolder(t *testing.T) {
	root := t.TempDir()
	m, err := build(context.Background(), synthetic(), root, "key", testZoom, nil)
	if err != nil {
		t.Fatal(err)
	}
	sent, err := json.Marshal(m)
	if err != nil {
		t.Fatal(err)
	}
	stored, err := os.ReadFile(filepath.Join(root, "map.json"))
	if err != nil {
		t.Fatal(err)
	}
	for what, data := range map[string][]byte{"the map": sent, "map.json": stored} {
		if strings.Contains(string(data), root) || strings.Contains(string(data), string(filepath.Separator)) {
			t.Errorf("%s holds a path: %s", what, data)
		}
	}
}

func TestBuildSharesOneFileAmongBlankTiles(t *testing.T) {
	m, err := build(context.Background(), synthetic(), t.TempDir(), "key", testZoom, nil)
	if err != nil {
		t.Fatal(err)
	}
	blank, err := os.Stat(filepath.Join(m.Dir, "blank.png"))
	if err != nil {
		t.Fatal(err)
	}
	shared := 0
	for z := range m.MaxZoom + 1 {
		for x := range 1 << z {
			for y := range 1 << z {
				info, err := os.Stat(filepath.Join(m.Dir, fmt.Sprint(z), fmt.Sprint(x), fmt.Sprintf("%d.png", y)))
				if err != nil {
					t.Fatal(err)
				}
				if os.SameFile(info, blank) {
					shared++
				}
			}
		}
	}
	if shared < 10 {
		t.Fatalf("only %d tiles share the blank tile", shared)
	}
	if got := colorAt(t, m, 300, 300, m.MaxZoom); got != background {
		t.Fatalf("blank tile is %v, want %v", got, background)
	}
}

func TestBuildReturnsAPanicWhileDrawing(t *testing.T) {
	within(t, "build", func() {
		_, err := build(context.Background(), synthetic(), t.TempDir(), "key", testZoom, func(done, total int) { panic("boom") })
		if err == nil || !strings.Contains(err.Error(), "boom") {
			t.Errorf("build returned %v", err)
		}
	})
}

func TestAFailedRebuildIsLoggedOncePerFailure(t *testing.T) {
	var logged strings.Builder
	log.SetOutput(&logged)
	defer log.SetOutput(os.Stderr)
	c := &cache{root: t.TempDir(), maxZoom: testZoom}
	good := func() (*geometry, error) { return synthetic(), nil }
	broken := func() (*geometry, error) { return nil, errors.New("archives unreadable") }
	c.get("old", good)
	awaitIdle(t, c)
	for range 3 {
		c.get("new", broken)
		awaitIdle(t, c)
	}
	if n := strings.Count(logged.String(), "archives unreadable"); n != 1 {
		t.Fatalf("the failure was logged %d times:\n%s", n, logged.String())
	}
	c.get("newer", good)
	awaitIdle(t, c)
	c.get("newest", broken)
	awaitIdle(t, c)
	if n := strings.Count(logged.String(), "archives unreadable"); n != 2 {
		t.Fatalf("a failure after a success was logged %d times in all:\n%s", n, logged.String())
	}
}

func TestAClockSteppingBackDoesNotPruneTheNewMap(t *testing.T) {
	root := t.TempDir()
	first, err := build(context.Background(), synthetic(), root, "a", testZoom, nil)
	if err != nil {
		t.Fatal(err)
	}
	future := versionPrefix + strconv.FormatInt(time.Now().Add(24*time.Hour).UnixNano(), 36)
	if err := os.Rename(first.Dir, filepath.Join(root, future)); err != nil {
		t.Fatal(err)
	}
	info, _ := readInfo(t, root)
	info.Version = future
	if err := writeJSON(filepath.Join(root, "map.json"), stored{info, "a"}); err != nil {
		t.Fatal(err)
	}
	second, err := build(context.Background(), synthetic(), root, "b", testZoom, nil)
	if err != nil {
		t.Fatal(err)
	}
	assertHolds(t, root, future, second.Version)
	if m, key, ok := readMap(root); !ok || m.Version != second.Version || key != "b" {
		t.Fatalf("map.json points at %+v, %q, %v", m, key, ok)
	}
}
