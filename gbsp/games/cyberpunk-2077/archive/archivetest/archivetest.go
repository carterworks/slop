// Package archivetest builds small RDAR archives for tests, so that no game
// data has to be committed.
package archivetest

import (
	"bytes"
	"encoding/binary"
	"maps"
	"slices"

	"gbsp/games/cyberpunk-2077/archive"
)

// Build returns an archive holding each resource, keyed by path, as one
// uncompressed segment.
func Build(files map[string][]byte) []byte {
	var data, fileTable, segTable []byte
	for i, p := range slices.Sorted(maps.Keys(files)) {
		b := files[p]
		fileTable = binary.LittleEndian.AppendUint64(fileTable, archive.Hash(p))
		fileTable = append(fileTable, make([]byte, 12)...)
		fileTable = binary.LittleEndian.AppendUint32(fileTable, uint32(i))
		fileTable = binary.LittleEndian.AppendUint32(fileTable, uint32(i+1))
		fileTable = append(fileTable, make([]byte, 28)...)
		segTable = binary.LittleEndian.AppendUint64(segTable, uint64(40+len(data)))
		segTable = binary.LittleEndian.AppendUint32(segTable, uint32(len(b)))
		segTable = binary.LittleEndian.AppendUint32(segTable, uint32(len(b)))
		data = append(data, b...)
	}
	index := make([]byte, 28)
	binary.LittleEndian.PutUint32(index[16:], uint32(len(files)))
	binary.LittleEndian.PutUint32(index[20:], uint32(len(files)))
	index = bytes.Join([][]byte{index, fileTable, segTable}, nil)
	header := make([]byte, 40)
	copy(header, "RDAR")
	binary.LittleEndian.PutUint64(header[8:], uint64(40+len(data)))
	binary.LittleEndian.PutUint32(header[16:], uint32(len(index)))
	return bytes.Join([][]byte{header, data, index}, nil)
}
