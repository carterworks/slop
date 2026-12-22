package citymap

import (
	"errors"
	"fmt"
	"image"
	"image/color"
	"math"
)

// TileSize is the width and height of a tile in pixels.
const TileSize = 256

// maxZoom puts a little under a metre in each pixel at the closest zoom,
// enough to tell lanes of a wide street apart.
const maxZoom = 6

// Info places the map in the world. At zoom z the whole map is a square of
// TileSize<<z pixels whose top-left corner is the world point (West, North).
type Info struct {
	Version  string  `json:"version"`
	TileSize int     `json:"tileSize"`
	MaxZoom  int     `json:"maxZoom"`
	West     float64 `json:"west"`
	North    float64 `json:"north"`
	Size     float64 `json:"size"`
}

// Pixel converts a world position in metres to a pixel of the whole map
// at zoom z, x to the right and y down.
func (i Info) Pixel(x, y float64, z int) (px, py float64) {
	s := float64(i.TileSize<<z) / i.Size
	return (x - i.West) * s, (i.North - y) * s
}

// World converts a pixel of the whole map at zoom z to a world position.
func (i Info) World(px, py float64, z int) (x, y float64) {
	s := i.Size / float64(i.TileSize<<z)
	return i.West + px*s, i.North - py*s
}

var (
	background = color.RGBA{5, 28, 53, 255}
	palette    = [layerCount]color.RGBA{
		layerWater:     {2, 16, 33, 255},
		layerLand:      {5, 28, 53, 255},
		layerBuildings: {100, 28, 35, 255},
		layerRoadEdges: {22, 165, 195, 255},
		layerRoads:     {3, 92, 122, 255},
		layerMetro:     {156, 158, 166, 255},
	}
)

// These bounds sit far either side of a city's width, so that a map framed
// too tightly cannot push pixel coordinates past int.
const (
	minMapSize = 100
	maxMapSize = 1e6
)

// layout frames the parts of the geometry people walk and drive, with a
// margin, in a square map.
func layout(g *geometry) (Info, error) {
	lo, hi := [2]float64{math.Inf(1), math.Inf(1)}, [2]float64{math.Inf(-1), math.Inf(-1)}
	for _, l := range []layer{layerRoadEdges, layerRoads, layerMetro} {
		for i, v := range g[l] {
			lo[i%2], hi[i%2] = min(lo[i%2], float64(v)), max(hi[i%2], float64(v))
		}
	}
	if !(lo[0] < hi[0] && lo[1] < hi[1]) {
		return Info{}, errors.New("citymap: no roads to frame the map with")
	}
	size := 1.08 * max(hi[0]-lo[0], hi[1]-lo[1])
	if size < minMapSize || size > maxMapSize {
		return Info{}, fmt.Errorf("citymap: roads frame a map %g m wide, not a city's", size)
	}
	return Info{
		TileSize: TileSize,
		MaxZoom:  maxZoom,
		West:     (lo[0] + hi[0] - size) / 2,
		North:    (lo[1] + hi[1] + size) / 2,
		Size:     size,
	}, nil
}

// index sorts each layer's triangles into a grid of square cells over the
// map, listing a triangle in every cell its bounding box touches.
type index struct {
	info  Info
	n     int
	cells [layerCount][][]int32
}

func newIndex(g *geometry, info Info) *index {
	ix := &index{info: info, n: 1 << maxZoom}
	for l := range g {
		ix.cells[l] = make([][]int32, ix.n*ix.n)
		for t := 0; t+6 <= len(g[l]); t += 6 {
			x0, y0, x1, y1 := ix.bounds(g[l][t : t+6])
			for y := y0; y <= y1; y++ {
				for x := x0; x <= x1; x++ {
					ix.cells[l][y*ix.n+x] = append(ix.cells[l][y*ix.n+x], int32(t))
				}
			}
		}
	}
	return ix
}

// bounds returns the range of cells a triangle's bounding box touches,
// clamped to the grid.
func (ix *index) bounds(tri []float32) (x0, y0, x1, y1 int) {
	cell := func(x, y float32) (int, int) {
		px, py := ix.info.Pixel(float64(x), float64(y), 0)
		f := float64(ix.n) / float64(ix.info.TileSize)
		return min(max(int(px*f), 0), ix.n-1), min(max(int(py*f), 0), ix.n-1)
	}
	x0, y1 = cell(min(tri[0], tri[2], tri[4]), min(tri[1], tri[3], tri[5]))
	x1, y0 = cell(max(tri[0], tri[2], tri[4]), max(tri[1], tri[3], tri[5]))
	return
}

// draw renders the w×h pixel window at (left, top) of the map at zoom z into
// img, using cov, which must be w×h, as scratch.
func (ix *index) draw(g *geometry, img *image.RGBA, cov *coverage, z, left, top int) {
	w, h := cov.w, cov.h
	bg := []uint8{background.R, background.G, background.B, 255}
	for i := 0; i < len(img.Pix); i += 4 {
		copy(img.Pix[i:i+4], bg)
	}
	scale := float64(ix.n) / float64(int(TileSize)<<z)
	cx0, cy0 := int(float64(left)*scale), int(float64(top)*scale)
	cx1 := min(int(math.Ceil(float64(left+w)*scale)), ix.n) - 1
	cy1 := min(int(math.Ceil(float64(top+h)*scale)), ix.n) - 1
	var p [6]float64
	for l := range g {
		cov.clear()
		touched := false
		for cy := cy0; cy <= cy1; cy++ {
			for cx := cx0; cx <= cx1; cx++ {
				for _, t := range ix.cells[l][cy*ix.n+cx] {
					tri := g[l][t : t+6]
					// A triangle listed in several cells is drawn from the
					// first of them that this window covers.
					x0, y0, _, _ := ix.bounds(tri)
					if max(x0, cx0) != cx || max(y0, cy0) != cy {
						continue
					}
					for i := 0; i < 6; i += 2 {
						p[i], p[i+1] = ix.info.Pixel(float64(tri[i]), float64(tri[i+1]), z)
						p[i] -= float64(left)
						p[i+1] -= float64(top)
					}
					cov.fill(p[:])
					touched = true
				}
			}
		}
		if touched {
			blend(img, cov, palette[l])
		}
	}
}

func blend(img *image.RGBA, cov *coverage, c color.RGBA) {
	for i, a := range cov.a {
		if a <= 0 {
			continue
		}
		a = min(a, 1)
		px := img.Pix[4*i : 4*i+3 : 4*i+3]
		px[0] = mix(px[0], c.R, a)
		px[1] = mix(px[1], c.G, a)
		px[2] = mix(px[2], c.B, a)
	}
}

func mix(from, to uint8, a float32) uint8 {
	return uint8(float32(from) + (float32(to)-float32(from))*a + 0.5)
}
