package gvas

import (
	"bytes"
	"encoding/binary"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"testing"
	"time"
)

var key = Guid{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16}

func element(name, structName string) *ElementTag {
	return &ElementTag{Name: name, Struct: structName}
}

func madeUp() File {
	invariant := "plain words"
	return File{
		SaveGameVersion: 2, PackageVersion: 522,
		Engine:              EngineVersion{4, 27, 2, 1234, "branch"},
		CustomVersionFormat: 3,
		CustomVersions:      []CustomVersion{{key, 7}, {Guid{9}, 1}},
		Class:               "/Script/Made.UpSave",
		Properties: Properties{
			{Name: "Count", Value: Int(-3)},
			{Name: "Big", Value: Int64(1 << 40)},
			{Name: "Small", Value: Int8(-2)},
			{Name: "Short", Value: Int16(-300)},
			{Name: "Tally", Value: UInt32(4000000000)},
			{Name: "Huge", Value: UInt64(1 << 63)},
			{Name: "Tiny", Value: UInt8(250)},
			{Name: "Half", Value: UInt16(65000)},
			{Name: "Ratio", Value: Float(0.25)},
			{Name: "Exact", Value: Double(1.0 / 3)},
			{Name: "Done", Value: Bool(true)},
			{Name: "NotDone", Value: Bool(false)},
			{Name: "Label", Value: Str("Grüße, ünïcode ✓")},
			{Name: "Empty", Value: Str("")},
			{Name: "Tag", Value: Name("Some_Name")},
			{Name: "Thing", Value: Object("/Game/Things/Thing.Thing")},
			{Name: "Later", Value: SoftObject{"/Game/Things/Other.Other", "Sub"}},
			{Name: "Mode", Value: Enum{"EMode", "EMode::Fast"}},
			{Name: "Level", Value: Byte{Enum: "None", Byte: 9}},
			{Name: "Kind", Value: Byte{Enum: "EKind", Value: "EKind::Odd"}},
			{Name: "Slot", Index: 2, Value: Int(5)},
			{Name: "Id", Value: Struct{Struct: "Guid", Value: key}},
			{Name: "When", Value: Struct{Struct: "DateTime", Value: DateTime(637000000000000000)}},
			{Name: "Where", Value: Struct{Struct: "Vector", Value: Vector{1, 2, 3}}},
			{Name: "Tint", Value: Struct{Struct: "Color", Value: Color{1, 2, 3, 4}}},
			{Name: "Inner", Value: Struct{Struct: "Inner", Value: Properties{
				{Name: "Depth", Value: Int(1)},
				{Name: "Deeper", Value: Struct{Struct: "Deeper", Value: Properties{{Name: "Leaf", Value: Str("x")}}}},
			}}},
			{Name: "Numbers", Value: Array{Inner: "IntProperty", Items: []Value{Int(1), Int(2), Int(3)}}},
			{Name: "Flags", Value: Array{Inner: "BoolProperty", Items: []Value{Bool(true), Bool(false)}}},
			{Name: "Bytes", Value: Array{Inner: "ByteProperty", Items: []Value{Byte{Enum: "None", Byte: 1}}}},
			{Name: "Names", Value: Array{Inner: "StrProperty", Items: []Value{Str("a"), Str("")}}},
			{Name: "Ids", Value: Array{Inner: "StructProperty", ElementTag: element("Ids", "Guid"),
				Items: []Value{Struct{Struct: "Guid", Value: key}, Struct{Struct: "Guid", Value: Guid{}}}}},
			{Name: "NoIds", Value: Array{Inner: "StructProperty", ElementTag: element("NoIds", "Guid"), Items: []Value{}}},
			{Name: "Records", Value: Array{Inner: "StructProperty", ElementTag: element("Records", "Record"),
				Items: []Value{Struct{Struct: "Record", Value: Properties{{Name: "Score", Value: Int(10)}}}}}},
			{Name: "Seen", Value: Set{Inner: "StructProperty", Removed: []Value{},
				Items: []Value{Struct{Struct: "Guid", Value: key}}}},
			{Name: "Stock", Value: Map{Key: "StructProperty", Value: "FloatProperty", Removed: []Value{},
				Entries: []Entry{{Struct{Struct: "Guid", Value: key}, Float(12)}}}},
			{Name: "Ranks", Value: Map{Key: "IntProperty", Value: "StructProperty", Removed: []Value{},
				Entries: []Entry{{Int(4), Struct{Value: Properties{{Name: "Rank", Value: Int(2)}}}}}}},
			{Name: "Title", Value: Text{History: 0, Namespace: "ns", Key: "k", Source: "Source text"}},
			{Name: "Plain", Value: Text{Flags: 2, History: -1, Invariant: &invariant}},
			{Name: "Blank", Value: Text{History: -1}},
			{Name: "Odd", Value: Text{History: 7, Raw: []byte{1, 2, 3}}},
			{Name: "Entry", Value: Text{History: 11, Table: "/Game/Tables/Words", Key: "Word"}},
			{Name: "Texts", Value: Array{Inner: "TextProperty", Items: []Value{Text{History: 11, Table: "T", Key: "K"}, Text{History: -1}}}},
			{Name: "Delegate", Value: Raw{PropertyType: "MulticastInlineDelegateProperty", Bytes: []byte{0, 0, 0, 0}}},
		},
		Trailer: []byte{0, 0, 0, 0},
	}
}

