package citymap

import (
	"bytes"
	"errors"
	"fmt"
	"math/rand/v2"
	"runtime"
	"slices"
	"testing"
	"time"
)

// TestRealDamagedResourcesFail feeds the decoders truncated and bit-flipped
// copies of the real map resources: they may fail but must not panic, and
// must not take long or much memory doing so.
func TestRealDamagedResourcesFail(t *testing.T) {
	set := gameSet(t)
	read := func(path string) [][]byte {
		segs, err := readFile(set, path)
		if err != nil {
			t.Fatal(err)
		}
		return segs
	}
	entity := read(mapEntity)
	comps, err := entityComponents(entity)
	if err != nil {
		t.Fatal(err)
	}
	soup := read(buildingSoup)
	var appearance string
	for _, c := range comps {
		if c.mesh == buildingSoup && c.appearance != "" && (appearance == "" || c.appearance < appearance) {
			appearance = c.appearance
		}
	}
	m, err := material(soup, appearance)
	if err != nil {
		t.Fatal(err)
	}
	decoders := map[string]struct {
		segs   [][]byte
		decode func([][]byte) error
	}{
		"entity":   {entity, func(s [][]byte) error { _, err := entityComponents(s); return err }},
		"mesh":     {read(comps["3dmap_metro"].mesh), func(s [][]byte) error { _, err := decodeMesh(s); return err }},
		"material": {soup, func(s [][]byte) error { _, err := material(s, appearance); return err }},
		"texture": {read(m.texture), func(s [][]byte) error {
			_, err := m.boxes(s)
			return err
		}},
	}
	rng := rand.New(rand.NewPCG(1, 2))
	for name, d := range decoders {
		if err := d.decode(d.segs); err != nil {
			t.Fatalf("%s: undamaged copy fails: %v", name, err)
		}
		for seg := range d.segs {
			damaged := func(change func([]byte) []byte) {
				out := slices.Clone(d.segs)
				out[seg] = change(bytes.Clone(out[seg]))
				var before, after runtime.MemStats
				runtime.ReadMemStats(&before)
				d.decode(out)
				runtime.ReadMemStats(&after)
				if n := after.TotalAlloc - before.TotalAlloc; n > 64<<20 {
					t.Errorf("%s: damaged segment %d made the decoder allocate %d MiB", name, seg, n>>20)
				}
			}
			n := len(d.segs[seg])
			for range 100 {
				cut := rng.IntN(n + 1)
				damaged(func(b []byte) []byte { return b[:cut] })
			}
			for range 150 {
				at, bit := rng.IntN(max(n, 1)), byte(1)<<rng.IntN(8)
				damaged(func(b []byte) []byte {
					if len(b) > 0 {
						b[at] ^= bit
					}
					return b
				})
			}
		}
	}
}

// bounded fails the test when f runs longer than limit or allocates more
// than maxAlloc bytes.
func bounded(t *testing.T, limit time.Duration, maxAlloc uint64, f func()) {
	t.Helper()
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	done := make(chan struct{})
	go func() { defer close(done); f() }()
	select {
	case <-done:
	case <-time.After(limit):
		t.Fatalf("still running after %v", limit)
	}
	runtime.ReadMemStats(&after)
	if n := after.TotalAlloc - before.TotalAlloc; n > maxAlloc {
		t.Errorf("allocated %d MiB, want at most %d MiB", n>>20, maxAlloc>>20)
	}
}

func TestFillIgnoresTrianglesFarOffTheCanvas(t *testing.T) {
	c := newCoverage(4, 4)
	bounded(t, time.Second, 1<<20, func() {
		c.fill([]float64{0, 1e30, 10, 1e30, 5, 2e30})
		c.fill([]float64{0, -2e30, 10, -1e30, 5, -1e30})
		c.fill([]float64{-1e30, -1e30, 1e30, -1e30, 0, 1e30})
	})
	if c.a[5] == 0 {
		t.Error("a triangle spanning the canvas covers nothing")
	}
}

