// Package cr2w reads the exports and RTTI-serialized properties of
// REDengine 4 CR2W resources, as much as reading the journal and the
// localisation tables needs.
package cr2w

import (
	"encoding/binary"
	"errors"
	"fmt"
	"strings"
	"unicode/utf16"
)

var errShort = errors.New("cr2w: truncated")

// File is a parsed CR2W resource. It keeps references into the input.
type File struct {
	names   []string
	Exports []Export
}

// Export is one serialized object: its class and its property bytes.
type Export struct {
	Class string
	Data  []byte
}

// Prop is one serialized property with its value bytes still encoded.
type Prop struct {
	Name, Type string
	Value      []byte
}

const (
	headerLen   = 40
	tableCount  = 10
	nameLen     = 8
	exportLen   = 24
	stringTable = 0
	nameTable   = 1
	exportTable = 4
	// maxName bounds the scan for each name's end: a table of names that
	// all point into one long run of non-zero bytes would otherwise make
	// every lookup read to the end of it.
	maxName = 4096
)

// Parse reads the name and export tables of a CR2W resource.
func Parse(data []byte) (*File, error) {
	if len(data) < headerLen+tableCount*12 || string(data[:4]) != "CR2W" {
		return nil, errors.New("cr2w: not a CR2W resource")
	}
	table := func(i, itemLen int) (off, count uint64, err error) {
		h := data[headerLen+12*i:]
		off, count = uint64(binary.LittleEndian.Uint32(h)), uint64(binary.LittleEndian.Uint32(h[4:]))
		if off+count*uint64(itemLen) > uint64(len(data)) {
			return 0, 0, fmt.Errorf("cr2w: table %d overruns the file", i)
		}
		return off, count, nil
	}
	sOff, sLen, err := table(stringTable, 1)
	if err != nil {
		return nil, err
	}
	// Names slice this one copy: a copy per name would cost the string
	// table's size times the name count.
	strs := string(data[sOff : sOff+sLen])
	nOff, nCount, err := table(nameTable, nameLen)
	if err != nil {
		return nil, err
	}
	f := &File{names: make([]string, nCount)}
	for i := range f.names {
		at := uint64(binary.LittleEndian.Uint32(data[nOff+uint64(i)*nameLen:]))
		if at >= sLen {
			return nil, errors.New("cr2w: name outside the string table")
		}
		s, _, ok := strings.Cut(strs[at:min(at+maxName, sLen)], "\x00")
		if !ok && at+maxName < sLen {
			return nil, errors.New("cr2w: overlong name")
		}
		f.names[i] = s
	}
	eOff, eCount, err := table(exportTable, exportLen)
	if err != nil {
		return nil, err
	}
	f.Exports = make([]Export, eCount)
	for i := range f.Exports {
		e := data[eOff+uint64(i)*exportLen:]
		class, err := f.name(binary.LittleEndian.Uint16(e))
		if err != nil {
			return nil, err
		}
		size, off := uint64(binary.LittleEndian.Uint32(e[8:])), uint64(binary.LittleEndian.Uint32(e[12:]))
		if off+size > uint64(len(data)) {
			return nil, fmt.Errorf("cr2w: export %d overruns the file", i)
		}
		f.Exports[i] = Export{Class: class, Data: data[off : off+size]}
	}
	return f, nil
}

func (f *File) name(i uint16) (string, error) {
	if int(i) >= len(f.names) {
		return "", fmt.Errorf("cr2w: name index %d out of range", i)
	}
	return f.names[i], nil
}

// Props reads one serialized struct, a zero byte then properties up to a
// zero name index, and returns its properties and the bytes after it.
func (f *File) Props(b []byte) ([]Prop, []byte, error) {
	if len(b) < 1 || b[0] != 0 {
		return nil, nil, errors.New("cr2w: struct does not start with a zero byte")
	}
	b = b[1:]
	var props []Prop
	for {
		if len(b) < 2 {
			return nil, nil, errShort
		}
		ni := binary.LittleEndian.Uint16(b)
		if ni == 0 {
			return props, b[2:], nil
		}
		if len(b) < 8 {
			return nil, nil, errShort
		}
		// The size counts itself but not the two indices before it.
		size := uint64(binary.LittleEndian.Uint32(b[4:]))
		if size < 4 || 4+size > uint64(len(b)) {
			return nil, nil, errShort
		}
		name, err := f.name(ni)
		if err != nil {
			return nil, nil, err
		}
		typ, err := f.name(binary.LittleEndian.Uint16(b[2:]))
		if err != nil {
			return nil, nil, err
		}
		props = append(props, Prop{Name: name, Type: typ, Value: b[8 : 4+size]})
		b = b[4+size:]
	}
}

// Get returns the value of the named property, or nil when it is absent and
// so has its type's default.
func Get(props []Prop, name string) []byte {
	for _, p := range props {
		if p.Name == name {
			return p.Value
		}
	}
	return nil
}

// Name decodes a CName or enum value.
func (f *File) Name(v []byte) (string, error) {
	if len(v) < 2 {
		return "", errShort
	}
	return f.name(binary.LittleEndian.Uint16(v))
}

// String decodes a String value: a length whose first byte holds six bits,
// 0x40 for "more bytes follow" and 0x80 for UTF-8 (else UTF-16 code units),
// then seven bits per further byte with 0x80 for "more follow".
func String(v []byte) (string, error) {
	if len(v) == 0 {
		return "", errShort
	}
	first := v[0]
	n, p := uint64(first&0x3f), 1
	for shift, more := 6, first&0x40 != 0; more; shift += 7 {
		if p >= len(v) || shift > 27 {
			return "", errShort
		}
		n |= uint64(v[p]&0x7f) << shift
		more = v[p]&0x80 != 0
		p++
	}
	v = v[p:]
	if first&0x80 != 0 {
		if n > uint64(len(v)) {
			return "", errShort
		}
		return string(v[:n]), nil
	}
	if 2*n > uint64(len(v)) {
		return "", errShort
	}
	units := make([]uint16, n)
	for i := range units {
		units[i] = binary.LittleEndian.Uint16(v[2*i:])
	}
	return string(utf16.Decode(units)), nil
}

// LocalizationString decodes a LocalizationString value: eight bytes that
// are not the text's key, then a String holding "LocKey#N", a secondary key
// or literal text.
func LocalizationString(v []byte) (string, error) {
	if len(v) < 8 {
		return "", errShort
	}
	return String(v[8:])
}

// Handles decodes an array of handles into export indices, skipping nulls.
func Handles(v []byte) ([]int, error) {
	n, elems, err := Array(v, 4)
	if err != nil {
		return nil, err
	}
	out := make([]int, 0, n)
	for i := range n {
		if h, ok := Handle(elems[4*i:]); ok {
			out = append(out, h)
		}
	}
	return out, nil
}

// Handle decodes a handle into an export index. Handles count exports from
// one, leaving zero for null.
func Handle(v []byte) (int, bool) {
	if len(v) < 4 {
		return 0, false
	}
	h := int32(binary.LittleEndian.Uint32(v))
	return int(h) - 1, h > 0
}

// Array splits an array value into its length and element bytes. minLen is
// the smallest an element can be, which bounds the length by the input.
func Array(v []byte, minLen int) (int, []byte, error) {
	if len(v) < 4 {
		return 0, nil, errShort
	}
	n := uint64(binary.LittleEndian.Uint32(v))
	if n*uint64(minLen) > uint64(len(v)-4) {
		return 0, nil, errShort
	}
	return int(n), v[4:], nil
}
