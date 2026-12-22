// Package gvas reads and writes GVAS files, the format of an Unreal Engine 4 SaveGame: a header
// naming the engine and the save's class, then the save object's properties, each tagged with its
// name, type and size. It knows nothing about any game.
//
// Every length and count in a file is checked against the bytes left, and nesting is capped, so
// no input can make Decode allocate without bound, loop or panic.
package gvas

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"math"
	"unicode/utf16"
)

// File is a whole GVAS file.
type File struct {
	SaveGameVersion int32
	PackageVersion  int32
	// PackageVersionUE5 is present only when SaveGameVersion is 3 or more.
	PackageVersionUE5   int32
	Engine              EngineVersion
	CustomVersionFormat int32
	CustomVersions      []CustomVersion
	Class               string
	Properties          Properties
	// Trailer is whatever follows the properties, usually four zero bytes.
	Trailer []byte
}

type EngineVersion struct {
	Major, Minor, Patch uint16
	Changelist          uint32
	Branch              string
}

type CustomVersion struct {
	Key     Guid
	Version int32
}

// Properties are a struct's tagged properties, in the order the file holds them.
type Properties []Property

// Property is one tagged property. Index is its place in a fixed-size array, 0 for most.
type Property struct {
	Name  string
	Index int32
	Value Value
}

// Get returns the first property named name, ignoring Index.
func (ps Properties) Get(name string) (Value, bool) {
	for _, p := range ps {
		if p.Name == name {
			return p.Value, true
		}
	}
	return nil, false
}

// Value is one of the types below. Each knows the property type it is written as.
type Value interface{ Type() string }

type (
	Int8   int8
	Int16  int16
	Int    int32
	Int64  int64
	UInt8  uint8
	UInt16 uint16
	UInt32 uint32
	UInt64 uint64
	Float  float32
	Double float64
	Bool   bool
	Str    string
	Name   string
	// Object is an object reference, as the path of the object.
	Object string
	// PackageIndex is an object reference in a cooked package: an import when negative, an export
	// when positive, counting from 1, and no object when 0.
	PackageIndex int32
	// SoftObject is a soft reference: an asset's path and a path inside it.
	SoftObject struct{ Asset, Sub string }
	// Enum is an EnumProperty: the enum's name and the value's name.
	Enum struct{ Enum, Value string }
	// Byte is a ByteProperty: a plain byte when Enum is "None", otherwise a named value of Enum.
	Byte struct {
		Enum  string
		Byte  uint8
		Value string
	}
	// Struct is a StructProperty. Value is Properties for a struct of tagged properties, Opaque for
	// one Unreal writes with code of its own, or one of the native structs below.
	Struct struct {
		Struct string
		Guid   Guid
		Value  StructValue
	}
	// Array is an ArrayProperty of Inner, such as "IntProperty". An array of structs names the
	// struct and carries the tag the file gives it.
	Array struct {
		Inner string
		// ElementTag is set for an array of StructProperty.
		ElementTag *ElementTag
		Items      []Value
	}
	Set struct {
		Inner   string
		Removed []Value
		Items   []Value
	}
	Map struct {
		Key, Value string
		Removed    []Value
		Entries    []Entry
	}
	// Text is a TextProperty. Three kinds are decoded, by History: -1, a text with no history; 0,
	// a localised string with its source text; 11, an entry of a string table. Any other kind is
	// kept in Raw, and cannot be an item of an array, set or map.
	Text struct {
		Flags     uint32
		History   int8
		Invariant *string
		// Key is a localised string's key, or an entry's key in Table.
		Namespace, Key, Source string
		Table                  string
		Raw                    []byte
	}
	// Raw is a property of a type this package does not decode, kept as its bytes. Map and set
	// values that hold structs of unknown shape are kept this way too (see Options.Structs).
	Raw struct {
		PropertyType string
		// Inner and ValueType are the item, key and value types a raw set or map's tag names.
		Inner, ValueType string
		Bytes            []byte
	}
)

type ElementTag struct {
	Name, Struct string
	Guid         Guid
}

type Entry struct{ Key, Value Value }

// StructValue is a struct's content: Properties, Opaque, or one of the native structs.
type StructValue interface{ structName() string }

