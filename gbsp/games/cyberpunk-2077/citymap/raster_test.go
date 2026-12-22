package citymap

import (
	"math"
	"testing"
)

func TestFillCoversExactly(t *testing.T) {
	for name, tt := range map[string]struct {
		tris []float64
		want []float32 // 4×4, row by row
	}{
		"square on the pixel grid": {
			[]float64{1, 1, 3, 1, 3, 3, 1, 1, 3, 3, 1, 3},
			[]float32{
				0, 0, 0, 0,
				0, 1, 1, 0,
				0, 1, 1, 0,
				0, 0, 0, 0,
			},
		},
		"rectangle starting mid-pixel": {
			[]float64{0.5, 0, 2, 0, 2, 1, 0.5, 0, 2, 1, 0.5, 1},
			[]float32{
				0.5, 1, 0, 0,
				0, 0, 0, 0,
				0, 0, 0, 0,
				0, 0, 0, 0,
			},
		},
		"rectangle ending mid-row": {
			[]float64{0, 0, 1, 0, 1, 1.5, 0, 0, 1, 1.5, 0, 1.5},
			[]float32{
				1, 0, 0, 0,
				0.5, 0, 0, 0,
				0, 0, 0, 0,
				0, 0, 0, 0,
			},
		},
		"triangle reaching far past the canvas": {
			[]float64{-100, -100, 107, -100, -100, 107},
			[]float32{
				1, 1, 1, 1,
				1, 1, 1, 1,
				1, 1, 1, 1,
				1, 1, 1, 0.5,
			},
		},
	} {
		t.Run(name, func(t *testing.T) {
			c := newCoverage(4, 4)
			for i := 0; i < len(tt.tris); i += 6 {
				c.fill(tt.tris[i : i+6])
			}
			for i, want := range tt.want {
				if got := min(c.a[i], 1); math.Abs(float64(got-want)) > 1e-6 {
					t.Errorf("pixel (%d, %d) = %v, want %v", i%4, i/4, got, want)
				}
			}
		})
	}
}

func TestFillCoverageSumsToArea(t *testing.T) {
	c := newCoverage(8, 8)
	c.fill([]float64{0.3, 0.1, 7.7, 2.9, 2.2, 7.6})
	var sum float64
	for _, v := range c.a {
		sum += float64(v)
	}
	// Shoelace area of the triangle.
	area := math.Abs((7.7-0.3)*(7.6-0.1)-(2.2-0.3)*(2.9-0.1)) / 2
	if math.Abs(sum-area) > 1e-4 {
		t.Fatalf("coverage sums to %v, triangle area is %v", sum, area)
	}
}
