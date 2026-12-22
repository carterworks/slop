// Package waktest writes made-up archives in the layout of Noita's data.wak, for tests.
package waktest

import (
	"bytes"
	"encoding/binary"
)

type File struct {
	Name string
	Data []byte
}

// Build lays out an archive the way the game's is, as package wak describes.
func Build(files ...File) []byte {
	var index bytes.Buffer
	for _, f := range files {
		index.Write(make([]byte, 8))
		binary.Write(&index, binary.LittleEndian, uint32(len(f.Name)))
		index.WriteString(f.Name)
	}
	end := 16 + index.Len()
	out := binary.LittleEndian.AppendUint32(nil, 0)
	out = binary.LittleEndian.AppendUint32(out, uint32(len(files)))
	out = binary.LittleEndian.AppendUint32(out, uint32(end))
	out = binary.LittleEndian.AppendUint32(out, 0)
	idx := index.Bytes()
	at, offset := 0, end
	for _, f := range files {
		binary.LittleEndian.PutUint32(idx[at:], uint32(offset))
		binary.LittleEndian.PutUint32(idx[at+4:], uint32(len(f.Data)))
		at += 12 + len(f.Name)
		offset += len(f.Data)
	}
	out = append(out, idx...)
	for _, f := range files {
		out = append(out, f.Data...)
	}
	return out
}
