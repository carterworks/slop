package wak

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"io/fs"
	"testing"

	"gbsp/games/noita/wak/waktest"
)

func build(files ...[2]string) []byte {
	var fs []waktest.File
	for _, f := range files {
		fs = append(fs, waktest.File{Name: f[0], Data: []byte(f[1])})
	}
	return waktest.Build(fs...)
}

func TestFilesAreReadByName(t *testing.T) {
	data := build([2]string{"data/a.txt", "alpha"}, [2]string{"data/sub/b.lua", "beta = 1"}, [2]string{"data/empty", ""})
	a, err := Read(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	for name, want := range map[string]string{"data/a.txt": "alpha", "data/sub/b.lua": "beta = 1", "data/empty": ""} {
		got, err := a.ReadFile(name)
		if err != nil || string(got) != want {
			t.Errorf("%s = %q, %v; want %q", name, got, err, want)
		}
	}
	if _, err := a.ReadFile("data/missing"); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("missing file: err = %v, want fs.ErrNotExist", err)
	}
	if got := a.Names(); len(got) != 3 || got[0] != "data/a.txt" {
		t.Errorf("Names() = %q", got)
	}
}

func TestAnArchiveNamingAFileTwiceIsRefused(t *testing.T) {
	data := build([2]string{"data/a", "1"}, [2]string{"data/a", "2"})
	if _, err := Read(bytes.NewReader(data), int64(len(data))); err == nil {
		t.Fatal("no error")
	}
}

func TestDamagedArchivesAreRefusedQuickly(t *testing.T) {
	data := build([2]string{"data/a.txt", "alpha"}, [2]string{"data/sub/b.lua", "beta = 1"})
	for n := 0; n < len(data); n++ {
		if a, err := Read(bytes.NewReader(data[:n]), int64(n)); err == nil {
			if _, err := a.ReadFile("data/sub/b.lua"); err == nil {
				t.Fatalf("cut to %d bytes: no error", n)
			}
		}
	}
	for i := 0; i+4 <= len(data); i++ {
		for _, v := range []uint32{0xffffffff, 0x7fffffff, 0x10000} {
			damaged := bytes.Clone(data)
			binary.LittleEndian.PutUint32(damaged[i:], v)
			allocs := testing.AllocsPerRun(1, func() {
				if a, err := Read(bytes.NewReader(damaged), int64(len(damaged))); err == nil {
					for _, name := range a.Names() {
						a.ReadFile(name)
					}
				}
			})
			if allocs > 100 {
				t.Fatalf("bytes %d..%d set to %#x: %v allocations", i, i+4, v, allocs)
			}
		}
	}
}

func FuzzRead(f *testing.F) {
	f.Add(build([2]string{"data/a.txt", "alpha"}, [2]string{"data/b", "beta"}))
	f.Fuzz(func(t *testing.T, data []byte) {
		a, err := Read(bytes.NewReader(data), int64(len(data)))
		if err != nil {
			return
		}
		for _, name := range a.Names() {
			if got, err := a.ReadFile(name); err == nil && len(got) > len(data) {
				t.Fatalf("%s: %d bytes from a %d-byte archive", name, len(got), len(data))
			}
		}
	})
}

func TestAnIndexLargerThanTheLimitIsRefused(t *testing.T) {
	var files [][2]string
	for size := 0; size <= maxIndex; size += 12 + 8 {
		files = append(files, [2]string{fmt.Sprintf("f%07x", len(files)), ""})
	}
	data := build(files...)
	if _, err := Read(bytes.NewReader(data), int64(len(data))); err == nil {
		t.Fatal("no error")
	}
}
