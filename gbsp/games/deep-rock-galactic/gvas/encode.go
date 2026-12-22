package gvas

import (
	"encoding/binary"
	"fmt"
	"math"
	"unicode/utf16"
)

// Encode writes f as a GVAS file, so that Decode gives f back. It is for making up files to test
// with.
func Encode(f File) ([]byte, error) {
	e := &encoder{}
	b := append([]byte("GVAS"), i32(f.SaveGameVersion)...)
	b = append(b, i32(f.PackageVersion)...)
	if f.SaveGameVersion >= 3 {
		b = append(b, i32(f.PackageVersionUE5)...)
	}
	b = binary.LittleEndian.AppendUint16(b, f.Engine.Major)
	b = binary.LittleEndian.AppendUint16(b, f.Engine.Minor)
	b = binary.LittleEndian.AppendUint16(b, f.Engine.Patch)
	b = binary.LittleEndian.AppendUint32(b, f.Engine.Changelist)
	b = appendStr(b, f.Engine.Branch)
	b = append(b, i32(f.CustomVersionFormat)...)
	b = append(b, i32(int32(len(f.CustomVersions)))...)
	for _, v := range f.CustomVersions {
		b = append(append(b, v.Key[:]...), i32(v.Version)...)
	}
	b = appendStr(b, f.Class)
	b, err := e.properties(b, f.Properties)
	return append(b, f.Trailer...), err
}

// EncodeExport writes ps as an export's tagged properties in a cooked package, adding each name
// it uses to names, the package's name map, if it is not there yet.
func EncodeExport(ps Properties, names *[]string) ([]byte, error) {
	return (&encoder{names: names}).properties(nil, ps)
}

type encoder struct{ names *[]string }

func i32(v int32) []byte { return binary.LittleEndian.AppendUint32(nil, uint32(v)) }

func appendStr(b []byte, s string) []byte {
	if s == "" {
		return append(b, i32(0)...)
	}
	ascii := true
	for _, r := range s {
		ascii = ascii && r < 0x80
	}
	if ascii {
		b = append(b, i32(int32(len(s)+1))...)
		return append(append(b, s...), 0)
	}
	u := append(utf16.Encode([]rune(s)), 0)
	b = append(b, i32(-int32(len(u)))...)
	for _, c := range u {
		b = binary.LittleEndian.AppendUint16(b, c)
	}
	return b
}

func (e *encoder) name(b []byte, s string) []byte {
	if e.names == nil {
		return appendStr(b, s)
	}
	i := -1
	for k, n := range *e.names {
		if n == s {
			i = k
			break
		}
	}
	if i < 0 {
		i = len(*e.names)
		*e.names = append(*e.names, s)
	}
	return append(append(b, i32(int32(i))...), i32(0)...)
}

func (e *encoder) properties(b []byte, ps Properties) ([]byte, error) {
	for _, p := range ps {
		var err error
		if b, err = e.property(b, p); err != nil {
			return nil, fmt.Errorf("%s: %w", p.Name, err)
		}
	}
	return e.name(b, "None"), nil
}

func (e *encoder) property(b []byte, p Property) ([]byte, error) {
	b = e.name(b, p.Name)
	b = e.name(b, p.Value.Type())
	var head, body []byte
	var err error
	switch v := p.Value.(type) {
	case Bool:
		head = []byte{0}
		if v {
			head[0] = 1
		}
	case Struct:
		head = append(e.name(nil, v.Struct), v.Guid[:]...)
		body, err = e.structValue(nil, v.Value)
	case Byte:
		head = e.name(nil, v.Enum)
		body, err = e.item(nil, v)
	case Enum:
		head = e.name(nil, v.Enum)
		body = e.name(nil, v.Value)
	case Array:
		head = e.name(nil, v.Inner)
		body, err = e.array(v)
	case Set:
		head = e.name(nil, v.Inner)
		body, err = e.items(nil, v.Removed)
		if err == nil {
			body, err = e.items(body, v.Items)
		}
	case Map:
		head = e.name(e.name(nil, v.Key), v.Value)
		body, err = e.mapValue(v)
	case Text:
		body, err = e.text(v)
	case Raw:
		switch v.PropertyType {
		case "SetProperty", "ArrayProperty":
			head = e.name(nil, v.Inner)
		case "MapProperty":
			head = e.name(e.name(nil, v.Inner), v.ValueType)
		}
		body = v.Bytes
	default:
		body, err = e.item(nil, v)
	}
	if err != nil {
		return nil, err
	}
	b = append(b, i32(int32(len(body)))...)
	b = append(b, i32(p.Index)...)
	b = append(append(b, head...), 0)
	return append(b, body...), nil
}

func (e *encoder) array(a Array) ([]byte, error) {
	b := i32(int32(len(a.Items)))
	if a.Inner != "StructProperty" {
		return e.each(b, a.Items)
	}
	if a.ElementTag == nil {
		return nil, fmt.Errorf("an array of structs needs its ElementTag")
	}
	items, err := e.each(nil, a.Items)
	if err != nil {
		return nil, err
	}
	b = e.name(b, a.ElementTag.Name)
	b = e.name(b, "StructProperty")
	b = append(b, i32(int32(len(items)))...)
	b = append(b, i32(0)...)
	b = e.name(b, a.ElementTag.Struct)
	b = append(append(b, a.ElementTag.Guid[:]...), 0)
	return append(b, items...), nil
}

