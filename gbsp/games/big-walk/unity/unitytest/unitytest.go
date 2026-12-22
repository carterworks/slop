// Package unitytest writes made-up Unity files in the layouts package unity reads: a UnityFS
// bundle, the serialized files in it, the objects in those, and IL2CPP metadata. Nothing in them
// comes from a game.
package unitytest

import (
	"bytes"
	"debug/pe"
	"encoding/binary"
	"math"
)

type writer struct{ bytes.Buffer }

func (w *writer) u8(v uint8)       { w.WriteByte(v) }
func (w *writer) u16(v uint16)     { binary.Write(w, binary.LittleEndian, v) }
func (w *writer) u32(v uint32)     { binary.Write(w, binary.LittleEndian, v) }
func (w *writer) i32(v int32)      { binary.Write(w, binary.LittleEndian, v) }
func (w *writer) i64(v int64)      { binary.Write(w, binary.LittleEndian, v) }
func (w *writer) f32(v float32)    { w.u32(math.Float32bits(v)) }
func (w *writer) be32(v uint32)    { binary.Write(w, binary.BigEndian, v) }
func (w *writer) be64(v int64)     { binary.Write(w, binary.BigEndian, v) }
func (w *writer) be16(v uint16)    { binary.Write(w, binary.BigEndian, v) }
func (w *writer) cstring(s string) { w.WriteString(s); w.WriteByte(0) }
func (w *writer) align(n int) {
	for w.Len()%n != 0 {
		w.WriteByte(0)
	}
}

// str writes Unity's aligned string: a length, the bytes, padding to four.
func (w *writer) str(s string) {
	w.u32(uint32(len(s)))
	w.WriteString(s)
	w.align(4)
}

type PPtr struct {
	File   int32
	PathID int64
}

func (w *writer) pptr(p PPtr) { w.i32(p.File); w.i64(p.PathID) }

type File struct {
	Path string
	Data []byte
}

// Bundle writes a UnityFS bundle of files in blocks of blockSize bytes, alternately stored and
// LZ4-compressed, with its directory compressed by LZ4 after the header.
func Bundle(files []File, blockSize int) []byte {
	var data []byte
	var nodes writer
	nodes.be32(uint32(len(files)))
	for _, f := range files {
		nodes.be64(int64(len(data)))
		nodes.be64(int64(len(f.Data)))
		nodes.be32(4)
		nodes.cstring(f.Path)
		data = append(data, f.Data...)
	}
	var blocks, info writer
	info.Write(make([]byte, 16))
	count := (len(data) + blockSize - 1) / blockSize
	info.be32(uint32(count))
	for i := 0; i < count; i++ {
		chunk := data[i*blockSize : min(len(data), (i+1)*blockSize)]
		stored := i%2 == 0
		packed := chunk
		flags := uint16(0)
		if !stored {
			packed, flags = LZ4(chunk), 3
		}
		info.be32(uint32(len(chunk)))
		info.be32(uint32(len(packed)))
		info.be16(flags)
		blocks.Write(packed)
	}
	info.Write(nodes.Bytes())
	packedInfo := LZ4(info.Bytes())

	var head writer
	head.cstring("UnityFS")
	head.be32(8)
	head.cstring("5.x.x")
	head.cstring("6000.0.0f1")
	sizeAt := head.Len()
	head.be64(0)
	head.be32(uint32(len(packedInfo)))
	head.be32(uint32(info.Len()))
	head.be32(0x200 | 0x40 | 2)
	head.align(16)
	head.Write(packedInfo)
	head.align(16)
	head.Write(blocks.Bytes())
	out := head.Bytes()
	binary.BigEndian.PutUint64(out[sizeAt:], uint64(len(out)))
	return out
}

