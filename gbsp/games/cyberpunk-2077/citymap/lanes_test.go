package citymap

import (
	"encoding/binary"
	"fmt"
	"math"
	"testing"

	"gbsp/games/cyberpunk-2077/archive"
	"gbsp/games/cyberpunk-2077/cr2w"
)

// The traffic system's lanes are independent of the map's meshes, which
// makes their centre lines a check on where the map draws roads.
const (
	lanePolygons = `base\worlds\03_night_city\sectors\_generated\traffic\all.lane_polygons`
	lanePersist  = `base\worlds\03_night_city\sectors\_generated\traffic\all.traffic_persistent`
	laneRoad     = 16
	lanePavement = 8
)

// roadLanes returns the centre line of every lane the traffic data marks as
// road and not pavement.
func roadLanes(t *testing.T, set *archive.Install) [][][2]float64 {
	t.Helper()
	flags := laneFlags(t, set)
	lanes := laneLines(t, set)
	if len(lanes) != len(flags) {
		t.Fatalf("%d lane polygons but %d lanes", len(lanes), len(flags))
	}
	var out [][][2]float64
	for i, l := range lanes {
		if flags[i]&laneRoad != 0 && flags[i]&lanePavement == 0 && len(l) > 0 {
			out = append(out, l)
		}
	}
	return out
}

func laneFlags(t *testing.T, set *archive.Install) []uint64 {
	data, err := set.Read(lanePersist)
	if err != nil {
		t.Fatal(err)
	}
	res, err := parseExport(data, "worldTrafficPersistentResource")
	if err != nil {
		t.Fatal(err)
	}
	persist, _, err := res.f.Props(res.get("data"))
	if err != nil {
		t.Fatal(err)
	}
	n, elems, err := cr2w.Array(cr2w.Get(persist, "lanes"), 3)
	if err != nil {
		t.Fatal(err)
	}
	flags := make([]uint64, n)
	for i := range flags {
		var lane []cr2w.Prop
		if lane, elems, err = res.f.Props(elems); err != nil {
			t.Fatal(err)
		}
		if flags[i], err = integer(cr2w.Get(lane, "flags")); err != nil {
			t.Fatal(err)
		}
	}
	return flags
}

// laneLines reads the lane polygon resource, whose data follows its
// properties as a count of lanes, then per lane its index, its centre line
// as XYZ floats and its outline as XY floats, each list after a CR2W
// variable-length count.
func laneLines(t *testing.T, set *archive.Install) [][][2]float64 {
	data, err := set.Read(lanePolygons)
	if err != nil {
		t.Fatal(err)
	}
	f, err := cr2w.Parse(data)
	if err != nil {
		t.Fatal(err)
	}
	_, b, err := f.Props(f.Exports[0].Data)
	if err != nil {
		t.Fatal(err)
	}
	n, b, err := cr2w.Array(b, 4)
	if err != nil {
		t.Fatal(err)
	}
	lanes := make([][][2]float64, n)
	for i := range lanes {
		if len(b) < 2 || int(binary.LittleEndian.Uint16(b)) != i {
			t.Fatalf("lane %d: index missing", i)
		}
		b = b[2:]
		var line []float64
		if line, b, err = floatList(b, 3); err != nil {
			t.Fatalf("lane %d: %v", i, err)
		}
		for k := 0; k < len(line); k += 3 {
			lanes[i] = append(lanes[i], [2]float64{line[k], line[k+1]})
		}
		if _, b, err = floatList(b, 2); err != nil {
			t.Fatalf("lane %d: %v", i, err)
		}
	}
	if len(b) != 0 {
		t.Fatalf("%d bytes after the lanes", len(b))
	}
	return lanes
}

func floatList(b []byte, dims int) ([]float64, []byte, error) {
	if len(b) == 0 {
		return nil, nil, errFormat
	}
	n, p := int(b[0]&0x3f), 1
	for shift, more := 6, b[0]&0x40 != 0; more; shift += 7 {
		if p >= len(b) || shift > 27 {
			return nil, nil, errFormat
		}
		n |= int(b[p]&0x7f) << shift
		more = b[p]&0x80 != 0
		p++
	}
	b = b[p:]
	if n*dims*4 > len(b) {
		return nil, nil, fmt.Errorf("%d points past the end", n)
	}
	out := make([]float64, n*dims)
	for i := range out {
		out[i] = float64(math.Float32frombits(binary.LittleEndian.Uint32(b[4*i:])))
	}
	return out, b[4*len(out):], nil
}

// roadSamples picks about count points from the middle of road lanes.
func roadSamples(t *testing.T, set *archive.Install, count int) [][2]float64 {
	lanes := roadLanes(t, set)
	step := max(1, len(lanes)/count)
	var out [][2]float64
	for i := 0; i < len(lanes); i += step {
		out = append(out, lanes[i][len(lanes[i])/2])
	}
	return out
}

func inTriangle(p [2]float64, tri []float32) bool {
	side := func(i, j int) float64 {
		ax, ay := float64(tri[2*i]), float64(tri[2*i+1])
		bx, by := float64(tri[2*j]), float64(tri[2*j+1])
		return (bx-ax)*(p[1]-ay) - (by-ay)*(p[0]-ax)
	}
	a, b, c := side(0, 1), side(1, 2), side(2, 0)
	return (a >= 0 && b >= 0 && c >= 0) || (a <= 0 && b <= 0 && c <= 0)
}

func TestRealRoadLanesLieOnTheRoadMesh(t *testing.T) {
	set := gameSet(t)
	g := gameGeometry(t)
	samples := roadSamples(t, set, 300)
	hits := 0
	for _, p := range samples {
		for i := 0; i < len(g[layerRoads]); i += 6 {
			if inTriangle(p, g[layerRoads][i:i+6]) {
				hits++
				break
			}
		}
	}
	t.Logf("%d of %d road lane centres on the road mesh", hits, len(samples))
	if hits < len(samples)*9/10 {
		t.Errorf("only %d of %d road lane centres lie on the road mesh", hits, len(samples))
	}
}
