package sim

import "math"

const worldSize = 1024.0

type place struct {
	ID   string  `json:"id"`
	Name string  `json:"name"`
	X    float64 `json:"x"`
	Z    float64 `json:"z"`
}

var places = []place{
	{"fishmarket", "Fishmarket", 300, 330},
	{"lantern-tower", "Lantern Tower", 180, 600},
	{"clockmakers-row", "Clockmakers Row", 420, 560},
	{"tidemill", "Tidemill", 700, 450},
	{"chapel-steps", "Chapel Steps", 560, 800},
	{"ropewalk", "Ropewalk", 850, 700},
	{"customs-house", "Customs House", 480, 360},
	{"ferry-landing", "Ferry Landing", 620, 350},
}

var roads = [][2]int{{0, 6}, {6, 7}, {6, 2}, {0, 1}, {1, 2}, {2, 4}, {2, 3}, {3, 7}, {3, 5}, {4, 5}}

var neighbours = func() [][]int {
	n := make([][]int, len(places))
	for _, r := range roads {
		n[r[0]] = append(n[r[0]], r[1])
		n[r[1]] = append(n[r[1]], r[0])
	}
	return n
}()

type rect struct{ x0, z0, x1, z1 float64 }

var buildings = func() []rect {
	offsets := [][4]float64{{12, 10, 30, 20}, {-44, -6, 24, 28}, {8, -36, 26, 18}}
	var out []rect
	for _, p := range places {
		for _, o := range offsets {
			out = append(out, rect{p.X + o[0], p.Z + o[1], p.X + o[0] + o[2], p.Z + o[1] + o[3]})
		}
	}
	return out
}()

func coastZ(x float64) float64 { return 280 + 30*math.Sin(x/90) }

const ferryPeriod = 240.0

func ferryAt(t, phase float64) (x, z, heading float64) {
	a := 2*math.Pi*t/ferryPeriod + phase
	return 500 + 300*math.Cos(a), 130 + 70*math.Sin(a), bearing(-300*math.Sin(a), 70*math.Cos(a))
}

// bearing is degrees clockwise from north (+z), in [0, 360).
func bearing(dx, dz float64) float64 {
	return math.Mod(math.Atan2(dx, dz)*180/math.Pi+360, 360)
}

type walker struct {
	x, z, heading float64
	at            int
	route         []int
	speed         float64
}

func newWalker(at int, speed float64) walker {
	return walker{x: places[at].X, z: places[at].Z, at: at, speed: speed}
}

func (w *walker) advance(secs float64, arrived func(place int)) {
	left := w.speed * secs
	for len(w.route) > 0 {
		target := places[w.route[0]]
		dx, dz := target.X-w.x, target.Z-w.z
		dist := math.Hypot(dx, dz)
		w.heading = bearing(dx, dz)
		if left < dist {
			w.x += dx / dist * left
			w.z += dz / dist * left
			return
		}
		left -= dist
		w.x, w.z, w.at = target.X, target.Z, w.route[0]
		w.route = w.route[1:]
		arrived(w.at)
	}
}

// routeTo is the road path with the fewest hops, without the starting place.
func routeTo(from, to int) []int {
	prev := map[int]int{from: from}
	for queue := []int{from}; len(queue) > 0; queue = queue[1:] {
		for _, n := range neighbours[queue[0]] {
			if _, seen := prev[n]; !seen {
				prev[n] = queue[0]
				queue = append(queue, n)
			}
		}
	}
	var path []int
	for at := to; at != from; at = prev[at] {
		path = append([]int{at}, path...)
	}
	return path
}