// LZ4 writes a valid LZ4 block for data: a run of eight or more of one byte becomes a match,
// everything else literals.
func LZ4(data []byte) []byte {
	var out []byte
	lit := 0
	emit := func(literals []byte, matchLen int) {
		token := byte(0)
		l := len(literals)
		if l >= 15 {
			token = 0xF0
		} else {
			token = byte(l) << 4
		}
		m := matchLen - 4
		if matchLen > 0 {
			if m >= 15 {
				token |= 0x0F
			} else {
				token |= byte(m)
			}
		}
		out = append(out, token)
		if l >= 15 {
			out = appendLength(out, l-15)
		}
		out = append(out, literals...)
		if matchLen > 0 {
			out = append(out, 1, 0)
			if m >= 15 {
				out = appendLength(out, m-15)
			}
		}
	}
	i := 0
	// LZ4 ends with at least five literals, so runs are not looked for near the end.
	for i < len(data)-12 {
		run := 1
		for i+run < len(data)-5 && data[i+run] == data[i] {
			run++
		}
		if run >= 9 {
			emit(data[lit:i+1], run-1)
			i += run
			lit = i
			continue
		}
		i++
	}
	emit(data[lit:], 0)
	return out
}

func appendLength(out []byte, n int) []byte {
	for n >= 255 {
		out = append(out, 255)
		n -= 255
	}
	return append(out, byte(n))
}

type Object struct {
	PathID int64
	Class  int32
	Data   []byte
}

// Serialized writes a version 22 serialized file, with no type trees.
func Serialized(objects []Object, externals []string) []byte {
	var meta writer
	meta.cstring("6000.0.0f1")
	meta.i32(19)
	meta.u8(0)
	var classes []int32
	typeOf := map[int32]int{}
	for _, o := range objects {
		if _, ok := typeOf[o.Class]; !ok {
			typeOf[o.Class] = len(classes)
			classes = append(classes, o.Class)
		}
	}
	meta.i32(int32(len(classes)))
	for _, c := range classes {
		meta.i32(c)
		meta.u8(0)
		meta.u16(0xFFFF)
		if c == 114 {
			meta.Write(make([]byte, 16))
		}
		meta.Write(make([]byte, 16))
	}
	var data writer
	meta.i32(int32(len(objects)))
	for _, o := range objects {
		data.align(8)
		meta.align(4)
		meta.i64(o.PathID)
		meta.i64(int64(data.Len()))
		meta.u32(uint32(len(o.Data)))
		meta.i32(int32(typeOf[o.Class]))
		data.Write(o.Data)
	}
	meta.i32(0)
	meta.i32(int32(len(externals)))
	for _, e := range externals {
		meta.cstring("")
		meta.Write(make([]byte, 16))
		meta.i32(0)
		meta.cstring(e)
	}
	meta.i32(0)
	meta.cstring("")

	dataOffset := (48 + meta.Len() + 15) &^ 15
	var out writer
	out.be32(0)
	out.be32(0)
	out.be32(22)
	out.be32(0)
	out.u8(0)
	out.Write(make([]byte, 3))
	out.be32(uint32(meta.Len()))
	out.be64(int64(dataOffset + data.Len()))
	out.be64(int64(dataOffset))
	out.be64(0)
	out.Write(meta.Bytes())
	out.align(16)
	out.Write(data.Bytes())
	return out.Bytes()
}

const (
	ClassGameObject    = 1
	ClassTransform     = 4
	ClassMonoBehaviour = 114
	ClassMonoScript    = 115
	ClassTerrainData   = 156
	ClassTerrain       = 218
)

func Script(class, namespace, assembly string) []byte {
	var w writer
	w.str(class)
	w.i32(0)
	w.Write(make([]byte, 16))
	w.str(class)
	w.str(namespace)
	w.str(assembly)
	return w.Bytes()
}

func Behaviour(gameObject, script PPtr, name string, fields []byte) []byte {
	var w writer
	w.pptr(gameObject)
	w.u8(1)
	w.align(4)
	w.pptr(script)
	w.str(name)
	w.Write(fields)
	return w.Bytes()
}

func GameObject(components []PPtr, name string) []byte {
	var w writer
	w.u32(uint32(len(components)))
	for _, c := range components {
		w.pptr(c)
	}
	w.u32(0)
	w.str(name)
	w.u16(0)
	w.u8(1)
	return w.Bytes()
}

// Transform writes a transform with a rotation (x, y, z, w), a position and a scale.
func Transform(gameObject PPtr, rotation [4]float32, position, scale [3]float32, children []PPtr, father PPtr) []byte {
	var w writer
	w.pptr(gameObject)
	for _, f := range rotation {
		w.f32(f)
	}
	for _, f := range append(position[:], scale[:]...) {
		w.f32(f)
	}
	w.u32(uint32(len(children)))
	for _, c := range children {
		w.pptr(c)
	}
	w.pptr(father)
	return w.Bytes()
}

