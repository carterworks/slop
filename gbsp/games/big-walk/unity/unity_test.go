package unity_test

import (
	"bytes"
	"errors"
	"io"
	"math"
	"slices"
	"testing"

	"gbsp/games/big-walk/unity"
	"gbsp/games/big-walk/unity/unitytest"
)

func madeUpFiles() []unitytest.File {
	runs := bytes.Repeat([]byte("abc"), 300)
	runs = append(runs, bytes.Repeat([]byte{7}, 500)...)
	return []unitytest.File{
		{Path: "first", Data: []byte("a short file")},
		{Path: "second.assets", Data: runs},
		{Path: "empty"},
		{Path: "third", Data: bytes.Repeat([]byte("0123456789"), 77)},
	}
}

func openBundle(t testing.TB, data []byte) *unity.Bundle {
	t.Helper()
	b, err := unity.OpenBundle(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func TestABundleReadsBackWhatWasWritten(t *testing.T) {
	files := madeUpFiles()
	for _, blockSize := range []int{37, 100, 4096} {
		b := openBundle(t, unitytest.Bundle(files, blockSize))
		if len(b.Files) != len(files) {
			t.Fatalf("%d files, want %d", len(b.Files), len(files))
		}
		for _, want := range files {
			r, ok := b.Open(want.Path)
			if !ok {
				t.Fatalf("no %s", want.Path)
			}
			got, err := io.ReadAll(r)
			if err != nil || !bytes.Equal(got, want.Data) {
				t.Fatalf("block size %d: %s read back wrong: %v", blockSize, want.Path, err)
			}
		}
	}
}

func TestADamagedBundleIsRefusedOrReadWithoutPanic(t *testing.T) {
	good := unitytest.Bundle(madeUpFiles(), 64)
	try := func(data []byte) {
		b, err := unity.OpenBundle(bytes.NewReader(data), int64(len(data)))
		if err != nil {
			return
		}
		for _, f := range b.Files {
			r, _ := b.Open(f.Path)
			io.ReadAll(r)
		}
	}
	for n := range len(good) {
		try(good[:n])
	}
	for i := range good {
		for _, flip := range []byte{0xFF, 0x80, 0x01} {
			damaged := bytes.Clone(good)
			damaged[i] ^= flip
			try(damaged)
		}
	}
}

func TestABundleThatIsNotOneIsRefused(t *testing.T) {
	for name, data := range map[string][]byte{
		"empty":     {},
		"text":      []byte("UnityWeb\x00 something else entirely"),
		"truncated": unitytest.Bundle(madeUpFiles(), 64)[:40],
	} {
		if _, err := unity.OpenBundle(bytes.NewReader(data), int64(len(data))); !errors.Is(err, unity.ErrFormat) {
			t.Errorf("%s: err = %v, want ErrFormat", name, err)
		}
	}
}

func TestLZ4DecodesMatchesAndLiterals(t *testing.T) {
	data := append(bytes.Repeat([]byte{9}, 1000), []byte("then some literals at the end of it")...)
	files := []unitytest.File{{Path: "f", Data: data}}
	b := openBundle(t, unitytest.Bundle(files, 2000))
	r, _ := b.Open("f")
	got, _ := io.ReadAll(r)
	if !bytes.Equal(got, data) {
		t.Fatal("lz4 block read back wrong")
	}
	if packed := unitytest.LZ4(data); len(packed) > 100 {
		t.Fatalf("the writer did not use matches: %d bytes", len(packed))
	}
}

func madeUpSerialized() []byte {
	return unitytest.Serialized([]unitytest.Object{
		{PathID: 1, Class: unitytest.ClassMonoScript, Data: unitytest.Script("Thing", "", "Made.Up")},
		{PathID: 7, Class: unitytest.ClassGameObject, Data: unitytest.GameObject([]unitytest.PPtr{{PathID: 8}}, "Holder")},
		{PathID: 8, Class: unitytest.ClassTransform, Data: unitytest.Transform(unitytest.PPtr{PathID: 7}, [4]float32{0, 0, 0, 1}, [3]float32{1, 2, 3}, [3]float32{1, 1, 1}, nil, unitytest.PPtr{})},
		{PathID: 9, Class: unitytest.ClassMonoBehaviour, Data: unitytest.Behaviour(unitytest.PPtr{PathID: 7}, unitytest.PPtr{PathID: 1}, "", (&unitytest.Fields{}).Int(42).Bytes())},
	}, []string{"elsewhere.assets"})
}

func TestASerializedFileListsItsObjects(t *testing.T) {
	data := madeUpSerialized()
	s, err := unity.OpenSerialized(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(s.Externals, []string{"elsewhere.assets"}) || len(s.Objects) != 4 {
		t.Fatalf("externals %v, %d objects", s.Externals, len(s.Objects))
	}
	o, ok := s.Find(9)
	if !ok || s.ClassID(o) != unity.ClassMonoBehaviour {
		t.Fatal("behaviour not found")
	}
	raw, err := s.Read(o, 1<<10)
	if err != nil {
		t.Fatal(err)
	}
	m, err := unity.ParseBehaviour(raw)
	if err != nil || m.Script != (unity.PPtr{File: 0, PathID: 1}) || !bytes.Equal(m.Fields, []byte{42, 0, 0, 0}) {
		t.Fatalf("behaviour %+v, %v", m, err)
	}
	if _, err := s.Read(o, 4); err == nil {
		t.Fatal("an object over the limit was read")
	}
	so, _ := s.Find(1)
	raw, _ = s.Read(so, 1<<10)
	if sc, err := unity.ParseScript(raw); err != nil || sc.Class != "Thing" || sc.Assembly != "Made.Up" {
		t.Fatalf("script %+v, %v", sc, err)
	}
}

func TestADamagedSerializedFileIsRefusedOrReadWithoutPanic(t *testing.T) {
	good := madeUpSerialized()
	try := func(data []byte) {
		s, err := unity.OpenSerialized(bytes.NewReader(data), int64(len(data)))
		if err != nil {
			return
		}
		for _, o := range s.Objects {
			raw, err := s.Read(o, 1<<20)
			if err == nil {
				unity.ParseBehaviour(raw)
				unity.ParseScript(raw)
				unity.ParseGameObject(raw)
				unity.ParseTransform(raw, true)
			}
		}
	}
	for n := range len(good) {
		try(good[:n])
	}
	for i := range good {
		for _, flip := range []byte{0xFF, 0x80, 0x01} {
			damaged := bytes.Clone(good)
			damaged[i] ^= flip
			try(damaged)
		}
	}
}

func madeUpMetadata() []byte {
	return unitytest.Metadata([]unitytest.Type{
		{Name: "Plain", Fields: []string{"one", "two"}},
		{Name: "Inner", Nested: true, Fields: []string{"a"}},
		{Name: "Colour", Fields: []string{"value__", "Red", "Green", "Far", "Below"}, Values: []int32{0, 5, 100000, -3}},
		{Name: "Twice", Namespace: "A"},
		{Name: "Twice", Namespace: "B"},
	})
}

func TestMetadataNamesTypesFieldsAndEnums(t *testing.T) {
	m, err := unity.ParseMetadata(madeUpMetadata())
	if err != nil {
		t.Fatal(err)
	}
	plain, err := m.Type("", "Plain")
	if err != nil {
		t.Fatal(err)
	}
	if f, _ := m.Fields(plain); !slices.Equal(f, []string{"one", "two"}) {
		t.Fatalf("fields %v", f)
	}
	inner, err := m.Type("", "Inner")
	if f, _ := m.Fields(inner); err != nil || !slices.Equal(f, []string{"a"}) {
		t.Fatalf("nested type: %v %v", f, err)
	}
	colour, _ := m.Type("", "Colour")
	values, err := m.Enum(colour)
	want := map[int32]string{0: "Red", 5: "Green", 100000: "Far", -3: "Below"}
	if err != nil || len(values) != len(want) {
		t.Fatalf("enum %v, %v", values, err)
	}
	for v, name := range want {
		if values[v] != name {
			t.Errorf("value %d is %q, want %q", v, values[v], name)
		}
	}
	if _, err := m.Enum(plain); err == nil {
		t.Error("a class was read as an enum")
	}
	if _, err := m.Type("A", "Twice"); err != nil {
		t.Errorf("a type named in two namespaces was not found by its namespace: %v", err)
	}
	if _, err := m.Type("", "Missing"); err == nil {
		t.Error("a missing type was found")
	}
}

func TestMetadataOfAnotherVersionIsRefused(t *testing.T) {
	data := madeUpMetadata()
	data[4] = 31
	if _, err := unity.ParseMetadata(data); !errors.Is(err, unity.ErrFormat) {
		t.Fatalf("err = %v", err)
	}
}

func TestAnEnumStoredOtherwiseIsRefused(t *testing.T) {
	data := unitytest.Metadata([]unitytest.Type{{Name: "Big", Fields: []string{"value__", "Huge", "Next"}, Values: []int32{1 << 30, 1}}})
	m, _ := unity.ParseMetadata(data)
	big, _ := m.Type("", "Big")
	if _, err := m.Enum(big); err == nil {
		t.Fatal("a value in the five-byte form was read")
	}
}

func TestADamagedMetadataFileIsRefusedOrReadWithoutPanic(t *testing.T) {
	good := madeUpMetadata()
	try := func(data []byte) {
		m, err := unity.ParseMetadata(data)
		if err != nil {
			return
		}
		for _, name := range []string{"Plain", "Inner", "Colour"} {
			if ty, err := m.Type("", name); err == nil {
				m.Fields(ty)
				m.Enum(ty)
			}
		}
	}
	for n := range len(good) {
		try(good[:n])
	}
	for i := range good {
		for _, flip := range []byte{0xFF, 0x80, 0x01} {
			damaged := bytes.Clone(good)
			damaged[i] ^= flip
			try(damaged)
		}
	}
}

func madeUpTerrain() []byte {
	heights := make([]uint16, 9)
	for i := range heights {
		heights[i] = uint16(i * 1000)
	}
	return unitytest.TerrainData("Ground", 3, heights, [3]float32{2, 50, 2})
}

func TestTheHeightmapIsFoundByItsShape(t *testing.T) {
	h, err := unity.ParseHeightmap(madeUpTerrain())
	if err != nil {
		t.Fatal(err)
	}
	if h.Resolution != 3 || h.Heights[8] != 8000 || h.Scale != (unity.Vector3{X: 2, Y: 50, Z: 2}) {
		t.Fatalf("heightmap %+v", h)
	}
	if _, err := unity.ParseHeightmap([]byte("no terrain here at all, only text")); err == nil {
		t.Fatal("a heightmap was found in text")
	}
}

func TestADamagedTerrainIsRefusedOrReadWithoutPanic(t *testing.T) {
	good := madeUpTerrain()
	for n := range len(good) {
		unity.ParseHeightmap(good[:n])
	}
	for i := range good {
		damaged := bytes.Clone(good)
		damaged[i] ^= 0xFF
		unity.ParseHeightmap(damaged)
	}
}

func FuzzBundle(f *testing.F) {
	f.Add(unitytest.Bundle(madeUpFiles(), 64))
	f.Fuzz(func(t *testing.T, data []byte) {
		b, err := unity.OpenBundle(bytes.NewReader(data), int64(len(data)))
		if err != nil {
			return
		}
		for _, file := range b.Files {
			r, _ := b.Open(file.Path)
			io.ReadAll(r)
		}
	})
}

func FuzzSerialized(f *testing.F) {
	f.Add(madeUpSerialized())
	f.Fuzz(func(t *testing.T, data []byte) {
		s, err := unity.OpenSerialized(bytes.NewReader(data), int64(len(data)))
		if err != nil {
			return
		}
		for _, o := range s.Objects {
			if raw, err := s.Read(o, 1<<20); err == nil {
				unity.ParseBehaviour(raw)
				unity.ParseScript(raw)
				unity.ParseGameObject(raw)
				unity.ParseTransform(raw, true)
			}
		}
	})
}

func FuzzMetadata(f *testing.F) {
	f.Add(madeUpMetadata())
	f.Fuzz(func(t *testing.T, data []byte) {
		m, err := unity.ParseMetadata(data)
		if err != nil {
			return
		}
		for _, name := range []string{"Plain", "Inner", "Colour"} {
			if ty, err := m.Type("", name); err == nil {
				m.Fields(ty)
				m.Enum(ty)
			}
		}
	})
}

func FuzzHeightmap(f *testing.F) {
	f.Add(madeUpTerrain())
	f.Fuzz(func(t *testing.T, data []byte) {
		unity.ParseHeightmap(data)
	})
}

func TestAnEnumWithTwoNamesForOneValueIsRefused(t *testing.T) {
	m, _ := unity.ParseMetadata(unitytest.Metadata([]unitytest.Type{{Name: "Twin", Fields: []string{"value__", "One", "Other"}, Values: []int32{4, 4}}}))
	twin, _ := m.Type("", "Twin")
	if _, err := m.Enum(twin); err == nil {
		t.Fatal("two names for one value were read")
	}
}

func TestATerrainWithTwoHeightmapsIsRefused(t *testing.T) {
	twice := append(madeUpTerrain(), madeUpTerrain()...)
	if _, err := unity.ParseHeightmap(twice); err == nil {
		t.Fatal("one of two heightmaps was taken")
	}
}

func TestATerrainOfEndlessSizeIsRefused(t *testing.T) {
	heights := make([]uint16, 9)
	if _, err := unity.ParseHeightmap(unitytest.TerrainData("Ground", 3, heights, [3]float32{float32(math.Inf(1)), 1, 1})); err == nil {
		t.Fatal("an endless terrain was read")
	}
}

func TestMetadataNamesMethodsAndLiterals(t *testing.T) {
	m, err := unity.ParseMetadata(unitytest.Metadata([]unitytest.Type{
		{Name: "First", Methods: []string{"Walk", "Stop"}},
		{Name: "Second", Methods: []string{"Walk", "Walk"}},
	}, "one", ", ", ""))
	if err != nil {
		t.Fatal(err)
	}
	first, _ := m.Type("", "First")
	if token, err := m.Method(first, "Stop"); err != nil || token != 0x06000002 {
		t.Errorf("Stop is %#x, %v", token, err)
	}
	second, _ := m.Type("", "Second")
	if _, err := m.Method(second, "Walk"); err == nil {
		t.Error("one of two methods of a name was taken")
	}
	if _, err := m.Method(first, "Run"); err == nil {
		t.Error("a missing method was found")
	}
	for i, want := range []string{"one", ", ", ""} {
		if got, err := m.Literal(uint32(i)); err != nil || got != want {
			t.Errorf("literal %d is %q, %v", i, got, err)
		}
	}
	if _, err := m.Literal(3); err == nil {
		t.Error("a literal past the table was read")
	}
}
