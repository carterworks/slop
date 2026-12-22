package cr2w

import (
	"encoding/binary"
	"errors"
	"fmt"
	"slices"
	"strings"
)

// maxFields is how many fields Fields decodes over a package's life, which
// bounds the work of reading chunks again and again, with room to spare over
// what the map's entity needs.
const maxFields = 1 << 14

// Package is a parsed RED4 package: the format of an entity template's
// compiledData buffer. Its chunks hold classes whose fields carry offsets
// rather than sizes. It keeps references into the input, and is not safe for
// concurrent use.
type Package struct {
	names, refs []string
	Chunks      []Export
	fieldsLeft  int
}

// ParsePackage reads the reference, name and chunk tables of a package. Only
// the version with seven sections, which compiled entities use, is known.
func ParsePackage(data []byte) (*Package, error) {
	const headerLen = 0x24
	if len(data) < headerLen || data[0] != 4 || binary.LittleEndian.Uint16(data[2:]) != 7 {
		return nil, errors.New("cr2w: not a version 4 package with seven sections")
	}
	u32 := func(at int) uint64 { return uint64(binary.LittleEndian.Uint32(data[at:])) }
	// Component IDs, eight bytes each, sit between the header and the
	// tables that the section offsets count from.
	base := headerLen + 8*u32(4)
	sections := make([]uint64, 6)
	for i := range sections {
		sections[i] = base + u32(8+4*i)
	}
	if !slices.IsSorted(sections) || sections[0] < base || sections[5] > uint64(len(data)) {
		return nil, errors.New("cr2w: package sections out of order or past the end")
	}
	// Names slice this one copy: a copy of each name's scan window would keep
	// up to maxName bytes alive per name.
	text := string(data)
	refs, err := pool(data, text, base, sections[0], sections[1], false)
	if err != nil {
		return nil, err
	}
	names, err := pool(data, text, base, sections[2], sections[3], true)
	if err != nil {
		return nil, err
	}
	p := &Package{names: names, refs: refs, fieldsLeft: maxFields}
	descs := data[sections[4]:sections[5]]
	p.Chunks = make([]Export, len(descs)/8)
	starts := make([]uint64, len(p.Chunks))
	for i := range p.Chunks {
		if p.Chunks[i].Class, err = p.name(binary.LittleEndian.Uint32(descs[8*i:])); err != nil {
			return nil, err
		}
		starts[i] = base + uint64(binary.LittleEndian.Uint32(descs[8*i+4:]))
		if starts[i] < sections[5] || starts[i] > uint64(len(data)) {
			return nil, fmt.Errorf("cr2w: package chunk %d outside the chunk data", i)
		}
	}
	// A chunk runs to the next one that starts after it.
	ends := slices.Sorted(slices.Values(starts))
	for i := 1; i < len(ends); i++ {
		if ends[i] == ends[i-1] {
			return nil, errors.New("cr2w: package chunks share a start")
		}
	}
	for i, s := range starts {
		end := uint64(len(data))
		if j, _ := slices.BinarySearch(ends, s+1); j < len(ends) {
			end = ends[j]
		}
		p.Chunks[i].Data = data[s:end]
	}
	return p, nil
}

// pool reads a table of descriptors, each a 23-bit offset from base and a
// length above it, whose strings lie between the descriptors' end and the
// table's. Names end with a zero byte instead of trusting the length.
func pool(data []byte, text string, base, descs, end uint64, terminated bool) ([]string, error) {
	count := (end - descs) / 4
	if terminated && count > uint64(len(data))-end {
		return nil, errors.New("cr2w: more package names than the input has bytes for")
	}
	out := make([]string, count)
	for i := range out {
		d := binary.LittleEndian.Uint32(data[descs+4*uint64(i):])
		at, n := base+uint64(d&0x7fffff), uint64(d>>23&0xff)
		if at < end || at > uint64(len(data)) {
			return nil, errors.New("cr2w: package string outside its pool")
		}
		s := text[at:min(at+maxName, uint64(len(text)))]
		if terminated {
			var ok bool
			if out[i], _, ok = strings.Cut(s, "\x00"); !ok {
				return nil, errors.New("cr2w: unterminated package name")
			}
			continue
		}
		if n > uint64(len(s)) {
			return nil, errors.New("cr2w: package reference past the end")
		}
		out[i] = s[:n]
	}
	return out, nil
}

func (p *Package) name(i uint32) (string, error) {
	if uint64(i) >= uint64(len(p.names)) {
		return "", fmt.Errorf("cr2w: package name index %d out of range", i)
	}
	return p.names[i], nil
}

// Fields reads a serialized class: a field count, then each field's name,
// type and offset from the class start. A value runs to the next field's
// offset or, for the last, to the end of v.
func (p *Package) Fields(v []byte) ([]Prop, error) {
	if len(v) < 2 {
		return nil, errShort
	}
	n := int(binary.LittleEndian.Uint16(v))
	if 2+8*n > len(v) {
		return nil, errShort
	}
	if n > p.fieldsLeft {
		return nil, errors.New("cr2w: package has more fields than an entity needs")
	}
	p.fieldsLeft -= n
	props := make([]Prop, n)
	offs := make([]int, n)
	for i := range props {
		d := v[2+8*i:]
		var err error
		if props[i].Name, err = p.name(uint32(binary.LittleEndian.Uint16(d))); err != nil {
			return nil, err
		}
		if props[i].Type, err = p.name(uint32(binary.LittleEndian.Uint16(d[2:]))); err != nil {
			return nil, err
		}
		offs[i] = int(binary.LittleEndian.Uint32(d[4:]))
		if offs[i] < 2+8*n || offs[i] > len(v) {
			return nil, errors.New("cr2w: package field outside its class")
		}
	}
	ends := slices.Sorted(slices.Values(offs))
	for i, off := range offs {
		end := len(v)
		if j, _ := slices.BinarySearch(ends, off+1); j < len(ends) {
			end = ends[j]
		}
		props[i].Value = v[off:end]
	}
	return props, nil
}

// Name decodes a CName or enum value.
func (p *Package) Name(v []byte) (string, error) {
	if len(v) < 2 {
		return "", errShort
	}
	return p.name(uint32(binary.LittleEndian.Uint16(v)))
}

// Ref decodes a resource reference into its path.
func (p *Package) Ref(v []byte) (string, error) {
	if len(v) < 2 {
		return "", errShort
	}
	i := int(binary.LittleEndian.Uint16(v))
	if i >= len(p.refs) {
		return "", fmt.Errorf("cr2w: package reference %d out of range", i)
	}
	return p.refs[i], nil
}
