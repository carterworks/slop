package pak_test

import (
	"bytes"
	"encoding/binary"
	"runtime"
	"testing"

	"gbsp/games/deep-rock-galactic/pak/paktest"
)

const footerSize = 221

func allocated(f func()) uint64 {
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	f()
	runtime.ReadMemStats(&after)
	return after.TotalAlloc - before.TotalAlloc
}

func madeUpPak() []byte { return paktest.Build("../../../", madeUpFiles()...) }

// readAll opens a pak and reads every file in it, and fails the test if a
// read returns bytes that no file of madeUpFiles holds: damage may make a
// pak unreadable, never wrong.
func readAll(t testing.TB, d []byte) (opened bool) {
	t.Helper()
	p, err := openBytes(t, d)
	if err != nil {
		return false
	}
	defer p.Close()
	for _, name := range p.Files() {
		b, err := p.Read(name)
		if err != nil {
			continue
		}
		if !holds(b) {
			t.Fatalf("%q read as %d bytes that no file holds", name, len(b))
		}
	}
	return true
}

func holds(b []byte) bool {
	for _, f := range madeUpFiles() {
		if bytes.Equal(f.Data, b) {
			return true
		}
	}
	return false
}

func TestOpenRefusesAFooterItDoesNotKnow(t *testing.T) {
	for name, mutate := range map[string]func(footer []byte){
		"version 10":                 func(f []byte) { binary.LittleEndian.PutUint32(f[21:], 10) },
		"version 12":                 func(f []byte) { binary.LittleEndian.PutUint32(f[21:], 12) },
		"an encrypted index":         func(f []byte) { f[16] = 1 },
		"another magic":              func(f []byte) { f[17] ^= 1 },
		"an index hash that differs": func(f []byte) { f[41] ^= 1 },
		"an index past the file":     func(f []byte) { binary.LittleEndian.PutUint64(f[25:], 1<<40) },
		"an index over the limit":    func(f []byte) { binary.LittleEndian.PutUint64(f[33:], 1<<30) },
	} {
		t.Run(name, func(t *testing.T) {
			d := madeUpPak()
			mutate(d[len(d)-footerSize:])
			if p, err := openBytes(t, d); err == nil {
				p.Close()
				t.Fatal("Open succeeded")
			}
		})
	}
}

func TestOpenRefusesTruncatedPaks(t *testing.T) {
	d := madeUpPak()
	for n := range len(d) {
		if p, err := openBytes(t, d[:n]); err == nil {
			p.Close()
			t.Fatalf("cut to %d of %d bytes: Open succeeded", n, len(d))
		}
	}
}

// The footer comes last, so cutting a pak only ever loses it; cutting the
// indexes in place, with their hashes made to match, reaches the parser.
func TestOpenRefusesIndexesCutShort(t *testing.T) {
	d := madeUpPak()
	footer := d[len(d)-footerSize:]
	indexOffset := binary.LittleEndian.Uint64(footer[25:])
	indexSize := binary.LittleEndian.Uint64(footer[33:])
	for n := range indexSize {
		cut := bytes.Clone(d)
		binary.LittleEndian.PutUint64(cut[len(cut)-footerSize+33:], n)
		paktest.Rehash(cut)
		if readAll(t, cut) {
			t.Fatalf("index cut to %d of %d bytes at %#x: Open succeeded", n, indexSize, indexOffset)
		}
	}
}

// Without this, damage tests would only ever see hashes that differ.
func TestRehashLetsDamageReachTheParser(t *testing.T) {
	d := madeUpPak()
	d[bytes.LastIndex(d, []byte("Top.txt"))] = 'S'
	paktest.Rehash(d)
	p, err := openBytes(t, d)
	if err != nil {
		t.Fatal(err)
	}
	defer p.Close()
	if b, err := p.Read("Sop.txt"); err != nil || !holds(b) {
		t.Fatalf("the renamed file: %v", err)
	}
}

func TestOpenSurvivesFlippedBytes(t *testing.T) {
	good := madeUpPak()
	for i := range good {
		for _, flip := range []byte{0xff, 0x80, 0x01} {
			d := bytes.Clone(good)
			d[i] ^= flip
			paktest.Rehash(d)
			readAll(t, d)
		}
	}
}

func TestOpenRefusesHostileNumbers(t *testing.T) {
	good := madeUpPak()
	// Every u32 and i64 in turn becomes huge: counts, lengths, sizes and offsets alike.
	for i := 0; i+4 <= len(good); i++ {
		for _, huge := range []uint64{0xfffffff0, 0x7ffffff0, 1 << 62, 1<<64 - 16} {
			d := bytes.Clone(good)
			if huge > 1<<32 {
				if i+8 > len(d) {
					continue
				}
				binary.LittleEndian.PutUint64(d[i:], huge)
			} else {
				binary.LittleEndian.PutUint32(d[i:], uint32(huge))
			}
			paktest.Rehash(d)
			if n := allocated(func() { readAll(t, d) }); n > 4<<20 {
				t.Fatalf("%#x at %d: %d KiB allocated", huge, i, n>>10)
			}
		}
	}
}

func FuzzOpenAndRead(f *testing.F) {
	f.Add(madeUpPak())
	f.Add(paktest.Build("../../../", paktest.File{Name: "A/B.txt", Data: []byte("b"), Method: "Zlib", Listed: true}))
	f.Fuzz(func(t *testing.T, d []byte) {
		paktest.Rehash(d)
		p, err := openBytes(t, d)
		if err != nil {
			return
		}
		defer p.Close()
		for _, name := range p.Files() {
			p.Read(name)
		}
	})
}
