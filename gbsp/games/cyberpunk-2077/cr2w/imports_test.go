package cr2w_test

import (
	"bytes"
	"encoding/binary"
	"slices"
	"testing"

	"gbsp/games/cyberpunk-2077/cr2w"
)

func withImports(strs string, offsets ...uint32) []byte {
	const start = 40 + 10*12
	tables := make([]byte, 10*12)
	binary.LittleEndian.PutUint32(tables[0:], start)
	binary.LittleEndian.PutUint32(tables[4:], uint32(len(strs)))
	binary.LittleEndian.PutUint32(tables[24:], uint32(start+len(strs)))
	binary.LittleEndian.PutUint32(tables[28:], uint32(len(offsets)))
	var imports []byte
	for _, o := range offsets {
		imports = binary.LittleEndian.AppendUint32(imports, o)
		imports = append(imports, 0, 0, 0, 0)
	}
	return bytes.Join([][]byte{[]byte("CR2W"), make([]byte, 36), tables, []byte(strs), imports}, nil)
}

func TestImports(t *testing.T) {
	got, err := cr2w.Imports(withImports("\x00base\\a.xbm\x00base\\b.mt\x00", 12, 1))
	if err != nil || !slices.Equal(got, []string{`base\b.mt`, `base\a.xbm`}) {
		t.Fatalf("Imports = %q, %v", got, err)
	}
	for _, bad := range [][]byte{
		withImports("\x00abc", 1),
		withImports("\x00abc\x00", 9),
		withImports("\x00abc\x00", 1)[:170],
	} {
		if _, err := cr2w.Imports(bad); err == nil {
			t.Errorf("no error for %q", bad)
		}
	}
}
