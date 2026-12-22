// Package cr2wtest builds made-up CR2W resources for tests.
package cr2wtest

import (
	"bytes"
	"encoding/binary"
)

// Prop is one property to serialize: its name, its type's name and its value's bytes.
type Prop struct {
	Name, Type string
	Value      []byte
}

// P is a Prop, for callers outside this package that would rather not name its fields.
func P(name, typ string, value []byte) Prop { return Prop{name, typ, value} }

type Builder struct {
	names   []string
	index   map[string]uint16
	classes []uint16
	exports [][]byte
}

// New starts a CR2W resource with no exports.
func New() *Builder {
	return &Builder{names: []string{""}, index: map[string]uint16{"": 0}}
}

func (b *Builder) Name(s string) uint16 {
	if i, ok := b.index[s]; ok {
		return i
	}
	b.index[s] = uint16(len(b.names))
	b.names = append(b.names, s)
	return b.index[s]
}

func (b *Builder) Enum(s string) []byte { return binary.LittleEndian.AppendUint16(nil, b.Name(s)) }

// Props serializes a property list, as an export or an inline struct holds it.
func (b *Builder) Props(ps ...Prop) []byte {
	out := []byte{0}
	for _, p := range ps {
		out = binary.LittleEndian.AppendUint16(out, b.Name(p.Name))
		out = binary.LittleEndian.AppendUint16(out, b.Name(p.Type))
		out = binary.LittleEndian.AppendUint32(out, uint32(4+len(p.Value)))
		out = append(out, p.Value...)
	}
	return binary.LittleEndian.AppendUint16(out, 0)
}

// Export adds an object and returns the handle value that points at it.
func (b *Builder) Export(class string, ps ...Prop) int32 {
	b.classes = append(b.classes, b.Name(class))
	b.exports = append(b.exports, b.Props(ps...))
	return int32(len(b.exports))
}

// Bytes returns the resource.
func (b *Builder) Bytes() []byte {
	var strs []byte
	var names []byte
	for _, n := range b.names {
		names = binary.LittleEndian.AppendUint32(names, uint32(len(strs)))
		names = binary.LittleEndian.AppendUint32(names, 0)
		strs = append(append(strs, n...), 0)
	}
	const start = 40 + 10*12
	exportsAt := start + len(strs) + len(names)
	dataAt := exportsAt + 24*len(b.exports)
	var exports, data []byte
	for i, e := range b.exports {
		exports = binary.LittleEndian.AppendUint16(exports, b.classes[i])
		exports = append(exports, make([]byte, 6)...)
		exports = binary.LittleEndian.AppendUint32(exports, uint32(len(e)))
		exports = binary.LittleEndian.AppendUint32(exports, uint32(dataAt+len(data)))
		exports = append(exports, make([]byte, 8)...)
		data = append(data, e...)
	}
	tables := make([]byte, 10*12)
	put := func(i, off, count int) {
		binary.LittleEndian.PutUint32(tables[12*i:], uint32(off))
		binary.LittleEndian.PutUint32(tables[12*i+4:], uint32(count))
	}
	put(0, start, len(strs))
	put(1, start+len(strs), len(b.names))
	put(4, exportsAt, len(b.exports))
	out := append([]byte("CR2W"), make([]byte, 36)...)
	out = append(out, tables...)
	return bytes.Join([][]byte{out, strs, names, exports, data}, nil)
}

// String serializes a String or a CName stored as text.
func String(s string) []byte {
	n := len(s)
	out := []byte{0x80 | byte(n&0x3f)}
	if n >>= 6; n > 0 {
		out[0] |= 0x40
		for {
			b := byte(n & 0x7f)
			if n >>= 7; n > 0 {
				b |= 0x80
			}
			out = append(out, b)
			if n == 0 {
				break
			}
		}
	}
	return append(out, s...)
}

// LocalizationString serializes a LocalizationString holding s.
func LocalizationString(s string) []byte { return append(make([]byte, 8), String(s)...) }

// Handles serializes an array of handles.
func Handles(hs ...int32) []byte {
	out := binary.LittleEndian.AppendUint32(nil, uint32(len(hs)))
	for _, h := range hs {
		out = binary.LittleEndian.AppendUint32(out, uint32(h))
	}
	return out
}

// Handle serializes a handle.
func Handle(h int32) []byte { return binary.LittleEndian.AppendUint32(nil, uint32(h)) }
