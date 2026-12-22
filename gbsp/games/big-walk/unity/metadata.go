package unity

import (
	"bytes"
	"encoding/binary"
)

// Metadata is an IL2CPP global-metadata.dat: the names of every class, field and enum constant
// that the game's compiled code was built from. Only version 39 is read, whose layout was worked
// out from the file itself: its header gives each section's offset, size and count, so a
// section's record size is checked rather than assumed, and a version with other record sizes
// is refused.
type Metadata struct {
	data     []byte
	sections [metaSections]metaSection
}

type metaSection struct{ offset, size, count uint32 }

const (
	metaMagic    = 0xFAB11BAF
	metaVersion  = 39
	metaSections = 31

	secLiterals      = 0
	secLiteralData   = 1
	secStrings       = 2
	secMethods       = 5
	secFieldDefaults = 7
	secDefaultData   = 8
	secFields        = 11
	secTypes         = 19

	typeSize         = 82
	fieldSize        = 12
	fieldDefaultSize = 12
	literalSize      = 4
	methodSize       = 32

	typeName        = 0
	typeNamespace   = 4
	typeDeclaring   = 12
	typeFieldStart  = 26
	typeMethodStart = 30
	typeMethodCount = 58
	typeFieldCount  = 62

	methodName  = 0
	methodToken = 20
)

// TypeDef is one class, struct or enum.
type TypeDef struct {
	Name      string
	Namespace string
	nested    bool
	index     int
	fieldAt   uint32
	fields    uint16
	methodAt  uint32
	methods   uint16
}

func ParseMetadata(b []byte) (*Metadata, error) {
	if len(b) < 8+metaSections*12 {
		return nil, formatError("metadata too short")
	}
	if binary.LittleEndian.Uint32(b) != metaMagic {
		return nil, formatError("no metadata signature")
	}
	if v := binary.LittleEndian.Uint32(b[4:]); v != metaVersion {
		return nil, formatError("metadata version %d", v)
	}
	m := &Metadata{data: b}
	for i := range m.sections {
		s := metaSection{
			offset: binary.LittleEndian.Uint32(b[8+i*12:]),
			size:   binary.LittleEndian.Uint32(b[12+i*12:]),
			count:  binary.LittleEndian.Uint32(b[16+i*12:]),
		}
		if uint64(s.offset)+uint64(s.size) > uint64(len(b)) {
			return nil, formatError("metadata section %d outside the file", i)
		}
		m.sections[i] = s
	}
	for _, want := range []struct {
		section int
		size    uint32
	}{{secTypes, typeSize}, {secFields, fieldSize}, {secFieldDefaults, fieldDefaultSize}, {secMethods, methodSize}, {secLiterals, literalSize}} {
		s := m.sections[want.section]
		if uint64(s.size) != uint64(s.count)*uint64(want.size) {
			return nil, formatError("metadata section %d holds records of another size", want.section)
		}
	}
	return m, nil
}

func (m *Metadata) record(section int, i uint32, size uint32) []byte {
	s := m.sections[section]
	at := s.offset + i*size
	return m.data[at : at+size]
}

func (m *Metadata) str(index uint32) (string, bool) {
	s := m.sections[secStrings]
	if index >= s.size {
		return "", false
	}
	rest := m.data[s.offset+index : s.offset+s.size]
	end := bytes.IndexByte(rest[:min(len(rest), maxPath)], 0)
	if end < 0 {
		return "", false
	}
	return string(rest[:end]), true
}

// strIs compares a string with name without scanning past it, since many records can point at one
// long string.
func (m *Metadata) strIs(index uint32, name string) bool {
	s := m.sections[secStrings]
	if index >= s.size {
		return false
	}
	rest := m.data[s.offset+index : s.offset+s.size]
	return len(rest) > len(name) && string(rest[:len(name)]) == name && rest[len(name)] == 0
}

// Type finds the one type of that name and namespace. A nested type is found by its own name.
func (m *Metadata) Type(namespace, name string) (TypeDef, error) {
	var found []TypeDef
	for i := uint32(0); i < m.sections[secTypes].count; i++ {
		r := m.record(secTypes, i, typeSize)
		if !m.strIs(binary.LittleEndian.Uint32(r[typeName:]), name) || !m.strIs(binary.LittleEndian.Uint32(r[typeNamespace:]), namespace) {
			continue
		}
		t := TypeDef{
			Name: name, Namespace: namespace, index: int(i),
			nested:   int32(binary.LittleEndian.Uint32(r[typeDeclaring:])) >= 0,
			fieldAt:  binary.LittleEndian.Uint32(r[typeFieldStart:]),
			fields:   binary.LittleEndian.Uint16(r[typeFieldCount:]),
			methodAt: binary.LittleEndian.Uint32(r[typeMethodStart:]),
			methods:  binary.LittleEndian.Uint16(r[typeMethodCount:]),
		}
		if t.methods > 0 && uint64(t.methodAt)+uint64(t.methods) > uint64(m.sections[secMethods].count) {
			return TypeDef{}, formatError("type %s has methods outside the table", name)
		}
		if t.fields > 0 && uint64(t.fieldAt)+uint64(t.fields) > uint64(m.sections[secFields].count) {
			return TypeDef{}, formatError("type %s has fields outside the table", name)
		}
		found = append(found, t)
	}
	if len(found) != 1 {
		return TypeDef{}, formatError("%d types named %s", len(found), name)
	}
	return found[0], nil
}

