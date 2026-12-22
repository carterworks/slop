package save

import (
	"encoding/binary"
	"strings"
)

// pkg is a node in the engine's package layout, the one ScriptableSystemsContainer uses for the
// game's script systems: a string pool, then objects, each a table of fields that name their type
// and give their offset, then the values. A field at its type's default is left out. The layout
// follows PixelRick's CyberpunkSaveEditor (MIT), source/redx/scripting/csystem.h and cobject.h.
//
// Reading stops at the first fault: every getter returns a zero value once err is set.
type pkg struct {
	strings []string
	objects []pkgObject
	depth   int
	err     error
}

type pkgObject struct {
	class string
	data  []byte
}

func readPackage(node []byte) *pkg {
	p := &pkg{}
	r := reader{b: node}
	r.take(4)
	size := int(uint32(r.i32()))
	blob := r.take(size)
	h := reader{b: blob}
	h.take(4)
	systems := int(uint32(h.i32()))
	var at [4]int
	for i := range at {
		at[i] = int(uint32(h.i32()))
	}
	if systems > 1 && int(uint32(h.i32())) != systems {
		return &pkg{err: errFormat}
	}
	if systems > 1 {
		h.take(8 * systems)
	}
	descs, text, table, data := at[0], at[1], at[2], at[3]
	base := h.b[min(h.p, len(h.b)):]
	if r.err != nil || h.err != nil || descs != 0 || text < descs || table < text || data < table || data > len(base) ||
		(text-descs)%4 != 0 || (data-table)%8 != 0 {
		return &pkg{err: errFormat}
	}
	for i := descs; i < text; i += 4 {
		d := binary.LittleEndian.Uint32(base[i:])
		start, n := int(d&0xffffff), int(d>>24)
		if n < 1 || start < text || start+n > table {
			return &pkg{err: errFormat}
		}
		p.strings = append(p.strings, string(base[start:start+n-1]))
	}
	starts := []int{}
	for i := table; i < data; i += 8 {
		class, start := int(binary.LittleEndian.Uint32(base[i:])), int(binary.LittleEndian.Uint32(base[i+4:]))
		if class >= len(p.strings) || start < data || start > len(base) || len(starts) > 0 && start < starts[len(starts)-1] {
			return &pkg{err: errFormat}
		}
		starts = append(starts, start)
		p.objects = append(p.objects, pkgObject{class: p.strings[class]})
	}
	for i := range p.objects {
		end := len(base)
		if i+1 < len(starts) {
			end = starts[i+1]
		}
		p.objects[i].data = base[starts[i]:end]
	}
	return p
}

func (p *pkg) fail() {
	if p.err == nil {
		p.err = errFormat
	}
}

type field struct {
	name, typ string
	at        int
}

// fields is an object or a struct. Its data runs to the end of what holds it, since only a value's
// type says where the value ends.
type fields struct {
	data  []byte
	table []field
}

func (p *pkg) open(data []byte) fields {
	if p.err != nil || len(data) < 2 {
		p.fail()
		return fields{}
	}
	n := int(binary.LittleEndian.Uint16(data))
	values := 2 + 8*n
	if values > len(data) {
		p.fail()
		return fields{}
	}
	f := fields{data: data, table: make([]field, n)}
	for i := range f.table {
		d := data[2+8*i:]
		name, typ, at := int(binary.LittleEndian.Uint16(d)), int(binary.LittleEndian.Uint16(d[2:])), int(binary.LittleEndian.Uint32(d[4:]))
		if name >= len(p.strings) || typ >= len(p.strings) || at < values || at > len(data) || i > 0 && at < f.table[i-1].at {
			p.fail()
			return fields{}
		}
		f.table[i] = field{p.strings[name], p.strings[typ], at}
	}
	return f
}

// value returns the bytes of the field named name, from its start to the end of f, or nil when
// the field is left out. A field of another type than typ is a fault.
func (p *pkg) value(f fields, name, typ string) []byte {
	for _, x := range f.table {
		if x.name == name {
			if x.typ != typ {
				p.fail()
				return nil
			}
			return f.data[x.at:]
		}
	}
	return nil
}

func (p *pkg) int32(f fields, name string) int {
	v := p.value(f, name, "Int32")
	if v == nil || p.err != nil {
		return 0
	}
	if len(v) < 4 {
		p.fail()
		return 0
	}
	return int(int32(binary.LittleEndian.Uint32(v)))
}