func (e *encoder) mapValue(m Map) ([]byte, error) {
	b, err := e.items(nil, m.Removed)
	if err != nil {
		return nil, err
	}
	b = append(b, i32(int32(len(m.Entries)))...)
	for _, en := range m.Entries {
		if b, err = e.item(b, en.Key); err != nil {
			return nil, err
		}
		if b, err = e.item(b, en.Value); err != nil {
			return nil, err
		}
	}
	return b, nil
}

func (e *encoder) items(b []byte, items []Value) ([]byte, error) {
	return e.each(append(b, i32(int32(len(items)))...), items)
}

func (e *encoder) each(b []byte, items []Value) ([]byte, error) {
	var err error
	for _, v := range items {
		if b, err = e.item(b, v); err != nil {
			return nil, err
		}
	}
	return b, nil
}

// item writes a value as it is written alone: as an array, set or map item, or as the body of a
// scalar property.
func (e *encoder) item(b []byte, v Value) ([]byte, error) {
	le := binary.LittleEndian
	switch v := v.(type) {
	case Struct:
		return e.structValue(b, v.Value)
	case Bool:
		if v {
			return append(b, 1), nil
		}
		return append(b, 0), nil
	case Byte:
		if v.Enum == "None" || v.Enum == "" {
			return append(b, v.Byte), nil
		}
		return e.name(b, v.Value), nil
	case Enum:
		return e.name(b, v.Value), nil
	case Text:
		t, err := e.text(v)
		return append(b, t...), err
	case Int8:
		return append(b, byte(v)), nil
	case Int16:
		return le.AppendUint16(b, uint16(v)), nil
	case Int:
		return le.AppendUint32(b, uint32(v)), nil
	case Int64:
		return le.AppendUint64(b, uint64(v)), nil
	case UInt8:
		return append(b, byte(v)), nil
	case UInt16:
		return le.AppendUint16(b, uint16(v)), nil
	case UInt32:
		return le.AppendUint32(b, uint32(v)), nil
	case UInt64:
		return le.AppendUint64(b, uint64(v)), nil
	case Float:
		return le.AppendUint32(b, math.Float32bits(float32(v))), nil
	case Double:
		return le.AppendUint64(b, math.Float64bits(float64(v))), nil
	case Str:
		return appendStr(b, string(v)), nil
	case Name:
		return e.name(b, string(v)), nil
	case Object:
		return appendStr(b, string(v)), nil
	case PackageIndex:
		return le.AppendUint32(b, uint32(v)), nil
	case SoftObject:
		return appendStr(e.name(b, v.Asset), v.Sub), nil
	}
	return nil, fmt.Errorf("cannot write %T here", v)
}

func (e *encoder) structValue(b []byte, v StructValue) ([]byte, error) {
	le := binary.LittleEndian
	f := func(fs ...float32) []byte {
		for _, x := range fs {
			b = le.AppendUint32(b, math.Float32bits(x))
		}
		return b
	}
	n := func(is ...int32) []byte {
		for _, x := range is {
			b = le.AppendUint32(b, uint32(x))
		}
		return b
	}
	switch v := v.(type) {
	case Properties:
		return e.properties(b, v)
	case Opaque:
		return append(b, v...), nil
	case Guid:
		return append(b, v[:]...), nil
	case DateTime:
		return le.AppendUint64(b, uint64(v)), nil
	case Timespan:
		return le.AppendUint64(b, uint64(v)), nil
	case Vector:
		return f(v.X, v.Y, v.Z), nil
	case Vector2D:
		return f(v.X, v.Y), nil
	case Rotator:
		return f(v.Pitch, v.Yaw, v.Roll), nil
	case Quat:
		return f(v.X, v.Y, v.Z, v.W), nil
	case LinearColor:
		return f(v.R, v.G, v.B, v.A), nil
	case Color:
		return append(b, v.B, v.G, v.R, v.A), nil
	case IntPoint:
		return n(v.X, v.Y), nil
	case IntVector:
		return n(v.X, v.Y, v.Z), nil
	}
	return nil, fmt.Errorf("cannot write a struct of %T", v)
}

func (e *encoder) text(t Text) ([]byte, error) {
	b := binary.LittleEndian.AppendUint32(nil, t.Flags)
	b = append(b, byte(t.History))
	switch t.History {
	case -1:
		if t.Invariant == nil {
			return append(b, i32(0)...), nil
		}
		return appendStr(append(b, i32(1)...), *t.Invariant), nil
	case 0:
		return appendStr(appendStr(appendStr(b, t.Namespace), t.Key), t.Source), nil
	case 11:
		return appendStr(e.name(b, t.Table), t.Key), nil
	}
	return append(b, t.Raw...), nil
}