type (
	Guid [16]byte
	// Opaque is a struct Unreal writes with code of its own, kept as its bytes.
	Opaque      []byte
	DateTime    int64
	Timespan    int64
	Vector      struct{ X, Y, Z float32 }
	Vector2D    struct{ X, Y float32 }
	Rotator     struct{ Pitch, Yaw, Roll float32 }
	Quat        struct{ X, Y, Z, W float32 }
	LinearColor struct{ R, G, B, A float32 }
	Color       struct{ B, G, R, A uint8 }
	IntPoint    struct{ X, Y int32 }
	IntVector   struct{ X, Y, Z int32 }
)

func (Int8) Type() string         { return "Int8Property" }
func (Int16) Type() string        { return "Int16Property" }
func (Int) Type() string          { return "IntProperty" }
func (Int64) Type() string        { return "Int64Property" }
func (UInt8) Type() string        { return "UInt8Property" }
func (UInt16) Type() string       { return "UInt16Property" }
func (UInt32) Type() string       { return "UInt32Property" }
func (UInt64) Type() string       { return "UInt64Property" }
func (Float) Type() string        { return "FloatProperty" }
func (Double) Type() string       { return "DoubleProperty" }
func (Bool) Type() string         { return "BoolProperty" }
func (Str) Type() string          { return "StrProperty" }
func (Name) Type() string         { return "NameProperty" }
func (Object) Type() string       { return "ObjectProperty" }
func (PackageIndex) Type() string { return "ObjectProperty" }
func (SoftObject) Type() string   { return "SoftObjectProperty" }
func (Enum) Type() string         { return "EnumProperty" }
func (Byte) Type() string         { return "ByteProperty" }
func (Struct) Type() string       { return "StructProperty" }
func (Array) Type() string        { return "ArrayProperty" }
func (Set) Type() string          { return "SetProperty" }
func (Map) Type() string          { return "MapProperty" }
func (Text) Type() string         { return "TextProperty" }
func (r Raw) Type() string        { return r.PropertyType }

func (Properties) structName() string  { return "" }
func (Opaque) structName() string      { return "" }
func (Guid) structName() string        { return "Guid" }
func (DateTime) structName() string    { return "DateTime" }
func (Timespan) structName() string    { return "Timespan" }
func (Vector) structName() string      { return "Vector" }
func (Vector2D) structName() string    { return "Vector2D" }
func (Rotator) structName() string     { return "Rotator" }
func (Quat) structName() string        { return "Quat" }
func (LinearColor) structName() string { return "LinearColor" }
func (Color) structName() string       { return "Color" }
func (IntPoint) structName() string    { return "IntPoint" }
func (IntVector) structName() string   { return "IntVector" }

func (g Guid) String() string {
	return fmt.Sprintf("%08X%08X%08X%08X", binary.LittleEndian.Uint32(g[0:]), binary.LittleEndian.Uint32(g[4:]),
		binary.LittleEndian.Uint32(g[8:]), binary.LittleEndian.Uint32(g[12:]))
}

// Options says what the file itself does not. A struct that is a map's key or value, or a set's
// item, is written with no tag naming it, so its shape cannot be told from the file.
type Options struct {
	// Structs names the struct at a path: a map property's path followed by ".Key" or ".Value", or
	// a set property's followed by ".Item". A path is the property names from the top, joined by
	// "."; an array's items and a map's entries add nothing to it. A struct named here that is not
	// a native struct is read as tagged properties. A map or set of structs not named here is read
	// as tagged properties when that fits it exactly, and is kept as Raw otherwise.
	Structs map[string]string
}

const maxDepth = 64

var errShort = errors.New("unexpected end of file")

// DecodeExport reads the tagged properties at the start of an export in a cooked package, whose
// names index names, its name map. It returns how many bytes they took: what follows is the
// export's own data, which depends on its class.
func DecodeExport(data []byte, names []string, opts Options) (Properties, int, error) {
	if names == nil {
		names = []string{}
	}
	d := &decoder{buf: data, opts: opts, names: names}
	ps, err := d.properties("")
	if err != nil {
		return nil, 0, fmt.Errorf("gvas: at byte %d: %w", d.pos, err)
	}
	return ps, d.pos, nil
}

