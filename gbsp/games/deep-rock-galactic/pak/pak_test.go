package pak_test

import (
	"bytes"
	"errors"
	"io/fs"
	"math/rand/v2"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"

	"gbsp/games/deep-rock-galactic/pak"
	"gbsp/games/deep-rock-galactic/pak/paktest"
)

// openBytes writes data to the same file each time a test calls it, since
// damage tests open thousands of paks.
func openBytes(t testing.TB, data []byte) (*pak.Pak, error) {
	t.Helper()
	path := filepath.Join(tempDir(t), "x.pak")
	if err := os.WriteFile(path, data, 0o644); err != nil {
		t.Fatal(err)
	}
	return pak.Open(path)
}

var tempDirs sync.Map

func tempDir(t testing.TB) string {
	if d, ok := tempDirs.Load(t); ok {
		return d.(string)
	}
	d := t.TempDir()
	tempDirs.Store(t, d)
	t.Cleanup(func() { tempDirs.Delete(t) })
	return d
}

func noise(n int) []byte {
	r := rand.New(rand.NewPCG(1, uint64(n)))
	b := make([]byte, n)
	for i := range b {
		b[i] = byte(r.Uint32())
	}
	return b
}

// madeUpFiles has one of each kind of entry the reader must decode.
func madeUpFiles() []paktest.File {
	text := []byte(strings.Repeat("a thing among things ", 400))
	return []paktest.File{
		{Name: "Game/Things/Thing.uasset", Data: []byte("\xC1\x83\x2A\x9Ea made-up package")},
		{Name: "Game/Things/Thing.uexp", Data: text, Method: "Zlib"},
		{Name: "Game/Things/Big.ubulk", Data: append(noise(600), text...), Method: "Zlib", BlockSize: 256},
		{Name: "Game/Things/Odd.ubulk", Data: text, Method: "Zlib", BlockSize: 1000},
		{Name: "Game/Other/Wide.bin", Data: text, Method: "Zlib", BlockSize: 2048, Wide: true},
		{Name: "Game/Other/WideStored.bin", Data: noise(40), Wide: true},
		{Name: "Game/Other/Listed.bin", Data: text, Method: "Zlib", BlockSize: 2048, Listed: true},
		{Name: "Game/Other/ListedStored.bin", Data: []byte("listed"), Listed: true},
		{Name: "Game/Other/Empty.bin"},
		{Name: "Game/Other/EmptyZlib.bin", Method: "Zlib"},
		{Name: "Game/Thïngs/Ünïcode.txt", Data: []byte("wide name")},
		{Name: "Top.txt", Data: []byte("in the root directory")},
	}
}

func TestOpenReadsEveryKindOfEntry(t *testing.T) {
	files := madeUpFiles()
	p, err := openBytes(t, paktest.Build("../../../", files...))
	if err != nil {
		t.Fatal(err)
	}
	defer p.Close()

	var want []string
	for _, f := range files {
		want = append(want, f.Name)
	}
	slices.Sort(want)
	if !slices.Equal(p.Files(), want) {
		t.Fatalf("Files() = %q, want %q", p.Files(), want)
	}
	for _, f := range files {
		b, err := p.Read(f.Name)
		if err != nil {
			t.Errorf("%s: %v", f.Name, err)
		} else if !bytes.Equal(b, f.Data) {
			t.Errorf("%s: read %d bytes that differ from the %d written", f.Name, len(b), len(f.Data))
		}
	}
}

func TestFilesJoinTheMountPointWithTheirPaths(t *testing.T) {
	p, err := openBytes(t, paktest.Build("../../../Game/Plugins/", paktest.File{Name: "Mod/A.txt"}, paktest.File{Name: "B.txt"}))
	if err != nil {
		t.Fatal(err)
	}
	defer p.Close()
	if want := []string{"Game/Plugins/B.txt", "Game/Plugins/Mod/A.txt"}; !slices.Equal(p.Files(), want) {
		t.Fatalf("Files() = %q, want %q", p.Files(), want)
	}
}

func TestReadOfAMissingFileIsNotExist(t *testing.T) {
	p, err := openBytes(t, paktest.Build("../../../", madeUpFiles()...))
	if err != nil {
		t.Fatal(err)
	}
	defer p.Close()
	if _, err := p.Read("Game/Things/Missing.uasset"); !errors.Is(err, fs.ErrNotExist) {
		t.Fatalf("err = %v, want fs.ErrNotExist", err)
	}
}

func TestReadsRunAtOnce(t *testing.T) {
	files := madeUpFiles()
	p, err := openBytes(t, paktest.Build("../../../", files...))
	if err != nil {
		t.Fatal(err)
	}
	defer p.Close()
	var wg sync.WaitGroup
	for range 8 {
		for _, f := range files {
			wg.Go(func() {
				if b, err := p.Read(f.Name); err != nil || !bytes.Equal(b, f.Data) {
					t.Errorf("%s: %v", f.Name, err)
				}
			})
		}
	}
	wg.Wait()
}

func TestReadRefusesWhatItCannotDecode(t *testing.T) {
	data := []byte(strings.Repeat("secret ", 100))
	for name, f := range map[string]paktest.File{
		"an encrypted stored file":     {Data: data, Encrypted: true},
		"an encrypted compressed file": {Data: data, Method: "Zlib", Encrypted: true},
		"another compression method":   {Data: data, Method: "Oodle"},
	} {
		t.Run(name, func(t *testing.T) {
			f.Name = "Game/Things/Thing.uexp"
			p, err := openBytes(t, paktest.Build("../../../", f, paktest.File{Name: "Game/Fine.txt", Data: data}))
			if err != nil {
				t.Fatalf("Open: %v", err)
			}
			defer p.Close()
			if _, err := p.Read(f.Name); err == nil {
				t.Fatal("Read succeeded")
			}
			if b, err := p.Read("Game/Fine.txt"); err != nil || !bytes.Equal(b, data) {
				t.Fatalf("the other file: %v", err)
			}
		})
	}
}

func TestReadRefusesAFileOverTheSizeLimit(t *testing.T) {
	if testing.Short() {
		t.Skip("compresses 300 MiB")
	}
	big := paktest.File{Name: "Game/Huge.bin", Data: make([]byte, 300<<20), Method: "Zlib", BlockSize: 300 << 20}
	p, err := openBytes(t, paktest.Build("../../../", big))
	big.Data = nil
	if err != nil {
		t.Fatal(err)
	}
	defer p.Close()
	n := allocated(func() { _, err = p.Read(big.Name) })
	if err == nil {
		t.Fatal("Read succeeded")
	}
	if n > 4<<20 {
		t.Fatalf("allocated %d MiB", n>>20)
	}
}
