package cr2w_test

import (
	"bytes"
	"encoding/binary"
	"runtime"
	"testing"

	"gbsp/games/cyberpunk-2077/cr2w"
)

// withNames builds a resource whose every name points into one string table
// of strLen non-zero bytes broken by a zero every zeroEvery bytes, if it is set.
func withNames(names, strLen, zeroEvery int) []byte {
	strs := bytes.Repeat([]byte{'a'}, strLen)
	for i := zeroEvery - 1; zeroEvery > 0 && i < strLen; i += zeroEvery {
		strs[i] = 0
	}
	var nameTable []byte
	for i := range names {
		nameTable = binary.LittleEndian.AppendUint32(nameTable, uint32(4*i))
		nameTable = append(nameTable, make([]byte, 4)...)
	}
	const start = 40 + 10*12
	tables := make([]byte, 10*12)
	binary.LittleEndian.PutUint32(tables[0:], start)
	binary.LittleEndian.PutUint32(tables[4:], uint32(strLen))
	binary.LittleEndian.PutUint32(tables[12:], uint32(start+strLen))
	binary.LittleEndian.PutUint32(tables[16:], uint32(names))
	return bytes.Join([][]byte{[]byte("CR2W"), make([]byte, 36), tables, strs, nameTable}, nil)
}

func TestParseNamesCostNoMoreThanTheStringTable(t *testing.T) {
	for name, tt := range map[string]struct {
		data    []byte
		wantErr bool
	}{
		"long names that share a table":  {withNames(60000, 400_000, 4000), false},
		"names longer than any real one": {withNames(25000, 100_000, 0), true},
	} {
		t.Run(name, func(t *testing.T) {
			var before, after runtime.MemStats
			runtime.GC()
			runtime.ReadMemStats(&before)
			_, err := cr2w.Parse(tt.data)
			runtime.ReadMemStats(&after)
			n := after.TotalAlloc - before.TotalAlloc
			t.Logf("%d-byte file, %d MiB allocated", len(tt.data), n>>20)
			if (err != nil) != tt.wantErr {
				t.Fatalf("error = %v, want error: %v", err, tt.wantErr)
			}
			if n > 16<<20 {
				t.Fatalf("allocated %d MiB for a %d-byte file", n>>20, len(tt.data))
			}
		})
	}
}