// Decode reads a whole GVAS file and refuses one with anything left over or out of place.
func Decode(data []byte, opts Options) (File, error) {
	d := &decoder{buf: data, opts: opts}
	f, err := d.file()
	if err != nil {
		return File{}, fmt.Errorf("gvas: at byte %d: %w", d.pos, err)
	}
	return f, nil
}

type decoder struct {
	buf   []byte
	pos   int
	opts  Options
	depth int
	// names is a cooked package's name map, whose indices stand for names there; nil in a save,
	// which writes each name out.
	names []string
}

func (d *decoder) file() (File, error) {
	var f File
	if magic, err := d.bytes(4); err != nil || string(magic) != "GVAS" {
		return f, errors.New("not a GVAS file")
	}
	var err error
	read := func(v *int32) {
		if err == nil {
			*v, err = d.i32()
		}
	}
	read(&f.SaveGameVersion)
	read(&f.PackageVersion)
	if err == nil && f.SaveGameVersion >= 3 {
		read(&f.PackageVersionUE5)
	}
	if err != nil {
		return f, err
	}
	if f.SaveGameVersion < 2 || f.SaveGameVersion > 3 {
		return f, fmt.Errorf("save game version %d is not supported", f.SaveGameVersion)
	}
	if f.Engine, err = d.engine(); err != nil {
		return f, err
	}
	if f.CustomVersionFormat, err = d.i32(); err != nil {
		return f, err
	}
	if f.CustomVersionFormat != 3 {
		return f, fmt.Errorf("custom version format %d is not supported", f.CustomVersionFormat)
	}
	n, err := d.count(20)
	if err != nil {
		return f, err
	}
	f.CustomVersions = make([]CustomVersion, n)
	for i := range f.CustomVersions {
		g, _ := d.guid()
		v, _ := d.i32()
		f.CustomVersions[i] = CustomVersion{g, v}
	}
	if f.Class, err = d.str(); err != nil {
		return f, err
	}
	if f.Properties, err = d.properties(""); err != nil {
		return f, err
	}
	f.Trailer = bytes.Clone(d.buf[d.pos:])
	d.pos = len(d.buf)
	return f, nil
}

func (d *decoder) engine() (EngineVersion, error) {
	b, err := d.bytes(10)
	if err != nil {
		return EngineVersion{}, err
	}
	e := EngineVersion{
		Major: binary.LittleEndian.Uint16(b), Minor: binary.LittleEndian.Uint16(b[2:]),
		Patch: binary.LittleEndian.Uint16(b[4:]), Changelist: binary.LittleEndian.Uint32(b[6:]),
	}
	e.Branch, err = d.str()
	return e, err
}

func join(path, name string) string {
	if path == "" {
		return name
	}
	return path + "." + name
}

func (d *decoder) properties(path string) (Properties, error) {
	d.depth++
	defer func() { d.depth-- }()
	if d.depth > maxDepth {
		return nil, errors.New("structs nested too deep")
	}
	var ps Properties
	for {
		name, err := d.name()
		if err != nil {
			return nil, err
		}
		if name == "None" {
			return ps, nil
		}
		p, err := d.property(join(path, name), name)
		if err != nil {
			return nil, err
		}
		ps = append(ps, p)
	}
}

// tag is what a property's tag says beyond its name.
type tag struct {
	typ, inner, value, enum, structName string
	structGuid                          Guid
	size                                int
	boolValue                           bool
}

func (d *decoder) property(path, name string) (Property, error) {
	t, index, err := d.tag()
	if err != nil {
		return Property{}, fmt.Errorf("%s: %w", path, err)
	}
	end := d.pos + t.size
	// A value is read within the bytes its tag gives it, so that no count or struct in it can reach
	// past them.
	whole := d.buf
	d.buf = d.buf[:end]
	v, err := d.value(path, t)
	d.buf = whole
	if err == nil && d.pos != end {
		err = fmt.Errorf("value took %d bytes, its tag says %d", d.pos-(end-t.size), t.size)
	}
	if err != nil {
		return Property{}, fmt.Errorf("%s: %w", path, err)
	}
	return Property{Name: name, Index: index, Value: v}, nil
}