var madeUpStructs = Options{Structs: map[string]string{"Seen.Item": "Guid", "Stock.Key": "Guid"}}

func encoded(t testing.TB, f File) []byte {
	t.Helper()
	b, err := Encode(f)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

func TestAFileReadsBackAsWritten(t *testing.T) {
	want := madeUp()
	b := encoded(t, want)
	got, err := Decode(b, madeUpStructs)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got, want) {
		for i := range want.Properties {
			if i >= len(got.Properties) || !reflect.DeepEqual(got.Properties[i], want.Properties[i]) {
				t.Fatalf("property %d:\ngot  %#v\nwant %#v", i, got.Properties[i], want.Properties[i])
			}
		}
		t.Fatalf("got  %#v\nwant %#v", got, want)
	}
	again := encoded(t, got)
	if !bytes.Equal(again, b) {
		t.Fatal("writing what was read gives other bytes")
	}
}

func TestAMapOfStructsNotNamedIsKeptRaw(t *testing.T) {
	f, err := Decode(encoded(t, madeUp()), Options{})
	if err != nil {
		t.Fatal(err)
	}
	stock, _ := f.Properties.Get("Stock")
	raw, ok := stock.(Raw)
	if !ok || raw.PropertyType != "MapProperty" || raw.Inner != "StructProperty" || raw.ValueType != "FloatProperty" {
		t.Fatalf("Stock is %#v, want a raw map", stock)
	}
	// A struct of tagged properties fits the map exactly, so it is read without being named.
	ranks, _ := f.Properties.Get("Ranks")
	if _, ok := ranks.(Map); !ok {
		t.Fatalf("Ranks is %#v, want a map", ranks)
	}
}

func TestAnExportReadsBackAsWritten(t *testing.T) {
	want := Properties{
		{Name: "Id", Value: Struct{Struct: "Guid", Value: key}},
		{Name: "Title", Value: Text{History: 0, Namespace: "", Key: "k", Source: "Words"}},
		{Name: "Owner", Value: PackageIndex(-3)},
		{Name: "Mode", Value: Enum{"EMode", "EMode::Slow"}},
		{Name: "Tag", Value: Name("Tag_2")},
		{Name: "List", Value: Array{Inner: "NameProperty", Items: []Value{Name("A"), Name("B")}}},
		{Name: "Recs", Value: Array{Inner: "StructProperty", ElementTag: element("Recs", "Rec"),
			Items: []Value{Struct{Struct: "Rec", Value: Properties{{Name: "N", Value: Int(1)}}}}}},
	}
	var names []string
	b, err := EncodeExport(want, &names)
	if err != nil {
		t.Fatal(err)
	}
	b = append(b, 0xde, 0xad)
	got, n, err := DecodeExport(b, names, Options{})
	if err != nil {
		t.Fatal(err)
	}
	if n != len(b)-2 || !reflect.DeepEqual(got, want) {
		t.Fatalf("took %d of %d bytes\ngot  %#v\nwant %#v", n, len(b), got, want)
	}
	if _, _, err := DecodeExport(b, names[:len(names)-1], Options{}); err == nil {
		t.Fatal("a name missing from the name map: no error")
	}
}