func Terrain(gameObject, data PPtr) []byte {
	var w writer
	w.pptr(gameObject)
	w.u8(1)
	w.align(4)
	w.pptr(data)
	w.Write(make([]byte, 64))
	return w.Bytes()
}

// TerrainData writes a terrain's data with its heightmap of res by res heights, after made-up
// fields that a reader must step over, one of them a count that looks like a heightmap's.
func TerrainData(name string, res int, heights []uint16, scale [3]float32) []byte {
	var w writer
	w.str(name)
	w.u32(uint32(res * res))
	w.u32(7)
	w.Write(make([]byte, 40))
	w.u32(uint32(res * res))
	for _, h := range heights {
		w.u16(h)
	}
	w.align(4)
	w.u32(uint32((res - 1) * (res - 1)))
	w.Write(bytes.Repeat([]byte{0xFF}, (res-1)*(res-1)))
	w.align(4)
	w.u32(3)
	w.Write([]byte{1, 2, 3})
	w.align(4)
	w.u8(1)
	w.align(4)
	w.u32(2)
	w.f32(0.5)
	w.f32(0.25)
	w.u32(4)
	for range 4 {
		w.f32(1)
	}
	w.i32(int32(res))
	w.i32(3)
	for _, f := range scale {
		w.f32(f)
	}
	w.Write(make([]byte, 32))
	return w.Bytes()
}

// Fields builds a MonoBehaviour's own fields.
type Fields struct{ w writer }

func (f *Fields) PPtr(p PPtr) *Fields     { f.w.pptr(p); return f }
func (f *Fields) Int(v int32) *Fields     { f.w.i32(v); return f }
func (f *Fields) Float(v float32) *Fields { f.w.f32(v); return f }
func (f *Fields) Bool(v bool) *Fields {
	b := uint8(0)
	if v {
		b = 1
	}
	f.w.u8(b)
	f.w.align(4)
	return f
}
func (f *Fields) Bytes() []byte { return f.w.Bytes() }

// Type is one class, struct or enum for Metadata. An enum has "value__" as its first field and
// a value for each other field in Values, in order.
type Type struct {
	Name, Namespace string
	Nested          bool
	Fields          []string
	Values          []int32
	// Methods are given tokens in order across all the types, from row 1.
	Methods []string
}