func (d *decoder) tag() (tag, int32, error) {
	var t tag
	var err error
	if t.typ, err = d.name(); err != nil {
		return t, 0, err
	}
	size, err := d.i32()
	if err != nil {
		return t, 0, err
	}
	index, err := d.i32()
	if err != nil {
		return t, 0, err
	}
	switch t.typ {
	case "StructProperty":
		if t.structName, err = d.name(); err == nil {
			t.structGuid, err = d.guid()
		}
	case "BoolProperty":
		var b byte
		if b, err = d.byte(); err == nil {
			t.boolValue, err = boolOf(b)
		}
	case "ByteProperty", "EnumProperty":
		t.enum, err = d.name()
	case "ArrayProperty", "SetProperty":
		t.inner, err = d.name()
	case "MapProperty":
		if t.inner, err = d.name(); err == nil {
			t.value, err = d.name()
		}
	}
	if err != nil {
		return t, 0, err
	}
	hasGuid, err := d.byte()
	if err != nil {
		return t, 0, err
	}
	switch hasGuid {
	case 0:
	case 1:
		if _, err := d.guid(); err != nil {
			return t, 0, err
		}
	default:
		return t, 0, fmt.Errorf("property guid flag %d", hasGuid)
	}
	if size < 0 || int(size) > len(d.buf)-d.pos {
		return t, 0, fmt.Errorf("size %d is more than the %d bytes left", size, len(d.buf)-d.pos)
	}
	t.size = int(size)
	return t, index, nil
}

func boolOf(b byte) (bool, error) {
	if b > 1 {
		return false, fmt.Errorf("bool %d", b)
	}
	return b == 1, nil
}

// value reads a property's value, which the tag says is t.size bytes long.
func (d *decoder) value(path string, t tag) (Value, error) {
	switch t.typ {
	case "BoolProperty":
		return Bool(t.boolValue), nil
	case "StructProperty":
		start := d.pos
		sv, err := d.structValue(path, t.structName, t.size)
		if _, native := nativeSizes[t.structName]; err != nil && !native {
			// A struct Unreal writes with code of its own, such as a curve's key, is kept as its bytes.
			d.pos = start
			var b []byte
			b, err = d.bytes(t.size)
			sv = Opaque(bytes.Clone(b))
		}
		return Struct{Struct: t.structName, Guid: t.structGuid, Value: sv}, err
	case "ByteProperty":
		if t.enum == "None" {
			b, err := d.byte()
			return Byte{Enum: t.enum, Byte: b}, err
		}
		s, err := d.name()
		return Byte{Enum: t.enum, Value: s}, err
	case "EnumProperty":
		s, err := d.name()
		return Enum{Enum: t.enum, Value: s}, err
	case "ArrayProperty":
		return d.array(path, t)
	case "SetProperty":
		return d.set(path, t)
	case "MapProperty":
		return d.mapValue(path, t)
	case "TextProperty":
		return d.text(t.size)
	}
	if v, ok, err := d.scalar(t.typ); ok {
		return v, err
	}
	b, err := d.bytes(t.size)
	return Raw{PropertyType: t.typ, Bytes: bytes.Clone(b)}, err
}

// scalar reads a value that has the same form wherever it appears.
func (d *decoder) scalar(typ string) (Value, bool, error) {
	var v Value
	var err error
	switch typ {
	case "Int8Property":
		var b byte
		b, err = d.byte()
		v = Int8(b)
	case "Int16Property":
		var u uint64
		u, err = d.uint(2)
		v = Int16(u)
	case "IntProperty":
		var u uint64
		u, err = d.uint(4)
		v = Int(u)
	case "Int64Property":
		var u uint64
		u, err = d.uint(8)
		v = Int64(u)
	case "UInt8Property":
		var b byte
		b, err = d.byte()
		v = UInt8(b)
	case "UInt16Property":
		var u uint64
		u, err = d.uint(2)
		v = UInt16(u)
	case "UInt32Property":
		var u uint64
		u, err = d.uint(4)
		v = UInt32(u)
	case "UInt64Property":
		var u uint64
		u, err = d.uint(8)
		v = UInt64(u)
	case "FloatProperty":
		var u uint64
		u, err = d.uint(4)
		v = Float(math.Float32frombits(uint32(u)))
	case "DoubleProperty":
		var u uint64
		u, err = d.uint(8)
		v = Double(math.Float64frombits(u))
	case "StrProperty":
		var s string
		s, err = d.str()
		v = Str(s)
	case "NameProperty":
		var s string
		s, err = d.name()
		v = Name(s)
	case "ObjectProperty":
		if d.names != nil {
			var u uint64
			u, err = d.uint(4)
			v = PackageIndex(int32(u))
			break
		}
		var s string
		s, err = d.str()
		v = Object(s)
	case "SoftObjectProperty":
		var so SoftObject
		if so.Asset, err = d.name(); err == nil {
			so.Sub, err = d.str()
		}
		v = so
	default:
		return nil, false, nil
	}
	return v, true, err
}

