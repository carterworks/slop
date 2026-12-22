package unity

import "math"

// PPtr is a reference to an object: File is 0 for the same file, else 1 + an index into its
// Externals.
type PPtr struct {
	File   int32
	PathID int64
}

func (c *cursor) pptr() PPtr { return PPtr{File: c.i32(), PathID: c.i64()} }

func (c *cursor) str(limit int) string {
	n := c.count(1)
	if n > limit {
		c.err = errShort
	}
	s := string(c.take(n))
	c.align(4)
	return s
}

// Script is a MonoScript: the class a MonoBehaviour's fields belong to.
type Script struct {
	Name, Class, Namespace, Assembly string
}

func ParseScript(b []byte) (Script, error) {
	c := cursor{b: b, le: true}
	s := Script{Name: c.str(maxPath)}
	c.i32()
	c.take(16)
	s.Class = c.str(maxPath)
	s.Namespace = c.str(maxPath)
	s.Assembly = c.str(maxPath)
	if c.err != nil || c.pos != len(b) {
		return Script{}, formatError("not a MonoScript")
	}
	return s, nil
}

// Behaviour is the engine's part of a MonoBehaviour; Fields holds the script's own fields.
type Behaviour struct {
	GameObject PPtr
	Enabled    bool
	Script     PPtr
	Name       string
	Fields     []byte
}

func ParseBehaviour(b []byte) (Behaviour, error) {
	c := cursor{b: b, le: true}
	m := Behaviour{GameObject: c.pptr(), Enabled: c.u8() != 0}
	c.align(4)
	m.Script = c.pptr()
	m.Name = c.str(maxPath)
	if c.err != nil {
		return Behaviour{}, formatError("not a MonoBehaviour")
	}
	m.Fields = b[c.pos:]
	return m, nil
}

type GameObject struct {
	Components []PPtr
	Name       string
	Active     bool
}

func ParseGameObject(b []byte) (GameObject, error) {
	c := cursor{b: b, le: true}
	var g GameObject
	n := c.count(12)
	for i := 0; i < n; i++ {
		g.Components = append(g.Components, c.pptr())
	}
	c.u32()
	g.Name = c.str(maxPath)
	c.u16()
	g.Active = c.u8() != 0
	if c.err != nil || c.pos != len(b) {
		return GameObject{}, formatError("not a GameObject")
	}
	return g, nil
}

type Vector3 struct{ X, Y, Z float32 }
type Quaternion struct{ X, Y, Z, W float32 }

type Transform struct {
	GameObject PPtr
	Rotation   Quaternion
	Position   Vector3
	Scale      Vector3
	Children   []PPtr
	Father     PPtr
}

func (c *cursor) f32() float32     { return math.Float32frombits(c.u32()) }
func (c *cursor) vector3() Vector3 { return Vector3{c.f32(), c.f32(), c.f32()} }

// ParseTransform reads a Transform, or the Transform at the start of a RectTransform.
func ParseTransform(b []byte, rect bool) (Transform, error) {
	c := cursor{b: b, le: true}
	t := Transform{GameObject: c.pptr(), Rotation: Quaternion{c.f32(), c.f32(), c.f32(), c.f32()}, Position: c.vector3(), Scale: c.vector3()}
	n := c.count(12)
	for i := 0; i < n; i++ {
		t.Children = append(t.Children, c.pptr())
	}
	t.Father = c.pptr()
	if c.err != nil || (!rect && c.pos != len(b)) {
		return Transform{}, formatError("not a Transform")
	}
	return t, nil
}

// behaviourHead is how much of a MonoBehaviour holds its script: its game object, whether it is
// enabled and the script.
const behaviourHead = 28

func scriptOf(head []byte) PPtr {
	c := cursor{b: head, le: true, pos: 16}
	p := c.pptr()
	if c.err != nil {
		return PPtr{}
	}
	return p
}
