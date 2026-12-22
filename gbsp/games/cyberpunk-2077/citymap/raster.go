package citymap

import "math"

// subRows is how many evenly spaced lines sample each pixel row. Along a
// line, coverage is exact; down a row, the midpoint rule is exact for
// straight edges except where an edge ends inside the row.
const subRows = 4

// coverage accumulates how much of each pixel of a w×h grid triangles
// cover. Overlapping triangles add up, so readers clamp at one.
type coverage struct {
	w, h int
	a    []float32
}

func newCoverage(w, h int) *coverage {
	return &coverage{w, h, make([]float32, w*h)}
}

func (c *coverage) clear() { clear(c.a) }

// fill adds a triangle given in pixels as x0, y0, x1, y1, x2, y2.
func (c *coverage) fill(p []float64) {
	h := float64(c.h)
	top := min(max(0, math.Floor(min(p[1], p[3], p[5]))), h)
	bottom := min(h, math.Ceil(max(p[1], p[3], p[5])))
	for row := int(top); row < int(bottom); row++ {
		for s := range subRows {
			y := float64(row) + (float64(s)+0.5)/subRows
			left, right := math.Inf(1), math.Inf(-1)
			for i := range 3 {
				ax, ay, bx, by := p[2*i], p[2*i+1], p[(2*i+2)%6], p[(2*i+3)%6]
				if (ay <= y) == (by <= y) {
					continue
				}
				x := ax + (y-ay)*(bx-ax)/(by-ay)
				left, right = min(left, x), max(right, x)
			}
			c.span(row, left, right)
		}
	}
}

// span adds one sub-row's share of coverage from x = left to x = right.
func (c *coverage) span(row int, left, right float64) {
	left, right = max(left, 0), min(right, float64(c.w))
	if !(left < right) {
		return
	}
	const w = 1.0 / subRows
	line := c.a[row*c.w : (row+1)*c.w]
	i, j := int(left), int(right)
	if i == j {
		line[i] += float32(w * (right - left))
		return
	}
	line[i] += float32(w * (float64(i+1) - left))
	for k := i + 1; k < j; k++ {
		line[k] += w
	}
	if j < c.w {
		line[j] += float32(w * (right - float64(j)))
	}
}