// nativeSizes are the structs Unreal writes as their fields' bytes rather than as tagged
// properties.
var nativeSizes = map[string]int{
	"Guid": 16, "DateTime": 8, "Timespan": 8, "Vector": 12, "Vector2D": 8, "Rotator": 12, "Quat": 16,
	"LinearColor": 16, "Color": 4, "IntPoint": 8, "IntVector": 12,
}

// structValue reads a struct whose content is size bytes long, or of any length when size is -1.
func (d *decoder) structValue(path, name string, size int) (StructValue, error) {
	n, native := nativeSizes[name]
	if !native {
		return d.properties(path)
	}
	if size >= 0 && size != n {
		return nil, fmt.Errorf("a %s is %d bytes, not %d", name, n, size)
	}
	b, err := d.bytes(n)
	if err != nil {
		return nil, err
	}
	le := binary.LittleEndian
	f := func(i int) float32 { return math.Float32frombits(le.Uint32(b[4*i:])) }
	i := func(k int) int32 { return int32(le.Uint32(b[4*k:])) }
	switch name {
	case "Guid":
		return Guid(b), nil
	case "DateTime":
		return DateTime(le.Uint64(b)), nil
	case "Timespan":
		return Timespan(le.Uint64(b)), nil
	case "Vector":
		return Vector{f(0), f(1), f(2)}, nil
	case "Vector2D":
		return Vector2D{f(0), f(1)}, nil
	case "Rotator":
		return Rotator{f(0), f(1), f(2)}, nil
	case "Quat":
		return Quat{f(0), f(1), f(2), f(3)}, nil
	case "LinearColor":
		return LinearColor{f(0), f(1), f(2), f(3)}, nil
	case "Color":
		return Color{b[0], b[1], b[2], b[3]}, nil
	case "IntPoint":
		return IntPoint{i(0), i(1)}, nil
	default:
		return IntVector{i(0), i(1), i(2)}, nil
	}
}

// item reads one item of an array, set or map, whose type is typ. structName is the struct an
// item of StructProperty is, "" when the file does not say.
func (d *decoder) item(path, typ, structName string) (Value, error) {
	switch typ {
	case "StructProperty":
		sv, err := d.structValue(path, structName, -1)
		return Struct{Struct: structName, Value: sv}, err
	case "BoolProperty":
		b, err := d.byte()
		if err != nil {
			return nil, err
		}
		v, err := boolOf(b)
		return Bool(v), err
	case "ByteProperty":
		b, err := d.byte()
		return Byte{Enum: "None", Byte: b}, err
	case "EnumProperty":
		s, err := d.name()
		return Enum{Value: s}, err
	case "TextProperty":
		return d.text(-1)
	}
	if v, ok, err := d.scalar(typ); ok {
		return v, err
	}
	return nil, fmt.Errorf("items of %s are not supported", typ)
}

