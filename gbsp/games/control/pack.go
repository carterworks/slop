package control

import (
	"bytes"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

// The game's data is in packs under packsPath: <pack>.bin is the table of contents of <pack>.rmdp,
// which stores its files uncompressed one after another.
const (
	packsPath  = "data_packfiles"
	tocVersion = 9
	tocStart   = 0x9d
	dirEntry   = 48
	fileEntry  = 60
	tableEnd   = 44
	// Far above the largest real table and the largest file read out of a pack, so that a crafted
	// size is refused rather than read into memory.
	maxTOCSize   = 16 << 20
	maxPackedLen = 16 << 20
)

var errPack = errors.New("not a pack table this reader knows")

func allPacks(string) bool { return true }

// readPacked reads the file called name from whichever of the install's packs that use allows
// holds it. A name found in no pack, or in more than one, is an error: either would make the
// answer depend on which pack was read.
func readPacked(install, name string, use func(pack string) bool) ([]byte, error) {
	entries, err := os.ReadDir(filepath.Join(install, packsPath))
	if err != nil {
		return nil, err
	}
	var found []byte
	var where string
	for _, e := range entries {
		pack, isTOC := strings.CutSuffix(e.Name(), ".bin")
		if !isTOC || !use(pack) {
			continue
		}
		toc := filepath.Join(install, packsPath, e.Name())
		table, err := readLimited(toc, maxTOCSize)
		if err != nil {
			return nil, err
		}
		off, size, err := findInTOC(table, name)
		if errors.Is(err, errNotInPack) {
			continue
		}
		if err != nil {
			return nil, fmt.Errorf("%s: %w", pack, err)
		}
		if where != "" {
			return nil, fmt.Errorf("%s is in both %s and %s", name, where, pack)
		}
		if found, err = readAt(strings.TrimSuffix(toc, ".bin")+".rmdp", off, size); err != nil {
			return nil, fmt.Errorf("%s: %w", pack, err)
		}
		where = pack
	}
	if where == "" {
		return nil, fmt.Errorf("%s: %w", name, errNotInPack)
	}
	return found, nil
}

var errNotInPack = errors.New("in no pack")

func findInTOC(b []byte, name string) (offset, size int64, err error) {
	r := reader{b: b}
	if len(b) == 0 || b[0] != 0 {
		return 0, 0, errPack
	}
	r.skip(1)
	if r.u32() != tocVersion {
		return 0, 0, errPack
	}
	dirs, files := int(r.u32()), int(r.u32())
	if r.err != nil || dirs > len(b)/dirEntry || files > len(b)/fileEntry {
		return 0, 0, errPack
	}
	table := tocStart + dirs*dirEntry
	names := table + files*fileEntry + tableEnd
	if names > len(b) || !bytes.Equal(b[names-tableEnd:names-tableEnd+16], bytes.Repeat([]byte{0xff}, 16)) {
		return 0, 0, errPack
	}
	found := false
	want := append([]byte(name), 0)
	for i := range files {
		e := reader{b: b, off: table + i*fileEntry}
		e.skip(20)
		at := int(e.u32())
		e.skip(4)
		off, n := e.u64(), e.u64()
		if at >= len(b)-names {
			return 0, 0, errPack
		}
		if !bytes.HasPrefix(b[names+at:], want) {
			continue
		}
		if found || off > 1<<62 || n > maxPackedLen {
			return 0, 0, errPack
		}
		found, offset, size = true, int64(off), int64(n)
	}
	if !found {
		return 0, 0, errNotInPack
	}
	return offset, size, nil
}

func readLimited(path string, limit int64) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, limit+1))
	if err == nil && int64(len(b)) > limit {
		err = fmt.Errorf("%s is larger than %d bytes", filepath.Base(path), limit)
	}
	return b, err
}

func readAt(path string, off, size int64) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return nil, err
	}
	if off+size > info.Size() {
		return nil, fmt.Errorf("%w: a file runs past the end of its pack", errPack)
	}
	b := make([]byte, size)
	_, err = f.ReadAt(b, off)
	return b, err
}
