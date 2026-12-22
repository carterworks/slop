package unity

import (
	"encoding/binary"
	"math"
)

// Heightmap is a terrain's heights, Resolution by Resolution samples from the terrain's corner,
// row by row along z, each from 0 to 1 of Scale.Y; samples are Scale.X and Scale.Z apart.
type Heightmap struct {
	Resolution int
	Heights    []uint16
	Scale      Vector3
}

const (
	maxHeightmapResolution = 4097
	// maxScale keeps a terrain's size, in metres, far beyond any island and far below overflow.
	maxScale = 1 << 16
)

// ParseHeightmap finds the heightmap in a TerrainData. The fields before it change with every
// Unity version, so it is found by its own shape instead: a run of resolution² heights, the
// holes and their levels, two tables, and then the resolution itself, which must agree. A
// TerrainData where that shape is found twice is refused.
func ParseHeightmap(b []byte) (Heightmap, error) {
	found, res := -1, 0
	for at := 0; at+4 <= len(b); at += 4 {
		n := binary.LittleEndian.Uint32(b[at:])
		r := int(math.Sqrt(float64(n)))
		if r < 2 || r > maxHeightmapResolution || r*r != int(n) {
			continue
		}
		if _, ok := heightmapAt(b, at, r); ok {
			if found >= 0 {
				return Heightmap{}, formatError("two heightmaps in the terrain")
			}
			found, res = at, r
		}
	}
	if found < 0 {
		return Heightmap{}, formatError("no heightmap in the terrain")
	}
	scale, _ := heightmapAt(b, found, res)
	h := Heightmap{Resolution: res, Heights: make([]uint16, res*res), Scale: scale}
	for i := range h.Heights {
		h.Heights[i] = binary.LittleEndian.Uint16(b[found+4+i*2:])
	}
	return h, nil
}

// heightmapAt checks the heightmap's shape at a place and returns its scale.
func heightmapAt(b []byte, at, res int) (Vector3, bool) {
	c := cursor{b: b, pos: at, le: true}
	c.take(c.count(2) * 2)
	c.align(4)
	if c.count(1) != (res-1)*(res-1) {
		return Vector3{}, false
	}
	c.take((res - 1) * (res - 1))
	c.align(4)
	c.take(c.count(1))
	c.align(4)
	c.u8()
	c.align(4)
	c.take(c.count(4) * 4)
	c.take(c.count(4) * 4)
	if int(c.i32()) != res {
		return Vector3{}, false
	}
	c.i32()
	scale := c.vector3()
	ok := c.err == nil
	for _, f := range []float32{scale.X, scale.Y, scale.Z} {
		ok = ok && f > 0 && f <= maxScale
	}
	return scale, ok
}