func TestAFileWithAnythingOutOfPlaceIsRefused(t *testing.T) {
	good := encoded(t, madeUp())
	for name, f := range map[string]func(File) File{
		"save game version 1":     func(f File) File { f.SaveGameVersion = 1; return f },
		"custom version format 2": func(f File) File { f.CustomVersionFormat = 2; return f },
	} {
		if _, err := Decode(encoded(t, f(madeUp())), madeUpStructs); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
	if _, err := Decode(append([]byte("GVAX"), good[4:]...), madeUpStructs); err == nil {
		t.Error("another magic: no error")
	}
	// A property whose size says one byte more than its value takes.
	b := bytes.Clone(good)
	at := bytes.Index(b, []byte("IntProperty\x00")) + len("IntProperty\x00")
	binary.LittleEndian.PutUint32(b[at:], 5)
	if _, err := Decode(b, madeUpStructs); err == nil {
		t.Error("a size one too large: no error")
	}
}

func TestAFileCutShortIsRefused(t *testing.T) {
	b := encoded(t, madeUp())
	end := len(b) - len(madeUp().Trailer)
	for n := range end {
		if _, err := Decode(b[:n], madeUpStructs); err == nil {
			t.Fatalf("cut to %d of %d bytes: no error", n, len(b))
		}
	}
}

func TestDamageNeverPanics(t *testing.T) {
	b := encoded(t, madeUp())
	for i := range b {
		for _, flip := range []byte{0xff, 0x80, 0x01} {
			damaged := bytes.Clone(b)
			damaged[i] ^= flip
			Decode(damaged, madeUpStructs)
			Decode(damaged, Options{})
		}
	}
}

func allocated(f func()) uint64 {
	var before, after runtime.MemStats
	runtime.GC()
	runtime.ReadMemStats(&before)
	f()
	runtime.ReadMemStats(&after)
	return after.TotalAlloc - before.TotalAlloc
}

func TestHugeCountsAreRefusedWithoutAllocating(t *testing.T) {
	b := encoded(t, madeUp())
	for i := 0; i+4 <= len(b); i++ {
		for _, huge := range []uint32{0x7ffffff0, 0xfffffff0, 0x80000000} {
			damaged := bytes.Clone(b)
			binary.LittleEndian.PutUint32(damaged[i:], huge)
			if n := allocated(func() { Decode(damaged, madeUpStructs) }); n > 1<<20 {
				t.Fatalf("u32 at %d made %#x: %d bytes allocated", i, huge, n)
			}
		}
	}
}

func TestDeepNestingIsNotFollowed(t *testing.T) {
	v := Struct{Struct: "Leaf", Value: Properties{}}
	for range 200 {
		v = Struct{Struct: "Nest", Value: Properties{{Name: "In", Value: v}}}
	}
	f := madeUp()
	f.Properties = Properties{{Name: "Deep", Value: v}}
	got, err := Decode(encoded(t, f), Options{})
	if err != nil {
		t.Fatal(err)
	}
	deep, _ := got.Properties.Get("Deep")
	for depth := 1; ; depth++ {
		ps, ok := deep.(Struct).Value.(Properties)
		if !ok {
			break
		}
		if depth >= maxDepth {
			t.Fatalf("followed %d structs deep", depth)
		}
		deep = ps[0].Value
	}
}

func TestStructsOfUnknownShapeAreKeptAsBytes(t *testing.T) {
	key := Opaque{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11}
	f := madeUp()
	f.Properties = Properties{
		{Name: "Key", Value: Struct{Struct: "CurveKey", Value: key}},
		{Name: "Keys", Value: Array{Inner: "StructProperty", ElementTag: element("Keys", "CurveKey"),
			Items: []Value{Struct{Struct: "CurveKey", Value: key}, Struct{Struct: "CurveKey", Value: key}}}},
	}
	b := encoded(t, f)
	got, err := Decode(b, Options{})
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got.Properties[0], f.Properties[0]) {
		t.Fatalf("Key is %#v", got.Properties[0])
	}
	if keys, ok := got.Properties[1].Value.(Raw); !ok || keys.PropertyType != "ArrayProperty" || keys.Inner != "StructProperty" {
		t.Fatalf("Keys is %#v, want a raw array", got.Properties[1].Value)
	}
	if !bytes.Equal(encoded(t, got), b) {
		t.Fatal("writing what was read gives other bytes")
	}
}

