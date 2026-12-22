package island

import (
	"fmt"
	"image"
	"image/color"
	"image/png"
	"math"
	"os"
	"path/filepath"
)

// Map places a tile pyramid in the world, as the adapter's map.json does: a square from MinX,
// MinZ of Size metres, with zoom 0 one tile and MaxZoom the finest.
type Map struct {
	MinX    float32 `json:"minX"`
	MinZ    float32 `json:"minZ"`
	Size    float32 `json:"size"`
	MaxZoom int     `json:"maxZoom"`
}

const (
	tileSize   = 256
	maxMapZoom = 5
	// heightUnit is what Unity divides a stored height by to get a share of the terrain's height.
	heightUnit = 32766
)

// The sea and the peaks are the client's --sea and --paper, so the map sits in its page.
var (
	sea   = [3]float64{0x2c, 0x4a, 0x6c}
	shore = [3]float64{0xe0, 0xd3, 0xa8}
	grass = [3]float64{0x7d, 0x8a, 0x4a}
	rock  = [3]float64{0x8f, 0x8a, 0x80}
	peak  = [3]float64{0xe8, 0xe7, 0xe3}
)

// Bounds is the square the adapter would render: around every terrain, centred on them.
func Bounds(terrains []Terrain) Map {
	minX, minZ := math.Inf(1), math.Inf(1)
	maxX, maxZ := math.Inf(-1), math.Inf(-1)
	spacing := math.Inf(1)
	for _, t := range terrains {
		w, d := float64(t.Resolution-1)*float64(t.Scale.X), float64(t.Resolution-1)*float64(t.Scale.Z)
		minX, minZ = math.Min(minX, float64(t.X)), math.Min(minZ, float64(t.Z))
		maxX, maxZ = math.Max(maxX, float64(t.X)+w), math.Max(maxZ, float64(t.Z)+d)
		spacing = math.Min(spacing, math.Min(float64(t.Scale.X), float64(t.Scale.Z)))
	}
	size := math.Max(maxX-minX, maxZ-minZ)
	zoom := 0
	for zoom < maxMapZoom && float64(int(tileSize)<<zoom)*spacing < size {
		zoom++
	}
	return Map{MinX: float32((minX + maxX - size) / 2), MinZ: float32((minZ + maxZ - size) / 2), Size: float32(size), MaxZoom: zoom}
}

// RenderTiles draws the terrains from above, shaded by a light from the north-west, with the
// sea wherever the ground is below seaLevel, and writes the tile pyramid into dir as
// {z}/{x}/{y}.png, y = 0 to the north. progress is called with the share done.
func RenderTiles(dir string, terrains []Terrain, seaLevel float32, progress func(float64)) (Map, error) {
	m := Bounds(terrains)
	n := tileSize << m.MaxZoom
	px := float64(m.Size) / float64(n)
	img := make([]uint8, n*n*3)
	for j := range n {
		z := float64(m.MinZ) + float64(m.Size) - (float64(j)+0.5)*px
		for i := range n {
			x := float64(m.MinX) + (float64(i)+0.5)*px
			c := shade(terrains, x, z, px, float64(seaLevel))
			at := (j*n + i) * 3
			img[at], img[at+1], img[at+2] = uint8(c[0]), uint8(c[1]), uint8(c[2])
		}
		if j%256 == 0 {
			progress(0.8 * float64(j) / float64(n))
		}
	}
	total := 0
	for z := 0; z <= m.MaxZoom; z++ {
		total += 1 << (2 * z)
	}
	done := 0
	for z := m.MaxZoom; z >= 0; z-- {
		side := tileSize << z
		for ty := 0; ty < 1<<z; ty++ {
			for tx := 0; tx < 1<<z; tx++ {
				if err := writeTile(filepath.Join(dir, fmt.Sprint(z), fmt.Sprint(tx), fmt.Sprintf("%d.png", ty)), img, side, tx, ty); err != nil {
					return Map{}, err
				}
				done++
				progress(0.8 + 0.2*float64(done)/float64(total))
			}
		}
		if z > 0 {
			img = halve(img, side)
		}
	}
	return m, nil
}

