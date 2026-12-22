package citymap

import (
	"encoding/binary"
	"fmt"
	"math"

	"gbsp/games/cyberpunk-2077/cr2w"
)

// placement is a component's transform relative to its parent: scale, then
// rotation by a unit quaternion (i, j, k, r), then translation.
type placement struct {
	scale, move vec3
	rot         [4]float64
}

func (p placement) apply(v vec3) vec3 {
	for i := range v {
		v[i] *= p.scale[i]
	}
	// v + 2u×(u×v + rv), the rotation of v by the unit quaternion (u, r).
	u, r := vec3{p.rot[0], p.rot[1], p.rot[2]}, p.rot[3]
	c := cross(u, v)
	for i := range c {
		c[i] += r * v[i]
	}
	c = cross(u, c)
	for i := range v {
		v[i] += 2*c[i] + p.move[i]
	}
	return v
}

func cross(a, b vec3) vec3 {
	return vec3{a[1]*b[2] - a[2]*b[1], a[2]*b[0] - a[0]*b[2], a[0]*b[1] - a[1]*b[0]}
}

// component is a mesh component of an entity, placed in the world by its
// own placement and then each parent's, innermost first.
type component struct {
	mesh, appearance string
	place            []placement
}

func (c component) apply(v vec3) vec3 {
	for _, p := range c.place {
		v = p.apply(v)
	}
	return v
}

type node struct {
	mesh, appearance, parent string
	place                    placement
}

// components reads the mesh components of an entity template from its
// compiled data, keyed by component name.
func components(compiled []byte) (map[string]component, error) {
	p, err := cr2w.ParsePackage(compiled)
	if err != nil {
		return nil, err
	}
	nodes := map[string]node{}
	for _, c := range p.Chunks {
		switch c.Class {
		case "entMeshComponent", "entTransformComponent":
		default:
			continue
		}
		fields, err := p.Fields(c.Data)
		if err != nil {
			return nil, err
		}
		name, err := p.Name(cr2w.Get(fields, "name"))
		if err != nil {
			return nil, err
		}
		n, err := readNode(p, fields)
		if err != nil {
			return nil, fmt.Errorf("component %s: %w", name, err)
		}
		nodes[name] = n
	}
	out := map[string]component{}
	for name, n := range nodes {
		if n.mesh == "" {
			continue
		}
		place, err := chain(nodes, n)
		if err != nil {
			return nil, fmt.Errorf("component %s: %w", name, err)
		}
		out[name] = component{mesh: n.mesh, appearance: n.appearance, place: place}
	}
	return out, nil
}

// maxChain is how many placements a component may stack, several times the
// real map entity's deepest, since every component copies its whole chain.
const maxChain = 16

// chain lists the placements from a node out through its parents.
func chain(nodes map[string]node, n node) ([]placement, error) {
	var place []placement
	for {
		place = append(place, n.place)
		if n.parent == "" {
			return place, nil
		}
		next, ok := nodes[n.parent]
		if !ok || len(place) == maxChain {
			return nil, fmt.Errorf("parent %s missing or the chain over %d deep", n.parent, maxChain)
		}
		n = next
	}
}

func readNode(p *cr2w.Package, fields []cr2w.Prop) (node, error) {
	var n node
	var err error
	if v := cr2w.Get(fields, "mesh"); v != nil {
		if n.mesh, err = p.Ref(v); err != nil {
			return node{}, err
		}
	}
	if v := cr2w.Get(fields, "meshAppearance"); v != nil {
		if n.appearance, err = p.Name(v); err != nil {
			return node{}, err
		}
	}
	if n.parent, err = parent(p, cr2w.Get(fields, "parentTransform")); err != nil {
		return node{}, err
	}
	if n.place, err = readPlacement(p, cr2w.Get(fields, "localTransform"), cr2w.Get(fields, "visualScale")); err != nil {
		return node{}, err
	}
	return n, nil
}

// parent follows a parentTransform handle to the hard binding it points at
// and returns the name of the component it binds to.
func parent(p *cr2w.Package, v []byte) (string, error) {
	if v == nil {
		return "", nil
	}
	if len(v) < 4 {
		return "", fmt.Errorf("%w: short handle", errFormat)
	}
	i := uint64(binary.LittleEndian.Uint32(v))
	if i >= uint64(len(p.Chunks)) || p.Chunks[i].Class != "entHardTransformBinding" {
		return "", fmt.Errorf("%w: parent transform %d is not a hard binding", errFormat, i)
	}
	fields, err := p.Fields(p.Chunks[i].Data)
	if err != nil {
		return "", err
	}
	return p.Name(cr2w.Get(fields, "bindName"))
}

// readPlacement decodes a WorldTransform, whose position is fixed point with
// 17 fractional bits, and a visual scale. Absent fields keep their
// defaults: no move, no turn, unit scale.
func readPlacement(p *cr2w.Package, transform, scale []byte) (placement, error) {
	out := placement{scale: vec3{1, 1, 1}, rot: [4]float64{0, 0, 0, 1}}
	if scale != nil {
		s, err := floats(p, scale, []string{"X", "Y", "Z"}, out.scale[:])
		if err != nil {
			return placement{}, err
		}
		copy(out.scale[:], s)
	}
	if transform == nil {
		return out, nil
	}
	fields, err := p.Fields(transform)
	if err != nil {
		return placement{}, err
	}
	if v := cr2w.Get(fields, "Orientation"); v != nil {
		q, err := floats(p, v, []string{"i", "j", "k", "r"}, out.rot[:])
		if err != nil {
			return placement{}, err
		}
		norm := math.Sqrt(q[0]*q[0] + q[1]*q[1] + q[2]*q[2] + q[3]*q[3])
		if norm < 1e-6 {
			return placement{}, fmt.Errorf("%w: zero quaternion", errFormat)
		}
		for i := range q {
			out.rot[i] = q[i] / norm
		}
	}
	if v := cr2w.Get(fields, "Position"); v != nil {
		axes, err := p.Fields(v)
		if err != nil {
			return placement{}, err
		}
		for i, name := range []string{"x", "y", "z"} {
			a := cr2w.Get(axes, name)
			if a == nil {
				continue
			}
			bits, err := p.Fields(a)
			if err != nil {
				return placement{}, err
			}
			b := cr2w.Get(bits, "Bits")
			if len(b) < 4 {
				return placement{}, fmt.Errorf("%w: fixed point", errFormat)
			}
			out.move[i] = float64(int32(binary.LittleEndian.Uint32(b))) / (1 << 17)
		}
	}
	return out, nil
}

// floats decodes the named Float fields of a class, keeping def for absent ones.
func floats(p *cr2w.Package, v []byte, names []string, def []float64) ([]float64, error) {
	fields, err := p.Fields(v)
	if err != nil {
		return nil, err
	}
	out := make([]float64, len(names))
	for i, name := range names {
		f := cr2w.Get(fields, name)
		if len(f) > 4 {
			f = f[:4]
		}
		if out[i], err = float(f, def[i]); err != nil {
			return nil, err
		}
	}
	return out, nil
}
