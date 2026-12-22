// Package tweakdb reads the game's TweakDB, r6/cache/tweakdb.bin or, with the expansion,
// tweakdb_ep1.bin, which holds the base game's records too: the records that describe the game's
// items, perks, skills and stats.
//
// The file is a header, then the flats, then the records. The flats are grouped by value type,
// each group its values and then its keys, a field id and the index of its value. A record is only
// an id and a hash of its class: its fields are the flats whose id is the hash of the record's
// name, a dot and the field's name. Ids are a CRC-32 of the name and its length, and a CRC-32 can
// be continued, so a record's fields are found from its id alone. Groups are known by the 64-bit
// FNV-1a hash of their type's name, and names stored as values are text.
//
// The layout here was worked out from the game's own files; no code was ported.
package tweakdb

import (
	"encoding/binary"
	"errors"
	"hash/crc32"
	"hash/fnv"
	"math"

	"gbsp/games/cyberpunk-2077/cr2w"
)

const (
	Magic         = 0x0bb1db47
	BlobVersion   = 8
	ParserVersion = 4
)

var (
	ErrVersion = errors.New("tweakdb: unknown version of the file")
	errFormat  = errors.New("tweakdb: damaged file")
)

// ID names a record or a field: a CRC-32 of the name, then its length in the next byte. The game
// keeps an offset in the top bytes, which is no part of the name.
type ID uint64

const idBits = 1<<40 - 1

func IDOf(name string) ID {
	if len(name) > 0xff {
		return 0
	}
	return ID(crc32.ChecksumIEEE([]byte(name))) | ID(len(name))<<32
}

// Field returns the id of the record's field name, or 0 when the name would be too long.
func (id ID) Field(name string) ID {
	n := int(id>>32) + 1 + len(name)
	if id == 0 || n > 0xff {
		return 0
	}
	return ID(crc32.Update(uint32(id), crc32.IEEETable, []byte("."+name))) | ID(n)<<32
}

// fixedSizes are the types read here whose values have one size; the others are a packed
// length and that many units.
var fixedSizes = map[string]int{"Int32": 4, "Float": 4, "TweakDBID": 8}

var elemSizes = map[string]int{"array:Int32": 4, "array:Float": 4, "array:TweakDBID": 8}

var read = []string{"String", "CName", "Int32", "Float", "TweakDBID", "array:TweakDBID", "array:Float", "array:Int32"}

type group struct {
	values [][]byte
	keys   map[ID]uint32
}

type DB struct {
	groups  map[string]*group
	records []ID
}

func Parse(data []byte) (*DB, error) {
	r := reader{b: data}
	magic, blob, parser := r.u32(), r.u32(), r.u32()
	if r.err == nil && (magic != Magic || blob != BlobVersion || parser != ParserVersion) {
		return nil, ErrVersion
	}
	r.u32()
	flats, records, queries, tags := int(r.u32()), int(r.u32()), int(r.u32()), int(r.u32())
	// The queries and group tags are not read here, but a file cut short loses them first.
	q, g := reader{b: data, at: queries}, reader{b: data, at: tags}
	q.count(12)
	g.count(9)
	if r.err != nil || q.err != nil || g.err != nil {
		return nil, errFormat
	}
	byHash := map[uint64]string{}
	for _, t := range read {
		h := fnv.New64a()
		h.Write([]byte(t))
		byHash[h.Sum64()] = t
	}
	db := &DB{groups: map[string]*group{}}
	t := reader{b: data, at: flats}
	types := t.count(20)
	for range types {
		hash := t.u64()
		t.u32()
		t.u32()
		at := int(t.u32())
		name, ok := byHash[hash]
		if t.err != nil || !ok {
			continue
		}
		if db.groups[name] != nil {
			return nil, errFormat
		}
		g, err := readGroup(data, at, name)
		if err != nil {
			return nil, err
		}
		db.groups[name] = g
	}
	rs := reader{b: data, at: records}
	n := rs.count(12)
	for range n {
		db.records = append(db.records, ID(rs.u64())&idBits)
		rs.u32()
	}
	if t.err != nil || rs.err != nil {
		return nil, errFormat
	}
	return db, nil
}

func readGroup(data []byte, at int, typ string) (*group, error) {
	r := reader{b: data, at: at}
	g := &group{keys: map[ID]uint32{}}
	n := r.count(1)
	for range n {
		start := r.at
		r.skip(typ)
		if r.err != nil {
			return nil, errFormat
		}
		g.values = append(g.values, data[start:r.at])
	}
	keys := r.count(12)
	for range keys {
		id, i := ID(r.u64())&idBits, r.u32()
		if r.err != nil || int(i) >= len(g.values) {
			return nil, errFormat
		}
		g.keys[id] = i
	}
	if r.err != nil {
		return nil, errFormat
	}
	return g, nil
}