func shade(terrains []Terrain, x, z, step, seaLevel float64) [3]float64 {
	h, ok := heightAt(terrains, x, z)
	if !ok {
		return sea
	}
	if h < seaLevel {
		depth := math.Min((seaLevel-h)/6, 1)
		return mix(mix(shore, sea, 0.55), sea, depth)
	}
	east, _ := heightAt(terrains, x+step, z)
	west, _ := heightAt(terrains, x-step, z)
	north, _ := heightAt(terrains, x, z+step)
	south, _ := heightAt(terrains, x, z-step)
	dx, dz := (east-west)/(2*step), (north-south)/(2*step)
	// A light from the north-west, 45 degrees up.
	nx, ny, nz := -dx, 1.0, -dz
	l := (nx*-0.5 + ny*0.7071 + nz*0.5) / math.Sqrt(nx*nx+ny*ny+nz*nz)
	light := 0.55 + 0.6*math.Max(l, 0)
	above := h - seaLevel
	var c [3]float64
	switch {
	case above < 1.5:
		c = shore
	case above < 6:
		c = mix(shore, grass, (above-1.5)/4.5)
	case above < 80:
		c = mix(grass, rock, (above-40)/40)
	default:
		c = mix(rock, peak, math.Min((above-80)/150, 1))
	}
	for k := range c {
		c[k] = math.Min(c[k]*light, 255)
	}
	return c
}

func heightAt(terrains []Terrain, x, z float64) (float64, bool) {
	for _, t := range terrains {
		u := (x - float64(t.X)) / float64(t.Scale.X)
		v := (z - float64(t.Z)) / float64(t.Scale.Z)
		last := float64(t.Resolution - 1)
		if u < 0 || v < 0 || u > last || v > last {
			continue
		}
		i, j := int(u), int(v)
		i1, j1 := min(i+1, t.Resolution-1), min(j+1, t.Resolution-1)
		fu, fv := u-float64(i), v-float64(j)
		at := func(i, j int) float64 { return float64(t.Heights[j*t.Resolution+i]) }
		raw := (at(i, j)*(1-fu)+at(i1, j)*fu)*(1-fv) + (at(i, j1)*(1-fu)+at(i1, j1)*fu)*fv
		return float64(t.Y) + raw/heightUnit*float64(t.Scale.Y), true
	}
	return 0, false
}

func mix(a, b [3]float64, t float64) [3]float64 {
	t = math.Max(0, math.Min(t, 1))
	return [3]float64{a[0] + (b[0]-a[0])*t, a[1] + (b[1]-a[1])*t, a[2] + (b[2]-a[2])*t}
}

func writeTile(path string, img []uint8, side, tx, ty int) error {
	tile := image.NewNRGBA(image.Rect(0, 0, tileSize, tileSize))
	for y := range tileSize {
		for x := range tileSize {
			at := ((ty*tileSize+y)*side + tx*tileSize + x) * 3
			tile.SetNRGBA(x, y, color.NRGBA{img[at], img[at+1], img[at+2], 255})
		}
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	f, err := os.Create(path)
	if err != nil {
		return err
	}
	err = png.Encode(f, tile)
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	return err
}

func halve(img []uint8, side int) []uint8 {
	half := side / 2
	out := make([]uint8, half*half*3)
	for y := range half {
		for x := range half {
			for k := range 3 {
				sum := 0
				for _, d := range [][2]int{{0, 0}, {1, 0}, {0, 1}, {1, 1}} {
					sum += int(img[((2*y+d[1])*side+2*x+d[0])*3+k])
				}
				out[(y*half+x)*3+k] = uint8(sum / 4)
			}
		}
	}
	return out
}