func (d *decoder) array(path string, t tag) (Value, error) {
	if _, ok := itemSizes[t.inner]; !ok {
		b, err := d.bytes(t.size)
		return Raw{PropertyType: t.typ, Inner: t.inner, Bytes: bytes.Clone(b)}, err
	}
	begin := d.pos
	n, err := d.count(itemSizes[t.inner])
	if err != nil {
		return nil, err
	}
	a := Array{Inner: t.inner}
	structName := ""
	elementsSize := 0
	if t.inner == "StructProperty" {
		name, err := d.name()
		if err != nil {
			return nil, err
		}
		et, _, err := d.tag()
		if err != nil {
			return nil, err
		}
		if et.typ != "StructProperty" {
			return nil, fmt.Errorf("array of structs whose items are tagged %s", et.typ)
		}
		a.ElementTag = &ElementTag{Name: name, Struct: et.structName, Guid: et.structGuid}
		elementsSize = et.size
		structName = et.structName
	}
	a.Items = make([]Value, 0, n)
	start := d.pos
	for range n {
		var v Value
		if v, err = d.item(path, t.inner, structName); err != nil {
			break
		}
		a.Items = append(a.Items, v)
	}
	if err == nil && a.ElementTag != nil && d.pos-start != elementsSize {
		err = fmt.Errorf("items took %d bytes, their tag says %d", d.pos-start, elementsSize)
	}
	if _, native := nativeSizes[structName]; err != nil && a.ElementTag != nil && !native {
		// Structs Unreal writes with code of its own, such as a curve's keys, are kept as bytes.
		d.pos = begin
		b, err := d.bytes(t.size)
		return Raw{PropertyType: t.typ, Inner: t.inner, Bytes: bytes.Clone(b)}, err
	}
	return a, err
}

// unknownStructs reads a map or set whose structs the file does not name: as tagged properties if
// that fits its size exactly, and as Raw otherwise.
func (d *decoder) unknownStructs(t tag, read func() (Value, error)) (Value, error) {
	start, end := d.pos, d.pos+t.size
	v, err := read()
	if err == nil && d.pos == end {
		return v, nil
	}
	d.pos = start
	b, err := d.bytes(t.size)
	return Raw{PropertyType: t.typ, Inner: t.inner, ValueType: t.value, Bytes: bytes.Clone(b)}, err
}

func (d *decoder) structOf(path, typ string) (string, bool) {
	if typ != "StructProperty" {
		return "", true
	}
	name, ok := d.opts.Structs[path]
	return name, ok
}

func (d *decoder) set(path string, t tag) (Value, error) {
	name, known := d.structOf(path+".Item", t.inner)
	read := func() (Value, error) {
		s := Set{Inner: t.inner}
		var err error
		if s.Removed, err = d.items(path, t.inner, name); err == nil {
			s.Items, err = d.items(path, t.inner, name)
		}
		return s, err
	}
	if known {
		return read()
	}
	return d.unknownStructs(t, read)
}

func (d *decoder) items(path, typ, structName string) ([]Value, error) {
	n, err := d.count(max(itemSizes[typ], 1))
	if err != nil {
		return nil, err
	}
	items := make([]Value, 0, n)
	for range n {
		v, err := d.item(path, typ, structName)
		if err != nil {
			return nil, err
		}
		items = append(items, v)
	}
	return items, nil
}

func (d *decoder) mapValue(path string, t tag) (Value, error) {
	keyStruct, keyKnown := d.structOf(path+".Key", t.inner)
	valueStruct, valueKnown := d.structOf(path+".Value", t.value)
	read := func() (Value, error) {
		m := Map{Key: t.inner, Value: t.value}
		var err error
		if m.Removed, err = d.items(path, t.inner, keyStruct); err != nil {
			return nil, err
		}
		n, err := d.count(2)
		if err != nil {
			return nil, err
		}
		m.Entries = make([]Entry, 0, n)
		for range n {
			k, err := d.item(path, t.inner, keyStruct)
			if err != nil {
				return nil, err
			}
			v, err := d.item(path, t.value, valueStruct)
			if err != nil {
				return nil, err
			}
			m.Entries = append(m.Entries, Entry{k, v})
		}
		return m, nil
	}
	if keyKnown && valueKnown {
		return read()
	}
	return d.unknownStructs(t, read)
}

func (d *decoder) text(size int) (Value, error) {
	start := d.pos
	flags, err := d.uint(4)
	if err != nil {
		return nil, err
	}
	h, err := d.byte()
	if err != nil {
		return nil, err
	}
	t := Text{Flags: uint32(flags), History: int8(h)}
	switch t.History {
	case -1:
		has, err := d.uint(4)
		if err != nil {
			return nil, err
		}
		if has > 1 {
			return nil, fmt.Errorf("text invariant flag %d", has)
		}
		if has == 1 {
			s, err := d.str()
			if err != nil {
				return nil, err
			}
			t.Invariant = &s
		}
	case 0:
		for _, s := range []*string{&t.Namespace, &t.Key, &t.Source} {
			if *s, err = d.str(); err != nil {
				return nil, err
			}
		}
	case 11:
		if t.Table, err = d.name(); err != nil {
			return nil, err
		}
		if t.Key, err = d.str(); err != nil {
			return nil, err
		}
	default:
		if size < 0 {
			return nil, fmt.Errorf("text of kind %d as an item is not supported", t.History)
		}
		rest := size - (d.pos - start)
		b, err := d.bytes(rest)
		if err != nil {
			return nil, err
		}
		t.Raw = bytes.Clone(b)
	}
	return t, nil
}

