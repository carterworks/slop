// Package islandtest writes a made-up Big Walk install: a data bundle and metadata with a few
// puzzles, one radio station and one small terrain, in the layouts the game's data uses. Every
// name and number in it is made up.
package islandtest

import (
	"math"
	"os"
	"path/filepath"

	u "gbsp/games/big-walk/unity/unitytest"
)

// World is what Install writes, so that a test can change it first.
type World struct {
	Types          []u.Type
	PositionsBytes []byte
	GourdMaps      int
	TerrainScale   [3]float32
	// AreaStations is how many stations play the area's music from inside it.
	AreaStations int
	// BlockSize is the bundle's block size; blocks alternate stored and LZ4.
	BlockSize int
}

// The made-up puzzles: three on the map and one the map leaves out.
const (
	Alpha  = "gourdAlpha"
	Beta   = "gourdBeta"
	Gamma  = "gourdGamma"
	Hidden = "gourdHidden"

	StationKey   = "WaveChannelRadioOne"
	StationLabel = "Radio One"
)

func NewWorld() *World {
	gourdMapFields := []string{"refreshFlag", "positionData", "flagPrefab", "flagPrefabVariantChallenge", "gourdMapReferences", "revealSystem", "worldScaleOffset", "scale", "blacklist", "logVerbose", "initialized", "flags"}
	positions := (&u.Fields{}).Int(4).
		Int(100).Float(1).Float(2).Float(3).Bool(false).
		Int(101).Float(10).Float(0).Float(20).Bool(true).
		Int(104).Float(5).Float(0).Float(5).Bool(false).
		Int(103).Float(-30).Float(0).Float(-40).Bool(false).Bytes()
	return &World{
		Types: []u.Type{
			{Name: "GourdPositionData", Fields: []string{"gourdListings"}},
			{Name: "GourdListing", Nested: true, Fields: []string{"saveablePropName", "position", "isVariantChallenge"}},
			{Name: "GourdMap", Fields: gourdMapFields},
			{Name: "MusicSetter", Fields: []string{"musicGroup", "saveName", "color"}},
			{Name: "BroadcastStation", Fields: []string{"musicGroup", "madeUpField"}},
			{Name: "SaveablePropName", Fields: []string{"value__", "gourdNothing", Alpha, Beta, Gamma, Hidden, "gourdOnlyBlacklisted"}, Values: []int32{0, 100, 101, 103, 104, 120}},
			{Name: "SavableSystem", Fields: []string{"value__", "NotSaved", StationKey, "WaveChannelNightFm", "WaveGate"}, Values: []int32{0, 5, 6, 7}},
		},
		PositionsBytes: positions,
		GourdMaps:      1,
		TerrainScale:   [3]float32{32, 100, 32},
		AreaStations:   1,
		BlockSize:      512,
	}
}

var (
	none     = u.PPtr{}
	identity = [4]float32{0, 0, 0, 1}
	unit     = [3]float32{1, 1, 1}
)

// Install writes the world into dir as an install folder.
func (w *World) Install(dir string) error {
	data := filepath.Join(dir, "Made Up_Data")
	if err := os.MkdirAll(filepath.Join(data, "il2cpp_data", "Metadata"), 0o755); err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(data, "il2cpp_data", "Metadata", "global-metadata.dat"), u.Metadata(w.Types), 0o644); err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(data, "data.unity3d"), w.Bundle(), 0o644)
}

