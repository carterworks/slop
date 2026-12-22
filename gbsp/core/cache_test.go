package core_test

import (
	"bytes"
	"io"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"slices"
	"testing"

	"gbsp/core"
)

type cachedNames struct {
	Names map[uint32]string
	Order []uint32
}

func writeCache(t *testing.T, file, key string, values ...any) {
	t.Helper()
	if err := core.WriteCache(file, key, values...); err != nil {
		t.Fatal(err)
	}
}

func TestCacheReadsBackWhatWasWrittenUnderTheSameKey(t *testing.T) {
	file := filepath.Join(t.TempDir(), "made", "here", "names.gob")
	want := cachedNames{Names: map[uint32]string{1: "one", 2: "two"}, Order: []uint32{2, 1}}
	writeCache(t, file, "key", want, 7)

	var got cachedNames
	var n int
	if !core.ReadCache(file, "key", &got, &n) {
		t.Fatal("miss")
	}
	if !reflect.DeepEqual(got, want) || n != 7 {
		t.Errorf("read %v and %d, want %v and 7", got, n, want)
	}
	if core.ReadCache(file, "another key", &got, &n) {
		t.Error("hit under another key")
	}
}

func TestCacheMissesOnAMissingTruncatedOrGarbageFile(t *testing.T) {
	dir := t.TempDir()
	var got cachedNames
	if core.ReadCache(filepath.Join(dir, "missing.gob"), "key", &got) {
		t.Error("hit on a missing file")
	}

	file := filepath.Join(dir, "names.gob")
	writeCache(t, file, "key", cachedNames{Names: map[uint32]string{1: "one"}, Order: []uint32{1}})
	whole, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	for n := range len(whole) {
		if err := os.WriteFile(file, whole[:n], 0o644); err != nil {
			t.Fatal(err)
		}
		if core.ReadCache(file, "key", &got) {
			t.Errorf("hit on the first %d of %d bytes", n, len(whole))
		}
	}

	for _, garbage := range [][]byte{[]byte("not a cache at all"), slices.Repeat([]byte{0xff}, 64), {0x03, 0x0c, 0x00, 0x03}} {
		if err := os.WriteFile(file, garbage, 0o644); err != nil {
			t.Fatal(err)
		}
		if core.ReadCache(file, "key", &got) {
			t.Errorf("hit on %q", garbage)
		}
	}
}

func TestCacheWriteReplacesTheFileWhole(t *testing.T) {
	dir := t.TempDir()
	file := filepath.Join(dir, "names.gob")
	old := cachedNames{Names: map[uint32]string{1: "old"}}
	writeCache(t, file, "old", old)

	if err := core.WriteCache(file, "new", cachedNames{}, func() {}); err == nil {
		t.Fatal("wrote a value gob cannot encode")
	}
	var got cachedNames
	if !core.ReadCache(file, "old", &got) || !reflect.DeepEqual(got, old) {
		t.Errorf("a failed write left %v, want the old cache", got)
	}

	oldBytes, err := os.ReadFile(file)
	if err != nil {
		t.Fatal(err)
	}
	// A reader that opened the old file before the write must still read it whole: only a rename
	// leaves it so, where writing in place would change it under the reader. Windows refuses to
	// rename over an open file, so the reader is opened only elsewhere.
	var reader *os.File
	if runtime.GOOS != "windows" {
		if reader, err = os.Open(file); err != nil {
			t.Fatal(err)
		}
		defer reader.Close()
	}
	writeCache(t, file, "new", cachedNames{Names: map[uint32]string{2: "new"}})
	if reader != nil {
		if seen, err := io.ReadAll(reader); err != nil || !bytes.Equal(seen, oldBytes) {
			t.Errorf("an open reader of the old file read %q, %v, want the old file whole", seen, err)
		}
	}
	if !core.ReadCache(file, "new", &got) || got.Names[2] != "new" {
		t.Errorf("read %v after the write", got)
	}

	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 1 {
		t.Errorf("left %v in the folder, want only the cache", entries)
	}
}

// Each of these makes types named alike in its own scope, so that only their fields tell them
// apart, as a cache written by an older build would.
func entryShape() reflect.Type {
	type text struct{ Female, Male string }
	type entry struct {
		Path string
		Name text
	}
	return reflect.TypeFor[map[uint32]entry]()
}

func TestShapeOfFollowsFieldsAtEveryDepth(t *testing.T) {
	base := core.ShapeOf(entryShape())
	if again := core.ShapeOf(entryShape()); again != base {
		t.Fatalf("one type gave %q and %q", base, again)
	}
	for name, changed := range map[string]reflect.Type{
		"field added": func() reflect.Type {
			type text struct{ Female, Male string }
			type entry struct {
				Path  string
				Name  text
				Order int
			}
			return reflect.TypeFor[map[uint32]entry]()
		}(),
		"field renamed": func() reflect.Type {
			type text struct{ Female, Male string }
			type entry struct {
				File string
				Name text
			}
			return reflect.TypeFor[map[uint32]entry]()
		}(),
		"field retyped": func() reflect.Type {
			type text struct{ Female, Male string }
			type entry struct {
				Path []byte
				Name text
			}
			return reflect.TypeFor[map[uint32]entry]()
		}(),
		"nested field added": func() reflect.Type {
			type text struct{ Female, Male, Neutral string }
			type entry struct {
				Path string
				Name text
			}
			return reflect.TypeFor[map[uint32]entry]()
		}(),
		"nested field retyped": func() reflect.Type {
			type text struct {
				Female string
				Male   []string
			}
			type entry struct {
				Path string
				Name text
			}
			return reflect.TypeFor[map[uint32]entry]()
		}(),
		"nested through a slice and a pointer": func() reflect.Type {
			type text struct{ Female, Male string }
			type entry struct {
				Path string
				Name text
			}
			return reflect.TypeFor[map[uint32]*[]entry]()
		}(),
	} {
		if core.ShapeOf(changed) == base {
			t.Errorf("%s: the shape did not change from %q", name, base)
		}
	}
}

func TestShapeOfATypeThatRefersToItselfEnds(t *testing.T) {
	type node struct {
		Name     string
		Children []node
		Parent   *node
	}
	if core.ShapeOf(reflect.TypeFor[node]()) == "" {
		t.Error("no shape")
	}
}
