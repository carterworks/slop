// Package tweakdbtest builds small TweakDB files for tests, so that no game data has to be
// committed.
package tweakdbtest

import (
	"encoding/binary"
	"hash/fnv"
	"maps"
	"math"
	"slices"

	"gbsp/games/cyberpunk-2077/tweakdb"
)

// Value is a flat's value, encoded as the file holds it.
type Value struct {
	Type string
	Data []byte
}

func String(s string) Value { return Value{"String", text(s)} }
func CName(s string) Value  { return Value{"CName", text(s)} }
func Int32(v int32) Value   { return Value{"Int32", le32(nil, uint32(v))} }
func Float(v float32) Value { return Value{"Float", le32(nil, math.Float32bits(v))} }
func Ref(name string) Value { return Value{"TweakDBID", ref(nil, name)} }

func Refs(names ...string) Value {
	b := count(len(names))
	for _, n := range names {
		b = ref(b, n)
	}
	return Value{"array:TweakDBID", b}
}

func Floats(v ...float32) Value {
	b := count(len(v))
	for _, f := range v {
		b = le32(b, math.Float32bits(f))
	}
	return Value{"array:Float", b}
}

func Ints(v ...int32) Value {
	b := count(len(v))
	for _, i := range v {
		b = le32(b, uint32(i))
	}
	return Value{"array:Int32", b}
}

// Record is a record and its fields, by name. Type stands for the hash of the record's class.
type Record struct {
	Name   string
	Type   uint32
	Fields map[string]Value
}

// Build returns a TweakDB file holding records, with each field as a flat of its own.
func Build(records ...Record) []byte {
	type flat struct {
		id    tweakdb.ID
		value []byte
	}
	byType := map[string][]flat{}
	for _, r := range records {
		for _, name := range slices.Sorted(maps.Keys(r.Fields)) {
			v := r.Fields[name]
			byType[v.Type] = append(byType[v.Type], flat{tweakdb.IDOf(r.Name).Field(name), v.Data})
		}
	}
	types := slices.Sorted(maps.Keys(byType))
	const header = 32
	table := le32(nil, uint32(len(types)))
	var data []byte
	at := header + 4 + 20*len(types)
	for _, typ := range types {
		flats := byType[typ]
		section := le32(nil, uint32(len(flats)))
		for _, f := range flats {
			section = append(section, f.value...)
		}
		section = le32(section, uint32(len(flats)))
		for i, f := range flats {
			section = binary.LittleEndian.AppendUint64(section, uint64(f.id))
			section = le32(section, uint32(i))
		}
		table = binary.LittleEndian.AppendUint64(table, typeHash(typ))
		table = le32(le32(table, uint32(len(flats))), uint32(len(flats)))
		table = le32(table, uint32(at+len(data)))
		data = append(data, section...)
	}
	flatsEnd := header + len(table) + len(data)
	recs := le32(nil, uint32(len(records)))
	for _, r := range records {
		recs = binary.LittleEndian.AppendUint64(recs, uint64(tweakdb.IDOf(r.Name)))
		recs = le32(recs, r.Type)
	}
	queries := flatsEnd + len(recs)
	out := le32(nil, tweakdb.Magic)
	out = le32(le32(out, tweakdb.BlobVersion), tweakdb.ParserVersion)
	out = le32(out, 0)
	out = le32(le32(out, header), uint32(flatsEnd))
	out = le32(le32(out, uint32(queries)), uint32(queries+4))
	out = append(append(out, table...), data...)
	out = append(out, recs...)
	return le32(le32(out, 0), 0)
}

func typeHash(name string) uint64 {
	h := fnv.New64a()
	h.Write([]byte(name))
	return h.Sum64()
}

func le32(b []byte, v uint32) []byte { return binary.LittleEndian.AppendUint32(b, v) }

func ref(b []byte, name string) []byte {
	var id tweakdb.ID
	if name != "" {
		id = tweakdb.IDOf(name)
	}
	return binary.LittleEndian.AppendUint64(b, uint64(id))
}

// count is the packed length the file puts before an array or a string: six bits, 0x40 when
// more follow, then seven bits a byte with 0x80 when more follow.
func count(n int) []byte {
	out := []byte{byte(n & 0x3f)}
	for n >>= 6; n > 0; n >>= 7 {
		if len(out) == 1 {
			out[0] |= 0x40
		} else {
			out[len(out)-1] |= 0x80
		}
		out = append(out, byte(n&0x7f))
	}
	return out
}

// text marks UTF-8 with 0x80 in the length's first byte, as the game does for all but the
// empty string.
func text(s string) []byte {
	if s == "" {
		return []byte{0}
	}
	b := count(len(s))
	b[0] |= 0x80
	return append(b, s...)
}
