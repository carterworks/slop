package island_test

import (
	"bytes"
	"errors"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"testing"

	"gbsp/games/big-walk/island"
	"gbsp/games/big-walk/island/islandtest"
	"gbsp/games/big-walk/unity"
)

func install(t *testing.T, w *islandtest.World) string {
	t.Helper()
	dir := t.TempDir()
	if err := w.Install(dir); err != nil {
		t.Fatal(err)
	}
	return dir
}

func TestTheIslandIsReadFromTheGameData(t *testing.T) {
	got, err := island.Read(install(t, islandtest.NewWorld()))
	if err != nil {
		t.Fatal(err)
	}
	wantPuzzles := []island.Puzzle{
		{Name: islandtest.Alpha, X: 1, Z: 3},
		{Name: islandtest.Beta, X: 10, Z: 20, Variant: true},
		{Name: islandtest.Gamma, X: -30, Z: -40},
	}
	if !reflect.DeepEqual(got.Puzzles, wantPuzzles) {
		t.Errorf("puzzles %+v", got.Puzzles)
	}
	if !slices.Equal(got.Hidden, []string{islandtest.Hidden}) {
		t.Errorf("hidden %v", got.Hidden)
	}
	if len(got.Stations) != 1 {
		t.Fatalf("stations %+v", got.Stations)
	}
	s := got.Stations[0]
	if s.Name != islandtest.StationLabel || s.Key != islandtest.StationKey || s.Color != "#ff7f00" ||
		far(s.X, 100) || far(s.Z, 90) {
		t.Errorf("station %+v", s)
	}
	if len(got.Terrains) != 1 || got.Terrains[0].X != -64 || got.Terrains[0].Y != -5 || got.Terrains[0].Resolution != 5 {
		t.Errorf("terrains %+v", got.Terrains)
	}
}

func far(a, b float32) bool { return a-b > 0.001 || b-a > 0.001 }

func TestAnInstallWithoutDataIsNotFound(t *testing.T) {
	if _, err := island.Read(t.TempDir()); !errors.Is(err, island.ErrNotFound) {
		t.Fatalf("err = %v", err)
	}
}

func TestDataTheReaderDoesNotKnowIsRefused(t *testing.T) {
	for name, change := range map[string]func(w *islandtest.World){
		"a field added to a listing": func(w *islandtest.World) {
			w.Types[1].Fields = append(w.Types[1].Fields, "added")
		},
		"two in-world maps": func(w *islandtest.World) { w.GourdMaps = 2 },
		"no in-world map":   func(w *islandtest.World) { w.GourdMaps = 0 },
		"listings of another size": func(w *islandtest.World) {
			w.PositionsBytes = append(w.PositionsBytes, 0, 0, 0, 0)
		},
		"a listing with an unknown name": func(w *islandtest.World) {
			w.PositionsBytes[4] = 99
		},
		"an enum that is gone": func(w *islandtest.World) {
			w.Types = w.Types[:len(w.Types)-1]
		},
		"a terrain of endless size": func(w *islandtest.World) {
			w.TerrainScale[0] = float32(math.Inf(1))
		},
		"a terrain of no height": func(w *islandtest.World) {
			w.TerrainScale[1] = float32(math.NaN())
		},
		"two stations of one name": func(w *islandtest.World) { w.AreaStations = 2 },
		"a station that shares no word with another system": func(w *islandtest.World) {
			systems := &w.Types[len(w.Types)-1]
			systems.Fields, systems.Values = []string{"value__", "NotSaved", islandtest.StationKey, "OtherNightFm"}, []int32{0, 5, 6}
		},
	} {
		w := islandtest.NewWorld()
		change(w)
		if _, err := island.Read(install(t, w)); !errors.Is(err, unity.ErrFormat) {
			t.Errorf("%s: err = %v, want ErrFormat", name, err)
		}
	}
}

func TestADamagedBundleIsRefusedOrReadWithoutPanic(t *testing.T) {
	w := islandtest.NewWorld()
	dir := install(t, w)
	bundle, _, _ := island.Files(dir)
	good := w.Bundle()
	for i := 0; i < len(good); i += 3 {
		damaged := bytes.Clone(good)
		damaged[i] ^= 0xFF
		if err := os.WriteFile(bundle, damaged, 0o644); err != nil {
			t.Fatal(err)
		}
		island.Read(dir)
	}
}

func TestTheMapCoversTheTerrainAndIsDrawnAsTiles(t *testing.T) {
	is, err := island.Read(install(t, islandtest.NewWorld()))
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	var last float64
	m, err := island.RenderTiles(dir, is.Terrains, 0, func(p float64) {
		if p < last || p > 1 {
			t.Errorf("progress went from %v to %v", last, p)
		}
		last = p
	})
	if err != nil {
		t.Fatal(err)
	}
	if m != (island.Map{MinX: -64, MinZ: -64, Size: 128, MaxZoom: 0}) {
		t.Fatalf("map %+v", m)
	}
	if _, err := os.Stat(filepath.Join(dir, "0", "0", "0.png")); err != nil {
		t.Fatal(err)
	}
}

func TestBoundsAreTheAdaptersSquare(t *testing.T) {
	t1 := island.Terrain{X: -512, Z: -256, Heightmap: unity.Heightmap{Resolution: 1025, Scale: unity.Vector3{X: 0.5, Y: 1, Z: 0.5}}}
	t2 := t1
	t2.X = 0
	m := island.Bounds([]island.Terrain{t1, t2})
	if m != (island.Map{MinX: -512, MinZ: -512, Size: 1024, MaxZoom: 3}) {
		t.Fatalf("map %+v", m)
	}
}

func TestStationLabelsFollowTheAdaptersRule(t *testing.T) {
	for key, want := range map[string]string{
		"WaveChannelRadioOne": "Radio One",
		"WaveChannelNightFm":  "Night FM",
		"WaveChannelABC":      "ABC",
		"SomethingElseEntir":  "Something Else Entir",
	} {
		if got := island.Label(key, "WaveChannel"); got != want {
			t.Errorf("Label(%q) = %q, want %q", key, got, want)
		}
	}
}

func TestAnInstallFolderWithBracketsInItsPathIsFound(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "Games [fast]")
	if err := islandtest.NewWorld().Install(dir); err != nil {
		t.Fatal(err)
	}
	if _, err := island.Read(dir); err != nil {
		t.Fatal(err)
	}
}

func TestAStationsNameStartsAtTheWordWhereItsKeyPartsFromTheOtherSystems(t *testing.T) {
	for _, c := range []struct {
		key, other, want string
	}{
		{"WaveChannelAJQ", "WaveChannelAmbient", "AJQ"},
		{"WaveChannelGullFm", "WaveChannelGullhall", "Gull FM"},
		{"WaveChannel7", "WaveChannelNightFm", "7"},
	} {
		w := islandtest.NewWorld()
		systems := &w.Types[len(w.Types)-1]
		systems.Fields, systems.Values = []string{"value__", "NotSaved", c.key, c.other}, []int32{0, 5, 6}
		got, err := island.Read(install(t, w))
		if err != nil || len(got.Stations) != 1 || got.Stations[0].Name != c.want {
			t.Errorf("%s beside %s: %+v, %v; want %q", c.key, c.other, got, err, c.want)
		}
	}
}
