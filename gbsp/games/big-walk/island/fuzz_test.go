package island

import (
	"bytes"
	"math"
	"testing"

	"gbsp/games/big-walk/island/islandtest"
	u "gbsp/games/big-walk/unity/unitytest"
)

// The world is one stored block, so mutations reach the reader's own logic and not only LZ4's.
func FuzzIsland(f *testing.F) {
	w := islandtest.NewWorld()
	w.BlockSize = 1 << 30
	meta := u.Metadata(w.Types)
	f.Add(w.Bundle())
	f.Fuzz(func(t *testing.T, data []byte) {
		is, err := read(bytes.NewReader(data), int64(len(data)), meta)
		if err != nil {
			return
		}
		m := Bounds(is.Terrains)
		for _, v := range []float32{m.MinX, m.MinZ, m.Size} {
			if math.IsNaN(float64(v)) || math.IsInf(float64(v), 0) {
				t.Fatalf("map %+v", m)
			}
		}
		for _, x := range []float64{float64(m.MinX), float64(m.MinX + m.Size/2)} {
			heightAt(is.Terrains, x, float64(m.MinZ+m.Size/2))
		}
	})
}