func (d *decoder) bytes(n int) ([]byte, error) {
	if n < 0 || n > len(d.buf)-d.pos {
		return nil, errShort
	}
	b := d.buf[d.pos : d.pos+n]
	d.pos += n
	return b, nil
}

func (d *decoder) byte() (byte, error) {
	b, err := d.bytes(1)
	if err != nil {
		return 0, err
	}
	return b[0], nil
}

func (d *decoder) uint(n int) (uint64, error) {
	b, err := d.bytes(n)
	if err != nil {
		return 0, err
	}
	var v uint64
	for i := n - 1; i >= 0; i-- {
		v = v<<8 | uint64(b[i])
	}
	return v, nil
}

func (d *decoder) i32() (int32, error) {
	v, err := d.uint(4)
	return int32(v), err
}

func (d *decoder) guid() (Guid, error) {
	b, err := d.bytes(16)
	if err != nil {
		return Guid{}, err
	}
	return Guid(b), nil
}

// count reads a count of things at least min bytes each, and refuses one the bytes left cannot
// hold.
func (d *decoder) count(min int) (int, error) {
	n, err := d.i32()
	if err != nil {
		return 0, err
	}
	if n < 0 || int(n) > (len(d.buf)-d.pos)/min {
		return 0, fmt.Errorf("count %d is more than the bytes left can hold", n)
	}
	return int(n), nil
}

// str reads an FString: a length counting the terminating NUL, positive for Latin-1 and negative
// for UTF-16.
func (d *decoder) str() (string, error) {
	n, err := d.i32()
	if err != nil {
		return "", err
	}
	switch {
	case n == 0:
		return "", nil
	case n > 0:
		b, err := d.bytes(int(n))
		if err != nil {
			return "", err
		}
		if b[n-1] != 0 {
			return "", errors.New("string not terminated")
		}
		r := make([]rune, n-1)
		for i, c := range b[:n-1] {
			r[i] = rune(c)
		}
		return string(r), nil
	case n == math.MinInt32 || int(-n) > (len(d.buf)-d.pos)/2:
		return "", errShort
	default:
		b, _ := d.bytes(int(-n) * 2)
		u := make([]uint16, -n)
		for i := range u {
			u[i] = binary.LittleEndian.Uint16(b[2*i:])
		}
		if u[len(u)-1] != 0 {
			return "", errors.New("string not terminated")
		}
		return string(utf16.Decode(u[:len(u)-1])), nil
	}
}

// name reads an FName: written out in a save, and in a cooked package an index into its name map
// and a number, which when not 0 is one more than a suffix the name carries.
func (d *decoder) name() (string, error) {
	if d.names == nil {
		return d.str()
	}
	i, err := d.i32()
	if err != nil {
		return "", err
	}
	n, err := d.i32()
	if err != nil {
		return "", err
	}
	if i < 0 || int(i) >= len(d.names) || n < 0 {
		return "", fmt.Errorf("name %d (%d) is not in the name map of %d", i, n, len(d.names))
	}
	if n == 0 {
		return d.names[i], nil
	}
	return fmt.Sprintf("%s_%d", d.names[i], n-1), nil
}

// itemSizes are the types an array, set or map item may have, with the fewest bytes one takes.
var itemSizes = map[string]int{
	"StructProperty": 4, "BoolProperty": 1, "ByteProperty": 1, "EnumProperty": 4, "Int8Property": 1,
	"Int16Property": 2, "IntProperty": 4, "Int64Property": 8, "UInt8Property": 1, "UInt16Property": 2,
	"UInt32Property": 4, "UInt64Property": 8, "FloatProperty": 4, "DoubleProperty": 8, "StrProperty": 4,
	"NameProperty": 4, "ObjectProperty": 4, "SoftObjectProperty": 8, "TextProperty": 5,
}