func TestLayoutRefusesASizeNoCityHas(t *testing.T) {
	for name, extent := range map[string]float32{"a speck": 1e-12, "a country": 2e6} {
		var g geometry
		g[layerRoads] = rect(0, 0, extent, extent)
		if _, err := layout(&g); err == nil {
			t.Errorf("%s: layout accepted a %v m map", name, extent)
		}
	}
	var g geometry
	g[layerRoads] = rect(0, 0, 13000, 13000)
	if _, err := layout(&g); err != nil {
		t.Errorf("a city-sized map: %v", err)
	}
}

func chainOf(n int) map[string]node {
	nodes := map[string]node{}
	for i := range n {
		nd := node{mesh: "m"}
		if i+1 < n {
			nd.parent = fmt.Sprint("n", i+1)
		}
		nodes[fmt.Sprint("n", i)] = nd
	}
	return nodes
}

func TestChainRefusesDeepAndCyclicParents(t *testing.T) {
	for name, tt := range map[string]struct {
		nodes map[string]node
		ok    bool
	}{
		"as deep as allowed": {chainOf(maxChain), true},
		"one deeper":         {chainOf(maxChain + 1), false},
		"20000 deep":         {chainOf(20_000), false},
		"cycle":              {map[string]node{"n0": {parent: "n0"}}, false},
	} {
		t.Run(name, func(t *testing.T) {
			bounded(t, time.Second, 1<<20, func() {
				place, err := chain(tt.nodes, tt.nodes["n0"])
				if (err == nil) != tt.ok || tt.ok && len(place) != len(tt.nodes) {
					t.Errorf("%d placements, %v", len(place), err)
				}
			})
		})
	}
}

func TestBuildingsRefuseMoreComponentsThanADistrictCount(t *testing.T) {
	comps := map[string]component{}
	for i := range 1000 {
		comps[fmt.Sprint("district", i)] = component{mesh: buildingSoup}
	}
	bounded(t, time.Second, 1<<20, func() {
		if _, err := buildings(nil, comps); !errors.Is(err, errFormat) {
			t.Errorf("%d building components: %v", len(comps), err)
		}
	})
}

func TestTextureRefusesSidesNoDistrictHas(t *testing.T) {
	h := uint64(maxTextureSide + 1)
	pix := bytes.Repeat([]byte{0xff}, int(8*3*h*h))
	bounded(t, time.Second, 1<<20, func() {
		if _, err := (cubes{size: 1}).decode(3*h, h, pix); !errors.Is(err, errFormat) {
			t.Errorf("a %d×%d texture: %v", 3*h, h, err)
		}
	})
}

func TestPlacingBoxesStopsAtTheTotalCap(t *testing.T) {
	out := make([]float32, 12*maxBoxes)
	bounded(t, time.Second, 1<<20, func() {
		if _, err := place(out, make([]box, 1), component{}); !errors.Is(err, errFormat) {
			t.Errorf("one box past %d: %v", maxBoxes, err)
		}
	})
}

func TestMeshRefusesMoreVerticesAndIndicesThanAMapMeshHas(t *testing.T) {
	buf := make([]byte, 13<<20)
	for name, s := range map[string]span{
		"one vertex, every index on it": {nv: 1, stride: 6, ni: (uint64(len(buf)) - 6) / 6 * 3},
		"vertices without triangles":    {nv: maxMeshVertices + 1, stride: 6},
	} {
		t.Run(name, func(t *testing.T) {
			bounded(t, time.Second, 1<<20, func() {
				var m mesh
				if err := m.addSpan(buf, s, vec3{1, 1, 1}, vec3{}); !errors.Is(err, errFormat) {
					t.Errorf("%d vertices and %d indices in %d bytes: %v", s.nv, s.ni, len(buf), err)
				}
			})
		})
	}
}