// Metadata writes a version 39 global-metadata.dat holding types and string literals.
func Metadata(types []Type, literals ...string) []byte {
	var strs writer
	strIndex := map[string]uint32{}
	str := func(s string) uint32 {
		if i, ok := strIndex[s]; ok {
			return i
		}
		strIndex[s] = uint32(strs.Len())
		strs.cstring(s)
		return strIndex[s]
	}
	var typeDefs, fields, defaults, blob, methods writer
	fieldCount, methodCount := 0, 0
	for ti, t := range types {
		declaring := int32(-1)
		if t.Nested {
			declaring = 0
		}
		typeDefs.u32(str(t.Name))
		typeDefs.u32(str(t.Namespace))
		typeDefs.i32(int32(ti))
		typeDefs.i32(declaring)
		typeDefs.i32(0)
		typeDefs.u16(0xFFFF)
		typeDefs.u32(1)
		typeDefs.i32(int32(fieldCount))
		typeDefs.i32(int32(methodCount))
		for range 6 {
			typeDefs.i32(-1)
		}
		typeDefs.u16(uint16(len(t.Methods)))
		typeDefs.u16(0)
		typeDefs.u16(uint16(len(t.Fields)))
		for range 5 {
			typeDefs.u16(0)
		}
		typeDefs.u32(0)
		typeDefs.u32(0x02000000 | uint32(ti))
		for _, name := range t.Methods {
			methodCount++
			methods.u32(str(name))
			methods.u32(uint32(ti))
			methods.u32(0)
			methods.u32(0)
			methods.u32(0xFFFF0000)
			methods.u32(0x06000000 | uint32(methodCount))
			methods.u32(0x86)
			methods.u32(0)
		}
		for fi, f := range t.Fields {
			fields.u32(str(f))
			fields.u32(0)
			fields.u32(0x04000000 | uint32(fieldCount))
			if fi > 0 && fi-1 < len(t.Values) {
				defaults.u32(uint32(fieldCount))
				defaults.u32(0)
				defaults.u32(uint32(blob.Len()))
				blob.Write(CompressedInt32(t.Values[fi-1]))
			}
			fieldCount++
		}
	}
	sections := [31][]byte{}
	counts := [31]int{}
	var literalStarts, literalData writer
	for _, l := range literals {
		literalStarts.u32(uint32(literalData.Len()))
		literalData.WriteString(l)
	}
	sections[0], counts[0] = literalStarts.Bytes(), len(literals)
	sections[1], counts[1] = literalData.Bytes(), len(literals)
	sections[5], counts[5] = methods.Bytes(), methodCount
	sections[2], counts[2] = strs.Bytes(), len(strIndex)
	sections[7], counts[7] = defaults.Bytes(), defaults.Len()/12
	sections[8], counts[8] = blob.Bytes(), blob.Len()
	sections[11], counts[11] = fields.Bytes(), fieldCount
	sections[19], counts[19] = typeDefs.Bytes(), len(types)
	var out writer
	out.u32(0xFAB11BAF)
	out.u32(39)
	offset := 8 + 31*12
	var body writer
	for i, s := range sections {
		out.u32(uint32(offset + body.Len()))
		out.u32(uint32(len(s)))
		out.u32(uint32(counts[i]))
		body.Write(s)
		body.align(4)
	}
	out.Write(body.Bytes())
	return out.Bytes()
}

// CompressedInt32 writes IL2CPP's compressed signed integer.
func CompressedInt32(v int32) []byte {
	u := uint32(v) << 1
	if v < 0 {
		u = uint32(-(v+1))<<1 | 1
	}
	switch {
	case u < 0x80:
		return []byte{byte(u)}
	case u < 0x4000:
		return []byte{0x80 | byte(u>>8), byte(u)}
	case u < 0x20000000:
		return []byte{0xC0 | byte(u>>24), byte(u >> 16), byte(u >> 8), byte(u)}
	}
	return append([]byte{0xF0}, binary.BigEndian.AppendUint32(nil, u)...)
}

type Section struct {
	Name    string
	Address uint32
	Data    []byte
	Code    bool
}

// PE writes a 64-bit PE file of sections, loaded at base.
func PE(base uint64, sections []Section) []byte {
	const headers = 0x400
	var w writer
	w.WriteString("MZ")
	w.Write(make([]byte, 0x3a))
	w.u32(0x40)
	w.WriteString("PE\x00\x00")
	binary.Write(&w, binary.LittleEndian, pe.FileHeader{Machine: pe.IMAGE_FILE_MACHINE_AMD64, NumberOfSections: uint16(len(sections)), SizeOfOptionalHeader: 240, Characteristics: 0x22})
	binary.Write(&w, binary.LittleEndian, pe.OptionalHeader64{Magic: 0x20b, ImageBase: base, SectionAlignment: 0x1000, FileAlignment: 0x200, SizeOfHeaders: headers, NumberOfRvaAndSizes: 16})
	at := uint32(headers)
	var body writer
	for _, s := range sections {
		var h pe.SectionHeader32
		copy(h.Name[:], s.Name)
		h.VirtualSize, h.VirtualAddress = uint32(len(s.Data)), s.Address
		h.SizeOfRawData, h.PointerToRawData = uint32(len(s.Data)), at
		h.Characteristics = pe.IMAGE_SCN_CNT_INITIALIZED_DATA | pe.IMAGE_SCN_MEM_READ
		if s.Code {
			h.Characteristics = pe.IMAGE_SCN_CNT_CODE | pe.IMAGE_SCN_MEM_EXECUTE | pe.IMAGE_SCN_MEM_READ
		}
		binary.Write(&w, binary.LittleEndian, h)
		body.Write(s.Data)
		at += uint32(len(s.Data))
	}
	w.Write(make([]byte, headers-w.Len()))
	w.Write(body.Bytes())
	return w.Bytes()
}
