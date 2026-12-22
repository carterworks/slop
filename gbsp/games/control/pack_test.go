package control

import (
	"bytes"
	"encoding/binary"
	"os"
	"path/filepath"
	"slices"
	"testing"
	"time"
)

func writePack(t *testing.T, install, name string, files map[string][]byte) {
	t.Helper()
	dir := filepath.Join(install, packsPath)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, name+".bin"), packTOC(files), 0o644); err != nil {
		t.Fatal(err)
	}
	var data []byte
	for _, n := range sortedNames(files) {
		data = append(data, files[n]...)
	}
	if err := os.WriteFile(filepath.Join(dir, name+".rmdp"), data, 0o644); err != nil {
		t.Fatal(err)
	}
}

func sortedNames(files map[string][]byte) []string {
	var names []string
	for n := range files {
		names = append(names, n)
	}
	slices.Sort(names)
	return names
}

func packTOC(files map[string][]byte) []byte {
	const dirs = 2
	b := []byte{0}
	b = appendWords(b, 9, dirs, uint32(len(files)))
	b = append(b, bytes.Repeat([]byte{0xab}, tocStart-len(b))...)
	b = append(b, bytes.Repeat([]byte{0xcd}, dirs*dirEntry)...)
	var names []byte
	var offset uint64
	for _, n := range sortedNames(files) {
		e := make([]byte, fileEntry)
		binary.LittleEndian.PutUint32(e[20:], uint32(len(names)))
		binary.LittleEndian.PutUint64(e[28:], offset)
		binary.LittleEndian.PutUint64(e[36:], uint64(len(files[n])))
		b = append(b, e...)
		names = append(append(names, n...), 0)
		offset += uint64(len(files[n]))
	}
	b = append(b, bytes.Repeat([]byte{0xff}, tableEnd)...)
	return append(b, names...)
}

func TestPackedFindsAFileInWhicheverPackHoldsIt(t *testing.T) {
	install := t.TempDir()
	writePack(t, install, "first", map[string][]byte{"a.bin": []byte("aaa"), "b.bin": []byte("bbbb")})
	writePack(t, install, "second", map[string][]byte{"c.bin": []byte("the one"), "d.bin": nil})

	got, err := readPacked(install, "c.bin", allPacks)
	if err != nil || string(got) != "the one" {
		t.Fatalf("%q %v", got, err)
	}
	if got, err := readPacked(install, "b.bin", allPacks); err != nil || string(got) != "bbbb" {
		t.Fatalf("%q %v", got, err)
	}
	if _, err := readPacked(install, "c.bin", func(pack string) bool { return pack == "first" }); err == nil {
		t.Fatal("found a file in a pack it was kept out of")
	}
	if _, err := readPacked(install, "missing.bin", allPacks); err == nil {
		t.Fatal("found a file that is in no pack")
	}
}

func TestPackedFindsPacksUnderAnInstallFolderWithBrackets(t *testing.T) {
	install := filepath.Join(t.TempDir(), "Control [copy]")
	writePack(t, install, "only", map[string][]byte{"a.bin": []byte("aaa")})
	if got, err := readPacked(install, "a.bin", allPacks); err != nil || string(got) != "aaa" {
		t.Fatalf("%q %v", got, err)
	}
}

// A table whose every entry points at one long name must still be read in linear time.
func TestFindInTOCIsFastOnAHostileTable(t *testing.T) {
	const files = 20000
	b := []byte{0}
	b = appendWords(b, 9, 0, files)
	b = append(b, bytes.Repeat([]byte{0xab}, tocStart-len(b))...)
	b = append(b, make([]byte, files*fileEntry)...)
	b = append(b, bytes.Repeat([]byte{0xff}, tableEnd)...)
	b = append(b, bytes.Repeat([]byte{'x'}, maxTOCSize-len(b)-1)...)
	b = append(b, 0)
	start := time.Now()
	findInTOC(b, "x.bin")
	if elapsed := time.Since(start); elapsed > time.Second {
		t.Fatalf("took %v", elapsed)
	}
}

func TestPackedRefusesAFileInTwoPacks(t *testing.T) {
	install := t.TempDir()
	writePack(t, install, "first", map[string][]byte{"same.bin": []byte("one")})
	writePack(t, install, "second", map[string][]byte{"same.bin": []byte("two")})
	if got, err := readPacked(install, "same.bin", allPacks); err == nil {
		t.Fatalf("got %q", got)
	}
}

func TestPackedSurvivesDamage(t *testing.T) {
	good := packTOC(map[string][]byte{"x.bin": []byte("xyz"), "y.bin": []byte("y")})
	for cut := range len(good) {
		if _, _, err := findInTOC(good[:cut], "y.bin"); err == nil {
			t.Fatalf("a table cut to %d bytes was read", cut)
		}
	}
	for at := 0; at+4 <= len(good); at++ {
		damaged := append([]byte(nil), good...)
		binary.LittleEndian.PutUint32(damaged[at:], 0xffffffff)
		findInTOC(damaged, "y.bin")
	}
	if off, size, err := findInTOC(good, "y.bin"); err != nil || off != 3 || size != 1 {
		t.Fatalf("%d %d %v", off, size, err)
	}
}

func FuzzFindInTOC(f *testing.F) {
	f.Add(packTOC(map[string][]byte{"x.bin": []byte("xyz")}))
	f.Fuzz(func(t *testing.T, b []byte) { findInTOC(b, "x.bin") })
}
