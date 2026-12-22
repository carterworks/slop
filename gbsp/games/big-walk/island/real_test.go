package island

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"testing"

	"gbsp/games/big-walk/unity"
)

// GBSP_BIG_WALK_INSTALL points at a real install. Where the adapter has run there, its own
// lists are the ground truth: the same puzzles and stations, in the same places, with the same
// names.
func TestTheRealIslandMatchesTheAdapter(t *testing.T) {
	install := os.Getenv("GBSP_BIG_WALK_INSTALL")
	if install == "" {
		t.Skip("set GBSP_BIG_WALK_INSTALL to a Big Walk install folder")
	}
	got, err := Read(install)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("%d puzzles, %d hidden, %d stations, %d terrains", len(got.Puzzles), len(got.Hidden), len(got.Stations), len(got.Terrains))

	var puzzles []Puzzle
	if !readJSON(t, filepath.Join(install, "BepInEx/config/minimap/puzzles.json"), &puzzles) {
		return
	}
	if len(puzzles) != len(got.Puzzles) {
		t.Fatalf("%d puzzles, the adapter has %d", len(got.Puzzles), len(puzzles))
	}
	for i, want := range puzzles {
		g := got.Puzzles[i]
		if g.Name != want.Name || g.Variant != want.Variant || far(g.X, want.X) || far(g.Z, want.Z) {
			t.Errorf("puzzle %d differs from the adapter's", i)
		}
	}
	var stations []Station
	if !readJSON(t, filepath.Join(install, "BepInEx/config/minimap/stations.json"), &stations) {
		return
	}
	if len(stations) != len(got.Stations) {
		t.Fatalf("%d stations, the adapter has %d", len(got.Stations), len(stations))
	}
	for _, want := range stations {
		found := false
		for _, g := range got.Stations {
			found = found || (g.Name == want.Name && g.Color == want.Color && !far(g.X, want.X) && !far(g.Z, want.Z))
		}
		if !found {
			t.Errorf("a station of the adapter's is not read the same")
		}
	}
}

func far(a, b float32) bool { return math.Abs(float64(a-b)) > 0.01 }

func readJSON(t *testing.T, path string, v any) bool {
	data, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		t.Logf("no %s: the adapter has not run here, so nothing to compare with", filepath.Base(path))
		return false
	}
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(data, v); err != nil {
		t.Fatal(err)
	}
	return true
}

// The game's signs that show coordinates keep, in the data, the text the game's editor last wrote
// on them for their targets. The rule read from the code must give that text for the signs the
// editor last wrote under the same constants; a sign written under older ones holds other numbers.
func TestTheRealCoordinatesMatchTheGamesSigns(t *testing.T) {
	install := os.Getenv("GBSP_BIG_WALK_INSTALL")
	if install == "" {
		t.Skip("set GBSP_BIG_WALK_INSTALL to a Big Walk install folder")
	}
	c, err := ReadCoordinates(install)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("coordinates %+v", c)
	bundlePath, _, _ := Files(install)
	f, err := os.Open(bundlePath)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	info, _ := f.Stat()
	b, err := unity.OpenBundle(f, info.Size())
	if err != nil {
		t.Fatal(err)
	}
	files, err := unity.OpenFiles(b)
	if err != nil {
		t.Fatal(err)
	}
	signs, err := files.Behaviours(assembly, "CoordinatesHelper")
	if err != nil {
		t.Fatal(err)
	}
	turn := c.North * math.Pi / 180
	text := func(file string, target unity.PPtr) string {
		s, o, ok := files.Object(unity.Ref{File: file, PathID: target.PathID})
		if !ok {
			t.Fatal("a sign's target is missing")
		}
		data, _ := s.Read(o, 1<<20)
		tr, err := unity.ParseTransform(data, s.ClassID(o) == unity.ClassRectTransform)
		if err != nil {
			t.Fatal(err)
		}
		chain, err := files.Chain(file, tr.GameObject)
		if err != nil {
			t.Fatal(err)
		}
		p, _ := unity.WorldPosition(chain)
		x, z := float64(p.X), float64(p.Z)
		east := x*math.Cos(turn) + z*math.Sin(turn)
		north := -x*math.Sin(turn) + z*math.Cos(turn)
		return fmt.Sprint(int(c.ZAt)+int(math.Floor(-north)), c.Separator, int(c.XAt)+int(math.Floor(east)))
	}
	matched := 0
	for _, sign := range signs {
		var fc cursor
		fc.b = sign.Fields
		pair := fc.u32() == 1
		targetA, targetB, written := fc.pptr(), fc.pptr(), fc.pptr()
		want := text(sign.File, targetA)
		if pair {
			want += "\n" + text(sign.File, targetB)
		}
		data, err := files.Read(unity.Ref{File: sign.File, PathID: written.PathID}, unity.ClassMonoBehaviour, 1<<20)
		if err != nil {
			t.Fatal(err)
		}
		if bytes.Contains(data, append(binary.LittleEndian.AppendUint32(nil, uint32(len(want))), want...)) {
			matched++
		}
	}
	t.Logf("%d of %d signs hold the rule's text", matched, len(signs))
	if matched*2 < len(signs) {
		t.Errorf("only %d of %d signs hold the text the rule gives", matched, len(signs))
	}
}