// Fields returns the names of a type's fields in the order they are declared, which is the order
// Unity serializes them in.
func (m *Metadata) Fields(t TypeDef) ([]string, error) {
	var names []string
	for i := uint32(0); i < uint32(t.fields); i++ {
		r := m.record(secFields, t.fieldAt+i, fieldSize)
		n, ok := m.str(binary.LittleEndian.Uint32(r))
		if !ok {
			return nil, formatError("field of %s has no name", t.Name)
		}
		names = append(names, n)
	}
	return names, nil
}

// Method returns the token of the one method of a type with that name. Its row, the token's low
// 24 bits, counts from 1 in the type's assembly.
func (m *Metadata) Method(t TypeDef, name string) (uint32, error) {
	var tokens []uint32
	for i := uint32(0); i < uint32(t.methods); i++ {
		r := m.record(secMethods, t.methodAt+i, methodSize)
		if m.strIs(binary.LittleEndian.Uint32(r[methodName:]), name) {
			tokens = append(tokens, binary.LittleEndian.Uint32(r[methodToken:]))
		}
	}
	if len(tokens) != 1 || tokens[0]>>24 != 0x06 || tokens[0]&0xFFFFFF == 0 {
		return 0, formatError("%d methods named %s.%s", len(tokens), t.Name, name)
	}
	return tokens[0], nil
}

// Literal returns a string literal of the compiled code: each record is where its UTF-8 bytes
// start, and they end where the next one's start.
func (m *Metadata) Literal(i uint32) (string, error) {
	s, data := m.sections[secLiterals], m.sections[secLiteralData]
	if i >= s.count {
		return "", formatError("no string literal %d", i)
	}
	start := binary.LittleEndian.Uint32(m.record(secLiterals, i, literalSize))
	end := data.size
	if i+1 < s.count {
		end = binary.LittleEndian.Uint32(m.record(secLiterals, i+1, literalSize))
	}
	if start > end || end > data.size {
		return "", formatError("string literal %d outside its section", i)
	}
	return string(m.data[data.offset+start : data.offset+end]), nil
}

// Enum returns an enum's constants by value. Its first field is the value itself and every
// other one must be a constant with a value. The values are written as compressed signed
// integers, and each must take exactly the bytes up to the next one's, which fails for an enum
// whose values are stored any other way.
func (m *Metadata) Enum(t TypeDef) (map[int32]string, error) {
	names, err := m.Fields(t)
	if err != nil {
		return nil, err
	}
	if len(names) < 2 || names[0] != "value__" {
		return nil, formatError("%s is not an enum", t.Name)
	}
	data := make(map[uint32]uint32)
	defaults := m.sections[secFieldDefaults]
	for i := uint32(0); i < defaults.count; i++ {
		r := m.record(secFieldDefaults, i, fieldDefaultSize)
		field := binary.LittleEndian.Uint32(r)
		if field > t.fieldAt && field < t.fieldAt+uint32(t.fields) {
			data[field-t.fieldAt] = binary.LittleEndian.Uint32(r[8:])
		}
	}
	blob := m.sections[secDefaultData]
	values := make(map[int32]string, len(names)-1)
	for i := 1; i < len(names); i++ {
		at, ok := data[uint32(i)]
		if !ok || at >= blob.size {
			return nil, formatError("%s.%s has no value", t.Name, names[i])
		}
		v, n, ok := compressedInt32(m.data[blob.offset+at : blob.offset+blob.size])
		if !ok {
			return nil, formatError("%s.%s has an unreadable value", t.Name, names[i])
		}
		if next, ok := data[uint32(i+1)]; ok && next != at+uint32(n) {
			return nil, formatError("%s.%s is not stored as a compressed integer", t.Name, names[i])
		}
		if _, dup := values[v]; dup {
			return nil, formatError("%s has two names for %d", t.Name, v)
		}
		values[v] = names[i]
	}
	return values, nil
}

// compressedInt32 reads IL2CPP's compressed integer: a length in the first byte's high bits, then
// the lowest bit set for a negative number. The five-byte form, for values of 2^29 and more, is
// refused: no enum read here needs it, and its byte order was not seen.
func compressedInt32(b []byte) (int32, int, bool) {
	if len(b) == 0 {
		return 0, 0, false
	}
	var u uint32
	n := 0
	switch first := b[0]; {
	case first&0x80 == 0:
		u, n = uint32(first), 1
	case first&0xC0 == 0x80:
		if len(b) < 2 {
			return 0, 0, false
		}
		u, n = uint32(first&0x3F)<<8|uint32(b[1]), 2
	case first&0xE0 == 0xC0:
		if len(b) < 4 {
			return 0, 0, false
		}
		u, n = uint32(first&0x1F)<<24|uint32(b[1])<<16|uint32(b[2])<<8|uint32(b[3]), 4
	case first == 0xFE:
		u, n = 0xFFFFFFFE, 1
	case first == 0xFF:
		u, n = 0xFFFFFFFF, 1
	default:
		return 0, 0, false
	}
	if u == 0xFFFFFFFF {
		return -1 << 31, n, true
	}
	if u&1 != 0 {
		return -int32(u>>1) - 1, n, true
	}
	return int32(u >> 1), n, true
}
