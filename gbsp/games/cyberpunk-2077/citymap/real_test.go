package citymap

import (
	"errors"
	"image/color"
	"io/fs"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"gbsp/games/cyberpunk-2077/archive"
)

// gameSet opens the archives of the install named by GBSP_CYBERPUNK_DIR, or
// skips the test when it is unset.
func gameSet(t *testing.T) *archive.Install {
	t.Helper()
	dir := os.Getenv("GBSP_CYBERPUNK_DIR")
	if dir == "" {
		t.Skip("GBSP_CYBERPUNK_DIR is unset; point it at the Cyberpunk 2077 install to test against the real archives")
	}
	set, err := archive.OpenInstall(dir)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { set.Close() })
	return set
}

var realGeometry = sync.OnceValues(func() (*geometry, error) {
	set, err := archive.OpenInstall(os.Getenv("GBSP_CYBERPUNK_DIR"))
	if err != nil {
		return nil, err
	}
	defer set.Close()
	return readGeometry(set)
})

func gameGeometry(t *testing.T) *geometry {
	t.Helper()
	gameSet(t)
	g, err := realGeometry()
	if err != nil {
		t.Fatal(err)
	}
	return g
}

// The map's terrain lies within these bounds.
const worldMinX, worldMaxX, worldMinY, worldMaxY = -8100, 8100, -8100, 8100

func TestRealLayersHaveGeometryInTheWorld(t *testing.T) {
	g := gameGeometry(t)
	minTriangles := map[layer]int{layerWater: 50, layerLand: 50_000, layerRoadEdges: 50_000, layerRoads: 50_000, layerBuildings: 20_000, layerMetro: 5_000}
	for layer, want := range minTriangles {
		tris := g[layer]
		if len(tris)/6 < want {
			t.Errorf("layer %d: %d triangles, want at least %d", layer, len(tris)/6, want)
		}
		lo, hi := [2]float32{1e9, 1e9}, [2]float32{-1e9, -1e9}
		for i, v := range tris {
			lo[i%2], hi[i%2] = min(lo[i%2], v), max(hi[i%2], v)
		}
		t.Logf("layer %d: %d triangles, x %.0f..%.0f, y %.0f..%.0f", layer, len(tris)/6, lo[0], hi[0], lo[1], hi[1])
		if lo[0] < worldMinX || hi[0] > worldMaxX || lo[1] < worldMinY || hi[1] > worldMaxY {
			t.Errorf("layer %d reaches outside the world", layer)
		}
		if hi[0]-lo[0] < 3000 || hi[1]-lo[1] < 3000 {
			t.Errorf("layer %d covers too little of the world", layer)
		}
	}
}

func near(a, b color.RGBA, d int) bool {
	abs := func(x int) int { return max(x, -x) }
	return abs(int(a.R)-int(b.R)) <= d && abs(int(a.G)-int(b.G)) <= d && abs(int(a.B)-int(b.B)) <= d
}

// awaitMap polls Get like a page would until the build is over.
func awaitMap(install string) (Map, error) {
	for {
		if m, err := Get(install); !errors.Is(err, ErrBuilding) {
			return m, err
		}
		time.Sleep(50 * time.Millisecond)
	}
}

func TestRealMapDrawsRoadsWhereTrafficDrives(t *testing.T) {
	set := gameSet(t)
	t.Setenv("XDG_CACHE_HOME", t.TempDir())
	install := os.Getenv("GBSP_CYBERPUNK_DIR")

	start := time.Now()
	m, err := awaitMap(install)
	if err != nil {
		t.Fatal(err)
	}
	cold := time.Since(start)
	start = time.Now()
	if again, err := awaitMap(install); err != nil || again != m {
		t.Fatalf("second get: %+v, %v", again, err)
	}
	var size int64
	files := 0
	filepath.WalkDir(m.Dir, func(_ string, d fs.DirEntry, _ error) error {
		if info, err := d.Info(); err == nil && !d.IsDir() {
			size += info.Size()
			files++
		}
		return nil
	})
	t.Logf("cold build %v, warm get %v, %d tiles, %d MiB, %+v", cold, time.Since(start), files, size>>20, m.Info)

	samples := roadSamples(t, set, 300)
	onRoad := 0
	for _, p := range samples {
		if near(colorAt(t, m, p[0], p[1], m.MaxZoom), palette[layerRoads], 8) {
			onRoad++
		}
	}
	t.Logf("%d of %d road lane centres drawn in road colour", onRoad, len(samples))
	if onRoad < len(samples)*8/10 {
		t.Errorf("only %d of %d road lane centres are drawn in road colour", onRoad, len(samples))
	}
	// This stretch west of the city is open sea.
	for y := 2000.0; y <= 4000; y += 250 {
		for _, z := range []int{m.MaxZoom, 2} {
			if c := colorAt(t, m, -5000, y, z); !near(c, palette[layerWater], 2) {
				t.Errorf("sea at (-5000, %v) zoom %d drawn %v", y, z, c)
			}
		}
	}
}
