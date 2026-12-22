package tweakdb_test

import (
	"bytes"
	"encoding/binary"
	"errors"
	"hash/crc32"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"slices"
	"strings"
	"testing"

	"gbsp/games/cyberpunk-2077/tweakdb"
	"gbsp/games/cyberpunk-2077/tweakdb/tweakdbtest"
)

func madeUp() []byte {
	return tweakdbtest.Build(
		tweakdbtest.Record{Name: "Things.Lamp", Type: 7, Fields: map[string]tweakdbtest.Value{
			"label":  tweakdbtest.String("a lamp"),
			"kind":   tweakdbtest.CName("Light"),
			"wide":   tweakdbtest.String(strings.Repeat("w", 300)),
			"blank":  tweakdbtest.String(""),
			"count":  tweakdbtest.Int32(-3),
			"weight": tweakdbtest.Float(2.5),
			"next":   tweakdbtest.Ref("Things.Chair"),
			"none":   tweakdbtest.Ref(""),
			"parts":  tweakdbtest.Refs("Things.Chair", "Things.Lamp"),
			"floats": tweakdbtest.Floats(1, 0.25),
			"ints":   tweakdbtest.Ints(4, 5, 6),
		}},
		tweakdbtest.Record{Name: "Things.Chair", Type: 9, Fields: map[string]tweakdbtest.Value{
			"parts": tweakdbtest.Refs(),
		}},
	)
}

func TestFieldsAreFoundFromTheRecordsID(t *testing.T) {
	db, err := tweakdb.Parse(madeUp())
	if err != nil {
		t.Fatal(err)
	}
	lamp, chair := tweakdb.IDOf("Things.Lamp"), tweakdb.IDOf("Things.Chair")
	if got := db.Records(); !reflect.DeepEqual(got, []tweakdb.ID{lamp, chair}) {
		t.Errorf("records %v", got)
	}
	if lamp.Field("label") != tweakdb.IDOf("Things.Lamp.label") {
		t.Error("a field's id is not that of the record's name, a dot and the field's name")
	}
	check := func(what string, got, want any) {
		t.Helper()
		if !reflect.DeepEqual(got, want) {
			t.Errorf("%s = %#v, want %#v", what, got, want)
		}
	}
	text := func(rec tweakdb.ID, f string) any { s, ok := db.Text(rec, f); return []any{s, ok} }
	check("label", text(lamp, "label"), []any{"a lamp", true})
	check("kind", text(lamp, "kind"), []any{"Light", true})
	check("wide", text(lamp, "wide"), []any{strings.Repeat("w", 300), true})
	check("blank", text(lamp, "blank"), []any{"", true})
	check("missing", text(lamp, "nothing"), []any{"", false})
	n, ok := db.Int(lamp, "count")
	check("count", []any{n, ok}, []any{-3, true})
	f, ok := db.Float(lamp, "weight")
	check("weight", []any{f, ok}, []any{float32(2.5), true})
	r, ok := db.Ref(lamp, "next")
	check("next", []any{r, ok}, []any{chair, true})
	r, ok = db.Ref(lamp, "none")
	check("none", []any{r, ok}, []any{tweakdb.ID(0), true})
	rs, _ := db.Refs(lamp, "parts")
	check("parts", rs, []tweakdb.ID{chair, lamp})
	rs, ok = db.Refs(chair, "parts")
	check("empty parts", []any{len(rs), ok}, []any{0, true})
	fs, _ := db.Floats(lamp, "floats")
	check("floats", fs, []float32{1, 0.25})
	is, _ := db.Ints(lamp, "ints")
	check("ints", is, []int32{4, 5, 6})
	if _, ok := db.Int(lamp, "label"); ok {
		t.Error("a String field read as an Int32")
	}
}

func TestFieldOfAVeryLongNameIsAbsent(t *testing.T) {
	long := tweakdb.IDOf(strings.Repeat("x", 250))
	if got := long.Field("abcdef"); got != 0 {
		t.Errorf("a field whose name overflows the length byte = %x, want none", got)
	}
}

func TestIDsContinueTheRecordsCRC(t *testing.T) {
	id := tweakdb.IDOf("ab")
	if uint32(id) != crc32.ChecksumIEEE([]byte("ab")) || id>>32 != 2 {
		t.Errorf("id %x", id)
	}
}

func TestUnknownVersionIsRefused(t *testing.T) {
	for _, at := range []int{0, 4, 8} {
		b := madeUp()
		binary.LittleEndian.PutUint32(b[at:], binary.LittleEndian.Uint32(b[at:])+1)
		if _, err := tweakdb.Parse(b); !errors.Is(err, tweakdb.ErrVersion) {
			t.Errorf("header word at %d changed: err %v, want ErrVersion", at, err)
		}
	}
}

func TestDamageIsAnErrorNotAPanic(t *testing.T) {
	b := madeUp()
	for n := range len(b) {
		if _, err := tweakdb.Parse(b[:n]); err == nil {
			t.Fatalf("cut to %d bytes: no error", n)
		}
	}
	for i := range b {
		for _, flip := range []byte{0xff, 0x80, 0x01} {
			damaged := bytes.Clone(b)
			damaged[i] ^= flip
			if db, err := tweakdb.Parse(damaged); err == nil {
				readAll(db)
			}
		}
	}
}

func readAll(db *tweakdb.DB) {
	for _, r := range db.Records() {
		for _, f := range []string{"label", "kind", "wide", "blank", "count", "weight", "next", "none", "parts", "floats", "ints"} {
			db.Text(r, f)
			db.Int(r, f)
			db.Float(r, f)
			db.Ref(r, f)
			db.Refs(r, f)
			db.Floats(r, f)
			db.Ints(r, f)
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

func TestHostileCountsAllocateLittle(t *testing.T) {
	b := madeUp()
	// Every u32 in turn becomes huge: counts, offsets and lengths alike.
	for i := 0; i+4 <= len(b); i++ {
		damaged := bytes.Clone(b)
		binary.LittleEndian.PutUint32(damaged[i:], 0xfffffff0)
		if n := allocated(func() {
			if db, err := tweakdb.Parse(damaged); err == nil {
				readAll(db)
			}
		}); n > 1<<20 {
			t.Fatalf("u32 at %d made huge: %d bytes allocated", i, n)
		}
	}
}

func TestRealTweakDB(t *testing.T) {
	install := os.Getenv("GBSP_CYBERPUNK_DIR")
	if install == "" {
		t.Skip("set GBSP_CYBERPUNK_DIR to the Cyberpunk 2077 install to run this test")
	}
	for _, name := range []string{"tweakdb.bin", "tweakdb_ep1.bin"} {
		data, err := os.ReadFile(filepath.Join(install, "r6", "cache", name))
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			t.Fatal(err)
		}
		db, err := tweakdb.Parse(data)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		records := db.Records()
		named := slices.IndexFunc(records, func(r tweakdb.ID) bool { _, ok := db.Text(r, "enumName"); return ok })
		t.Logf("%s: %d records", name, len(records))
		if len(records) < 1000 || named < 0 {
			t.Errorf("%s: %d records, none with a name of its own", name, len(records))
		}
	}
}
