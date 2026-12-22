package archive_test

import (
	"encoding/binary"
	"os"
	"path/filepath"
	"runtime"
	"testing"

	"gbsp/games/cyberpunk-2077/archive"
	"gbsp/games/cyberpunk-2077/archive/archivetest"
)

const resource = `base\a.bin`

// segmentField is where the first segment's offset (0), stored size (8) or
// decompressed size (12) sits in an archive built for one file.
func segmentField(data []byte, field int) int {
	return len(data) - 16 + field
}

func allocated(f func()) uint64 {
	var before, after runtime.MemStats
	runtime.GC()
	runtime.ReadMemStats(&before)
	f()
	runtime.ReadMemStats(&after)
	return after.TotalAlloc - before.TotalAlloc
}

func openBytes(t *testing.T, data []byte) (*archive.Archive, error) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "x.archive")
	if err := os.WriteFile(path, data, 0o644); err != nil {
		t.Fatal(err)
	}
	return archive.Open(path)
}

func TestOpenRejectsArchivesThatLieAboutTheirSize(t *testing.T) {
	good := archivetest.Build(map[string][]byte{resource: []byte("hello")})
	a, err := openBytes(t, good)
	if err != nil {
		t.Fatal(err)
	}
	f, ok := a.Lookup(resource)
	if !ok {
		t.Fatal("resource not found")
	}
	if b, err := a.Read(f); err != nil || string(b) != "hello" {
		t.Fatalf("good archive: %q, %v", b, err)
	}
	a.Close()

	tests := []struct {
		name   string
		mutate func(d []byte)
	}{
		{"index size past the file", func(d []byte) { binary.LittleEndian.PutUint32(d[16:], 1<<30) }},
		{"index offset past the file", func(d []byte) { binary.LittleEndian.PutUint64(d[8:], 1<<40) }},
		{"segment size past the file", func(d []byte) { binary.LittleEndian.PutUint32(d[segmentField(d, 8):], 0xffffffff) }},
		{"segment offset past the file", func(d []byte) { binary.LittleEndian.PutUint64(d[segmentField(d, 0):], uint64(len(d))) }},
		{"segment offset overflowing", func(d []byte) { binary.LittleEndian.PutUint64(d[segmentField(d, 0):], ^uint64(0)-2) }},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			d := append([]byte(nil), good...)
			tt.mutate(d)
			var err error
			n := allocated(func() {
				var a *archive.Archive
				if a, err = openBytes(t, d); err == nil {
					a.Close()
				}
			})
			if err == nil {
				t.Fatal("Open succeeded")
			}
			if n > 1<<20 {
				t.Fatalf("allocated %d KiB for a %d-byte file", n>>10, len(d))
			}
		})
	}
}

func TestOpenRejectsTruncatedArchives(t *testing.T) {
	good := archivetest.Build(map[string][]byte{resource: []byte("hello")})
	for n := range len(good) {
		if a, err := openBytes(t, good[:n]); err == nil {
			a.Close()
			t.Fatalf("truncated to %d of %d bytes: Open succeeded", n, len(good))
		}
	}
}

func TestReadSegmentRejectsKrakenStreamThatCannotExpandThatFar(t *testing.T) {
	stored := binary.LittleEndian.AppendUint32([]byte("KARK"), 0xfffffff0)
	stored = append(stored, make([]byte, 8)...)
	d := archivetest.Build(map[string][]byte{resource: stored})
	binary.LittleEndian.PutUint32(d[segmentField(d, 12):], 0xfffffff0)
	a, err := openBytes(t, d)
	if err != nil {
		t.Fatal(err)
	}
	defer a.Close()
	f, _ := a.Lookup(resource)

	n := allocated(func() { _, err = a.Read(f) })
	t.Logf("%d KiB allocated", n>>10)
	if err == nil {
		t.Fatal("Read succeeded")
	}
	if n > 1<<20 {
		t.Fatalf("allocated %d MiB for a %d-byte segment", n>>20, len(stored))
	}
}