type reader struct {
	b   []byte
	at  int
	err error
}

func (r *reader) take(n int) []byte {
	if r.err != nil || n < 0 || r.at < 0 || n > len(r.b)-r.at {
		r.err = errFormat
		return nil
	}
	out := r.b[r.at : r.at+n]
	r.at += n
	return out
}

func (r *reader) u32() uint32 {
	if b := r.take(4); b != nil {
		return binary.LittleEndian.Uint32(b)
	}
	return 0
}

func (r *reader) u64() uint64 {
	if b := r.take(8); b != nil {
		return binary.LittleEndian.Uint64(b)
	}
	return 0
}

// count reads a u32 count of entries of at least size bytes, refusing one the rest of the file
// cannot hold.
func (r *reader) count(size int) int {
	n := int(r.u32())
	if r.err == nil && n > (len(r.b)-r.at)/size {
		r.err = errFormat
	}
	if r.err != nil {
		return 0
	}
	return n
}

// packed reads the length before a string or an array, leaving out a string's UTF-8 bit.
func (r *reader) packed() int {
	first := r.take(1)
	if r.err != nil {
		return 0
	}
	n := int(first[0] & 0x3f)
	for shift, more := 6, first[0]&0x40 != 0; more; shift += 7 {
		b := r.take(1)
		if r.err != nil || shift > 27 {
			r.err = errFormat
			return 0
		}
		n |= int(b[0]&0x7f) << shift
		more = b[0]&0x80 != 0
	}
	return n
}

func (r *reader) skip(typ string) {
	switch {
	case fixedSizes[typ] > 0:
		r.take(fixedSizes[typ])
	case elemSizes[typ] > 0:
		n := r.packed()
		if n > (len(r.b)-r.at)/elemSizes[typ] {
			r.err = errFormat
			return
		}
		r.take(n * elemSizes[typ])
	default:
		utf8 := r.at < len(r.b) && r.b[r.at]&0x80 != 0
		n := r.packed()
		if !utf8 {
			n *= 2
		}
		r.take(n)
	}
}

func (db *DB) Records() []ID { return db.records }

func (db *DB) value(rec ID, field, typ string) ([]byte, bool) {
	g := db.groups[typ]
	if g == nil {
		return nil, false
	}
	i, ok := g.keys[rec.Field(field)]
	if !ok {
		return nil, false
	}
	return g.values[i], true
}

// Text reads a String or a CName: the file stores both as text.
func (db *DB) Text(rec ID, field string) (string, bool) {
	v, ok := db.value(rec, field, "String")
	if !ok {
		v, ok = db.value(rec, field, "CName")
	}
	if !ok {
		return "", false
	}
	s, err := cr2w.String(v)
	return s, err == nil
}

func (db *DB) Int(rec ID, field string) (int, bool) {
	v, ok := db.value(rec, field, "Int32")
	if !ok {
		return 0, false
	}
	return int(int32(binary.LittleEndian.Uint32(v))), true
}

func (db *DB) Float(rec ID, field string) (float32, bool) {
	v, ok := db.value(rec, field, "Float")
	if !ok {
		return 0, false
	}
	return math.Float32frombits(binary.LittleEndian.Uint32(v)), true
}

// Ref reads a reference to another record, 0 for none.
func (db *DB) Ref(rec ID, field string) (ID, bool) {
	v, ok := db.value(rec, field, "TweakDBID")
	if !ok {
		return 0, false
	}
	return ID(binary.LittleEndian.Uint64(v)) & idBits, true
}

func (db *DB) Refs(rec ID, field string) ([]ID, bool) {
	return elems(db, rec, field, "array:TweakDBID", func(b []byte) ID { return ID(binary.LittleEndian.Uint64(b)) & idBits })
}

func (db *DB) Floats(rec ID, field string) ([]float32, bool) {
	return elems(db, rec, field, "array:Float", func(b []byte) float32 { return math.Float32frombits(binary.LittleEndian.Uint32(b)) })
}

func (db *DB) Ints(rec ID, field string) ([]int32, bool) {
	return elems(db, rec, field, "array:Int32", func(b []byte) int32 { return int32(binary.LittleEndian.Uint32(b)) })
}

// elems decodes an array whose bounds Parse checked.
func elems[T any](db *DB, rec ID, field, typ string, decode func([]byte) T) ([]T, bool) {
	v, ok := db.value(rec, field, typ)
	if !ok {
		return nil, false
	}
	r := reader{b: v}
	n := r.packed()
	size := elemSizes[typ]
	out := make([]T, n)
	for i := range out {
		out[i] = decode(r.take(size))
	}
	return out, true
}
