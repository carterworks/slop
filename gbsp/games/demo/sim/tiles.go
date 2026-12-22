package sim

import (
	"bytes"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"math"
	"os"
	"path/filepath"
	"time"
)

const (
	tileSize    = 256
	maxZoom     = 2
	renderDelay = 5
	roadWidth   = 6.0
)

var palette = color.Palette{
	color.RGBA{0x2b, 0x5d, 0x8a, 0xff},
	color.RGBA{0xc9, 0xd8, 0x9a, 0xff},
	color.RGBA{0xf2, 0xea, 0xd3, 0xff},
	color.RGBA{0x8c, 0x5a, 0x4a, 0xff},
}

const (
	water uint8 = iota
	land
	road
	building
)

func (g *Game) tilesDir() string { return g.adapterPath("tiles") }

// restoreMap keeps a map that is still on disk, and carries the render count over so a
// render after the tiles were deleted gets a version no earlier render had.
func (g *Game) restoreMap() {
	var m mapInfo
	data, err := os.ReadFile(g.adapterPath("map.json"))
	if err != nil || json.Unmarshal(data, &m) != nil {
		return
	}
	fmt.Sscanf(m.Version, "r%d", &g.renders)
	if _, err := os.Stat(g.tilesDir()); err == nil {
		g.mapInfo = &m
	}
}

func (g *Game) renderIfDue() error {
	if g.mapInfo != nil || g.elapsed < renderDelay*time.Second {
		return nil
	}
	for z := 0; z <= maxZoom; z++ {
		n := 1 << z
		img := drawWorld(tileSize * n)
		for x := range n {
			for y := range n {
				var buf bytes.Buffer
				tile := img.SubImage(image.Rect(x*tileSize, y*tileSize, (x+1)*tileSize, (y+1)*tileSize))
				if err := png.Encode(&buf, tile); err != nil {
					return err
				}
				if err := g.put(filepath.Join(g.tilesDir(), fmt.Sprint(z), fmt.Sprint(x), fmt.Sprintf("%d.png", y)), buf.Bytes()); err != nil {
					return err
				}
			}
		}
	}
	g.renders++
	m := mapInfo{Version: fmt.Sprintf("r%d", g.renders), MaxX: worldSize, MaxZ: worldSize, MaxZoom: maxZoom}
	data, err := json.Marshal(m)
	if err != nil {
		return err
	}
	if err := g.put(g.adapterPath("map.json"), append(data, '\n')); err != nil {
		return err
	}
	g.mapInfo = &m
	return nil
}

func drawWorld(size int) *image.Paletted {
	img := image.NewPaletted(image.Rect(0, 0, size, size), palette)
	scale := float64(size) / worldSize
	for px := range size {
		shore := int(math.Round((worldSize - coastZ((float64(px)+0.5)/scale)) * scale))
		for py := 0; py < shore && py < size; py++ {
			img.SetColorIndex(px, py, land)
		}
	}
	half := max(1, int(roadWidth*scale/2))
	for _, r := range roads {
		a, b := places[r[0]], places[r[1]]
		steps := int(math.Hypot(b.X-a.X, b.Z-a.Z) * scale * 2)
		for i := 0; i <= steps; i++ {
			f := float64(i) / float64(steps)
			cx, cy := toPixel(a.X+(b.X-a.X)*f, a.Z+(b.Z-a.Z)*f, scale)
			fill(img, cx-half, cy-half, cx+half, cy+half, road)
		}
	}
	for _, b := range buildings {
		x0, y1 := toPixel(b.x0, b.z0, scale)
		x1, y0 := toPixel(b.x1, b.z1, scale)
		fill(img, x0, y0, max(x1, x0+1), max(y1, y0+1), building)
	}
	return img
}

func toPixel(x, z, scale float64) (int, int) {
	return int(math.Round(x * scale)), int(math.Round((worldSize - z) * scale))
}

func fill(img *image.Paletted, x0, y0, x1, y1 int, index uint8) {
	for y := max(y0, 0); y < min(y1, img.Rect.Dy()); y++ {
		for x := max(x0, 0); x < min(x1, img.Rect.Dx()); x++ {
			img.SetColorIndex(x, y, index)
		}
	}
}