func (w *World) Bundle() []byte {
	scripts := u.Serialized([]u.Object{
		{PathID: 1, Class: u.ClassMonoScript, Data: u.Script("GourdPositionData", "", "Assembly-CSharp")},
		{PathID: 2, Class: u.ClassMonoScript, Data: u.Script("GourdMap", "", "Assembly-CSharp")},
		{PathID: 3, Class: u.ClassMonoScript, Data: u.Script("BroadcastStation", "", "Assembly-CSharp")},
		{PathID: 4, Class: u.ClassMonoScript, Data: u.Script("MusicSetter", "", "Assembly-CSharp")},
		{PathID: 5, Class: u.ClassMonoScript, Data: u.Script("GourdMap", "", "Some.Other.Assembly")},
		{PathID: 6, Class: u.ClassMonoScript, Data: u.Script("MusicGroup", "", "Assembly-CSharp")},
	}, nil)
	shared := u.Serialized([]u.Object{
		{PathID: 10, Class: u.ClassMonoBehaviour, Data: u.Behaviour(none, u.PPtr{File: 1, PathID: 1}, "Positions", w.PositionsBytes)},
	}, []string{"globalgamemanagers.assets"})

	gourdMap := (&u.Fields{}).PPtr(u.PPtr{File: 2, PathID: 10}).PPtr(none).PPtr(none).
		Int(1).Int(100).PPtr(none).PPtr(none).
		PPtr(none).Int(0).Int(0).
		Float(0).Float(50).Float(0).
		Float(0.01).Float(0.01).Float(0.01).
		Int(2).Int(104).Int(120).
		Bool(false).Bytes()
	half := float32(math.Sqrt(0.5))
	objects := []u.Object{
		{PathID: 21, Class: u.ClassTransform, Data: u.Transform(u.PPtr{PathID: 20}, identity, [3]float32{}, unit, nil, none)},
		{PathID: 30, Class: u.ClassGameObject, Data: u.GameObject([]u.PPtr{{PathID: 31}, {PathID: 32}}, "Area")},
		// The area is turned a quarter about y, so its station's local x becomes the world's -z.
		{PathID: 31, Class: u.ClassTransform, Data: u.Transform(u.PPtr{PathID: 30}, [4]float32{0, half, 0, half}, [3]float32{100, 0, 100}, unit, []u.PPtr{{PathID: 34}}, none)},
		{PathID: 32, Class: u.ClassMonoBehaviour, Data: u.Behaviour(u.PPtr{PathID: 30}, u.PPtr{File: 1, PathID: 4}, "", (&u.Fields{}).PPtr(u.PPtr{PathID: 40}).Int(5).Float(1).Float(0.5).Float(0).Float(1).Bytes())},
		{PathID: 33, Class: u.ClassGameObject, Data: u.GameObject([]u.PPtr{{PathID: 34}, {PathID: 35}}, "Station")},
		{PathID: 34, Class: u.ClassTransform, Data: u.Transform(u.PPtr{PathID: 33}, identity, [3]float32{10, 0, 0}, unit, nil, u.PPtr{PathID: 31})},
		{PathID: 35, Class: u.ClassMonoBehaviour, Data: u.Behaviour(u.PPtr{PathID: 33}, u.PPtr{File: 1, PathID: 3}, "", (&u.Fields{}).PPtr(u.PPtr{PathID: 40}).Int(0).Bytes())},
		// A copy of the station away from the area that plays its music.
		{PathID: 36, Class: u.ClassGameObject, Data: u.GameObject([]u.PPtr{{PathID: 37}, {PathID: 38}}, "Copy")},
		{PathID: 37, Class: u.ClassTransform, Data: u.Transform(u.PPtr{PathID: 36}, identity, [3]float32{500, 0, 500}, unit, nil, none)},
		{PathID: 38, Class: u.ClassMonoBehaviour, Data: u.Behaviour(u.PPtr{PathID: 36}, u.PPtr{File: 1, PathID: 3}, "", (&u.Fields{}).PPtr(u.PPtr{PathID: 40}).Int(0).Bytes())},
		{PathID: 40, Class: u.ClassMonoBehaviour, Data: u.Behaviour(none, u.PPtr{File: 1, PathID: 6}, "Group", nil)},
		{PathID: 50, Class: u.ClassGameObject, Data: u.GameObject([]u.PPtr{{PathID: 51}, {PathID: 52}}, "Ground")},
		{PathID: 51, Class: u.ClassTransform, Data: u.Transform(u.PPtr{PathID: 50}, identity, [3]float32{-64, -5, -64}, unit, nil, none)},
		{PathID: 52, Class: u.ClassTerrain, Data: u.Terrain(u.PPtr{PathID: 50}, u.PPtr{File: 3, PathID: 60})},
	}
	for i := 1; i < w.AreaStations; i++ {
		id := int64(200 + 10*i)
		objects = append(objects,
			u.Object{PathID: id, Class: u.ClassGameObject, Data: u.GameObject([]u.PPtr{{PathID: id + 1}, {PathID: id + 2}}, "Another")},
			u.Object{PathID: id + 1, Class: u.ClassTransform, Data: u.Transform(u.PPtr{PathID: id}, identity, [3]float32{0, 0, 5}, unit, nil, u.PPtr{PathID: 31})},
			u.Object{PathID: id + 2, Class: u.ClassMonoBehaviour, Data: u.Behaviour(u.PPtr{PathID: id}, u.PPtr{File: 1, PathID: 3}, "", (&u.Fields{}).PPtr(u.PPtr{PathID: 40}).Int(0).Bytes())})
	}
	for i := range w.GourdMaps {
		id := int64(20 + 100*i)
		objects = append(objects,
			u.Object{PathID: id, Class: u.ClassGameObject, Data: u.GameObject([]u.PPtr{{PathID: 21}, {PathID: id + 2}}, "Map")},
			u.Object{PathID: id + 2, Class: u.ClassMonoBehaviour, Data: u.Behaviour(u.PPtr{PathID: id}, u.PPtr{File: 1, PathID: 2}, "", gourdMap)})
	}
	level := u.Serialized(objects, []string{"globalgamemanagers.assets", "sharedassets0.assets", "sharedassets1.assets"})

	heights := make([]uint16, 25)
	for i := range heights {
		heights[i] = uint16(i * 600)
	}
	terrain := u.Serialized([]u.Object{
		{PathID: 60, Class: u.ClassTerrainData, Data: u.TerrainData("Ground", 5, heights, w.TerrainScale)},
	}, nil)
	return u.Bundle([]u.File{
		{Path: "globalgamemanagers.assets", Data: scripts},
		{Path: "sharedassets0.assets", Data: shared},
		{Path: "level0", Data: level},
		{Path: "sharedassets1.assets", Data: terrain},
		{Path: "sharedassets1.assets.resS", Data: []byte("streamed data a reader skips")},
	}, w.BlockSize)
}
