package savetest

import "encoding/binary"

// Build is V's development as a save holds it. A Type left empty is written the way the game
// writes its type's first member: left out, as the game leaves out every field at its default.
type Build struct {
	Skills     []Skill
	Attributes []Attribute
	Points     []Points
	Trees      []Tree
	// Handles are the objects playerData points at, by index: 2 is someone else's build and 3 is
	// V's. Left nil, it points at each once.
	Handles []uint32
}

type Skill struct {
	Type                   string
	Level, Exp, ExpToLevel int
}

type Attribute struct {
	Name  string
	Value int
}

type Points struct {
	Type           string
	Spent, Unspent int
}

type Tree struct {
	Type  string
	Perks []Perk
}

type Perk struct {
	Type  string
	Level int
}

// Node returns a ScriptableSystemsContainer node in the game's package layout, holding an
// unrelated system and a PlayerDevelopmentSystem whose first entry belongs to someone other than
// V, with a different build.
func (b Build) Node() []byte {
	p := &pkg{index: map[string]uint16{}}
	other := Build{Skills: []Skill{{Type: "Level", Level: 99}}, Attributes: b.Attributes}
	handles := [][]byte{i32(3), i32(2)}
	if b.Handles != nil {
		handles = nil
		for _, h := range b.Handles {
			handles = append(handles, i32(h))
		}
	}
	objects := []object{
		{"UnrelatedSystem", p.object(field{"seen", "Int32", i32(1)})},
		{"PlayerDevelopmentSystem", p.object(field{"playerData", "array:handle:PlayerDevelopmentData", array(handles...)})},
		{"PlayerDevelopmentData", other.data(p, 0x8000)},
		{"PlayerDevelopmentData", b.data(p, 1)},
	}
	return p.node([]uint64{0x1111, 0x2222}, objects)
}

func (b Build) data(p *pkg, owner uint64) []byte {
	var skills, attributes, points, trees [][]byte
	for _, s := range b.Skills {
		skills = append(skills, p.object(p.enum("type", "gamedataProficiencyType", s.Type),
			p.int("currentLevel", s.Level), p.int("currentExp", s.Exp), p.int("expToLevel", s.ExpToLevel)))
	}
	for _, a := range b.Attributes {
		attributes = append(attributes, p.object(p.enum("attributeName", "gamedataStatType", a.Name),
			p.int("value", a.Value), field{"id", "TweakDBID", binary.LittleEndian.AppendUint64(nil, 0xabcdef)}))
	}
	for _, d := range b.Points {
		points = append(points, p.object(p.enum("type", "gamedataDevelopmentPointType", d.Type),
			p.int("spent", d.Spent), p.int("unspent", d.Unspent)))
	}
	for _, t := range b.Trees {
		var perks [][]byte
		for _, k := range t.Perks {
			perks = append(perks, p.object(p.enum("type", "gamedataNewPerkType", k.Type), p.int("currLevel", k.Level)))
		}
		trees = append(trees, p.object(p.enum("type", "gamedataAttributeDataType", t.Type), list("unlockedPerks", "array:SNewPerk", perks)))
	}
	return p.object(
		field{"ownerID", "entEntityID", p.object(field{"hash", "Uint64", binary.LittleEndian.AppendUint64(nil, owner)})},
		field{"queuedCombatExp", "array:SMadeUpExperience", array(p.object(field{"amount", "Float", i32(0x40490fdb)}))},
		list("proficiencies", "array:SProficiency", skills),
		list("attributes", "array:SAttribute", attributes),
		list("devPoints", "array:SDevelopmentPoints", points),
		list("attributesData", "array:SAttributeData", trees),
		p.enum("lifePath", "gamedataLifePath", "MadeUpPath"),
	)
}

type pkg struct {
	strings []string
	index   map[string]uint16
}

func (p *pkg) id(s string) uint16 {
	i, ok := p.index[s]
	if !ok {
		i = uint16(len(p.strings))
		p.index[s] = i
		p.strings = append(p.strings, s)
	}
	return i
}

// field is left out of its object when its data is nil, as the game leaves out a default.
type field struct {
	name, typ string
	data      []byte
}

func (p *pkg) int(name string, v int) field {
	if v == 0 {
		return field{}
	}
	return field{name, "Int32", i32(uint32(v))}
}

func (p *pkg) enum(name, typ, value string) field {
	if value == "" {
		return field{}
	}
	return field{name, typ, binary.LittleEndian.AppendUint16(nil, p.id(value))}
}

func i32(v uint32) []byte { return Put32(nil, v) }

func list(name, typ string, elements [][]byte) field {
	if len(elements) == 0 {
		return field{}
	}
	return field{name, typ, array(elements...)}
}

func array(elements ...[]byte) []byte {
	out := Put32(nil, uint32(len(elements)))
	for _, e := range elements {
		out = append(out, e...)
	}
	return out
}

// object lays out fields as the game does: a count, then each field's name, type and offset from
// the object's start, then the values.
func (p *pkg) object(fields ...field) []byte {
	var kept []field
	for _, f := range fields {
		if f.data != nil {
			kept = append(kept, f)
		}
	}
	out := binary.LittleEndian.AppendUint16(nil, uint16(len(kept)))
	offset := 2 + 8*len(kept)
	for _, f := range kept {
		out = binary.LittleEndian.AppendUint16(out, p.id(f.name))
		out = binary.LittleEndian.AppendUint16(out, p.id(f.typ))
		out = Put32(out, uint32(offset))
		offset += len(f.data)
	}
	for _, f := range kept {
		out = append(out, f.data...)
	}
	return out
}

type object struct {
	class string
	data  []byte
}

func (p *pkg) node(systems []uint64, objects []object) []byte {
	for _, o := range objects {
		p.id(o.class)
	}
	var descs, text []byte
	textAt := 4 * len(p.strings)
	for _, s := range p.strings {
		descs = Put32(descs, uint32(textAt+len(text))|uint32(len(s)+1)<<24)
		text = append(append(text, s...), 0)
	}
	objectsAt := len(descs) + len(text)
	dataAt := objectsAt + 8*len(objects)
	var table, data []byte
	for _, o := range objects {
		table = Put32(Put32(table, uint32(p.id(o.class))), uint32(dataAt+len(data)))
		data = append(data, o.data...)
	}

	header := binary.LittleEndian.AppendUint16(nil, 4)
	header = binary.LittleEndian.AppendUint16(header, 6)
	for _, v := range []int{len(systems), 0, len(descs), objectsAt, dataAt, len(systems)} {
		header = Put32(header, uint32(v))
	}
	for _, s := range systems {
		header = binary.LittleEndian.AppendUint64(header, s)
	}
	blob := append(append(append(append(header, descs...), text...), table...), data...)
	return append(Put32(Put32(nil, 0x13f), uint32(len(blob))), blob...)
}