func FuzzDecode(f *testing.F) {
	f.Add(encoded(f, madeUp()))
	f.Fuzz(func(t *testing.T, b []byte) {
		got, err := Decode(b, madeUpStructs)
		if err != nil {
			return
		}
		again, err := Encode(got)
		if err != nil {
			t.Fatalf("what was read cannot be written: %v", err)
		}
		if _, err := Decode(again, madeUpStructs); err != nil {
			t.Fatalf("what was written cannot be read: %v", err)
		}
	})
}

// GBSP_DEEP_ROCK_GALACTIC_SAVES names a folder of GVAS saves, such as a game's SaveGames folder.
// Each must read and write back to the very same bytes, which shows that every property was
// understood.
func TestRealSavesWriteBackToTheSameBytes(t *testing.T) {
	dir := os.Getenv("GBSP_DEEP_ROCK_GALACTIC_SAVES")
	if dir == "" {
		t.Skip("set GBSP_DEEP_ROCK_GALACTIC_SAVES to a folder of .sav files")
	}
	paths, _ := filepath.Glob(filepath.Join(dir, "*.sav"))
	if len(paths) == 0 {
		t.Fatal("no .sav files there")
	}
	for i, path := range paths {
		b, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		// Messages name a save by its place in the list: the file names hold an account's id.
		f, err := Decode(b, Options{})
		if err != nil {
			t.Fatalf("save %d: %v", i, err)
		}
		again, err := Encode(f)
		if err != nil {
			t.Fatalf("save %d: %v", i, err)
		}
		if !bytes.Equal(again, b) {
			t.Fatalf("save %d writes back to other bytes", i)
		}
	}
	t.Logf("%d saves", len(paths))
}

// header is a made-up file up to where its properties start.
func header(t *testing.T) []byte {
	f := madeUp()
	f.Properties, f.Trailer = nil, nil
	b := encoded(t, f)
	return b[:len(b)-len("None")-5]
}

func structTag(b []byte, size int32) []byte {
	b = appendStr(appendStr(b, "S"), "StructProperty")
	b = append(append(b, i32(size)...), i32(0)...)
	b = appendStr(b, "X")
	return append(b, make([]byte, 17)...)
}

// A struct whose value is cut short must not be read on into what follows it and then again as
// bytes by the struct around it: nested, that takes minutes over a file of a few kilobytes.
func TestStructsCutShortTakeLinearTime(t *testing.T) {
	b := header(t)
	for range 40 {
		b = structTag(b, 0)
	}
	start := time.Now()
	Decode(b, Options{})
	if d := time.Since(start); d > time.Second {
		t.Fatalf("took %v", d)
	}
}

func TestACountIsBoundedByItsOwnProperty(t *testing.T) {
	b := header(t)
	for range 200 {
		body := i32(1 << 20)
		b = appendStr(appendStr(b, "A"), "ArrayProperty")
		b = append(append(b, i32(int32(len(body)))...), i32(0)...)
		b = appendStr(b, "IntProperty")
		b = append(append(b, 0), body...)
	}
	b = append(b, make([]byte, 1<<20)...)
	if n := allocated(func() { Decode(b, Options{}) }); n > 16<<20 {
		t.Fatalf("%d bytes allocated", n)
	}
}