func (p *pkg) uint64(f fields, name string) uint64 {
	v := p.value(f, name, "Uint64")
	if v == nil || p.err != nil {
		return 0
	}
	if len(v) < 8 {
		p.fail()
		return 0
	}
	return binary.LittleEndian.Uint64(v)
}

// enum returns the name of the member a field holds, or "" for the enum's first member, which the
// game leaves out like any other default and so never names.
func (p *pkg) enum(f fields, name, typ string) string {
	v := p.value(f, name, typ)
	if v == nil || p.err != nil {
		return ""
	}
	if len(v) < 2 || int(binary.LittleEndian.Uint16(v)) >= len(p.strings) {
		p.fail()
		return ""
	}
	return p.strings[binary.LittleEndian.Uint16(v)]
}

// array returns the elements of an array field of structs, or none when the field is left out.
func (p *pkg) array(f fields, name, elem string) []fields {
	v := p.value(f, name, "array:"+elem)
	if v == nil || p.err != nil {
		return nil
	}
	count, at := p.count(v)
	var out []fields
	for range count {
		e := p.open(v[at:])
		n := p.end(e)
		if p.err != nil {
			return nil
		}
		e.data = e.data[:n]
		out = append(out, e)
		at += n
	}
	return out
}

func (p *pkg) handles(f fields, name, class string) []int {
	v := p.value(f, name, "array:handle:"+class)
	if v == nil || p.err != nil {
		return nil
	}
	count, _ := p.count(v)
	if 4+4*count > len(v) {
		p.fail()
		return nil
	}
	out := make([]int, count)
	for i := range out {
		out[i] = int(binary.LittleEndian.Uint32(v[4+4*i:]))
	}
	return out
}

func (p *pkg) count(v []byte) (count, at int) {
	if len(v) < 4 {
		p.fail()
		return 0, 0
	}
	// Each element takes at least one byte, so a count beyond that is a fault, not an allocation.
	count = int(binary.LittleEndian.Uint32(v))
	if count > len(v)-4 {
		p.fail()
		return 0, 0
	}
	return count, 4
}

var sizes = map[string]int{
	"Bool": 1, "Int8": 1, "Uint8": 1, "Int16": 2, "Uint16": 2, "CName": 2,
	"Int32": 4, "Uint32": 4, "Float": 4, "Int64": 8, "Uint64": 8, "Double": 8, "TweakDBID": 8,
}

// enums and structs are the types whose values array has to step over; a type in neither, nor in
// sizes, is a fault rather than a guess at its size.
var (
	enums = map[string]bool{
		"gamedataProficiencyType": true, "gamedataStatType": true, "gamedataDevelopmentPointType": true,
		"gamedataAttributeDataType": true, "gamedataNewPerkType": true,
	}
	structs = map[string]bool{
		"SProficiency": true, "SAttribute": true, "SDevelopmentPoints": true, "SAttributeData": true, "SNewPerk": true,
	}
)

// maxDepth bounds how deep types nest, since the types come from the file.
const maxDepth = 8

// end returns where the struct f ends: the end of its last value.
func (p *pkg) end(f fields) int {
	if p.err != nil {
		return 0
	}
	if len(f.table) == 0 {
		return 2
	}
	last := f.table[len(f.table)-1]
	return last.at + p.size(last.typ, f.data[last.at:])
}

func (p *pkg) size(typ string, v []byte) int {
	p.depth++
	defer func() { p.depth-- }()
	n := 0
	switch elem, isArray := strings.CutPrefix(typ, "array:"); {
	case p.err != nil:
		return 0
	case p.depth > maxDepth:
		p.fail()
	case isArray:
		count, at := p.count(v)
		for range count {
			at += p.size(elem, v[min(at, len(v)):])
		}
		n = at
	case strings.HasPrefix(typ, "handle:") || strings.HasPrefix(typ, "whandle:"):
		n = 4
	case sizes[typ] > 0:
		n = sizes[typ]
	case enums[typ]:
		n = 2
	case structs[typ]:
		n = p.end(p.open(v))
	default:
		p.fail()
	}
	if n > len(v) {
		p.fail()
		return 0
	}
	return n
}
