package citymap

import (
	"encoding/binary"
	"fmt"
	"math"

	"gbsp/games/cyberpunk-2077/archive"
	"gbsp/games/cyberpunk-2077/cr2w"
)

// The map draws each district's buildings as boxes, not meshes: the
// component's material holds a texture with one texel per box.
const buildingSoup = `base\entities\cameras\3dmap\3dmap_triangle_soup.mesh`

// cubes is what a district's material says about its boxes.
type cubes struct {
	texture string
	lo, hi  vec3
	size    float64
}

// A district is a handful of components and a texture a few hundred texels a
// side; each bound sits several times above what the real map holds.
const (
	maxBuildingComponents = 64
	maxTextureSide        = 512
	maxBoxes              = 1 << 20
)

// box is a building's footprint, four corners in order, before its
// component places it.
type box [4]vec3

// buildings returns the footprints of every district's boxes, two
// triangles each.
func buildings(in *archive.Install, comps map[string]component) ([]float32, error) {
	n := 0
	for _, c := range comps {
		if c.mesh == buildingSoup {
			n++
		}
	}
	if n > maxBuildingComponents {
		return nil, fmt.Errorf("%w: %d building components", errFormat, n)
	}
	segs, err := readFile(in, buildingSoup)
	if err != nil {
		return nil, err
	}
	var out []float32
	decoded := map[string][]box{}
	for _, c := range comps {
		if c.mesh != buildingSoup {
			continue
		}
		bs, ok := decoded[c.appearance]
		if !ok {
			m, err := material(segs, c.appearance)
			if err != nil {
				return nil, fmt.Errorf("%s %s: %w", buildingSoup, c.appearance, err)
			}
			tex, err := readFile(in, m.texture)
			if err != nil {
				return nil, err
			}
			if bs, err = m.boxes(tex); err != nil {
				return nil, fmt.Errorf("%s: %w", m.texture, err)
			}
			decoded[c.appearance] = bs
		}
		if out, err = place(out, bs, c); err != nil {
			return nil, err
		}
	}
	return out, nil
}

// place appends the triangles of boxes moved into the world by a component.
func place(out []float32, bs []box, c component) ([]float32, error) {
	if len(out)/12+len(bs) > maxBoxes {
		return nil, fmt.Errorf("%w: more than %d boxes", errFormat, maxBoxes)
	}
	for _, b := range bs {
		for k := range b {
			b[k] = c.apply(b[k])
		}
		out = append(out, flat([]vec3{b[0], b[1], b[2], b[0], b[2], b[3]})...)
	}
	return out, nil
}

// material reads the local material instance named like the appearance:
// a CR2W resource inside the mesh's material buffer whose parameters
// follow its properties as a count, then per parameter its size (counting
// itself), name, type and value.
func material(segs [][]byte, appearance string) (cubes, error) {
	mesh, err := parseExport(segs[0], "CMesh")
	if err != nil {
		return cubes{}, err
	}
	n, entries, err := cr2w.Array(mesh.get("materialEntries"), 3)
	if err != nil {
		return cubes{}, err
	}
	index := -1
	for range n {
		var e []cr2w.Prop
		if e, entries, err = mesh.f.Props(entries); err != nil {
			return cubes{}, err
		}
		if name, _ := mesh.f.Name(cr2w.Get(e, "name")); name == appearance {
			i, err := integer(cr2w.Get(e, "index"))
			if err != nil {
				return cubes{}, err
			}
			index = int(i)
		}
	}
	if index < 0 {
		return cubes{}, fmt.Errorf("%w: no material", errFormat)
	}
	buf, _, err := mesh.f.Props(mesh.get("localMaterialBuffer"))
	if err != nil {
		return cubes{}, err
	}
	raw, err := buffer(cr2w.Get(buf, "rawData"), segs)
	if err != nil {
		return cubes{}, err
	}
	n, headers, err := cr2w.Array(cr2w.Get(buf, "rawDataHeaders"), 3)
	if err != nil {
		return cubes{}, err
	}
	if index >= n {
		return cubes{}, fmt.Errorf("%w: material %d of %d", errFormat, index, n)
	}
	var h []cr2w.Prop
	for range index + 1 {
		if h, headers, err = mesh.f.Props(headers); err != nil {
			return cubes{}, err
		}
	}
	off, err1 := integer(cr2w.Get(h, "offset"))
	size, err2 := integer(cr2w.Get(h, "size"))
	if err1 != nil || err2 != nil || off > uint64(len(raw)) || size > uint64(len(raw))-off {
		return cubes{}, fmt.Errorf("%w: material outside its buffer", errFormat)
	}
	return readCubes(raw[off : off+size])
}

func readCubes(data []byte) (cubes, error) {
	inst, err := parseExport(data, "CMaterialInstance")
	if err != nil {
		return cubes{}, err
	}
	imports, err := cr2w.Imports(data)
	if err != nil {
		return cubes{}, err
	}
	var rest []byte
	for _, e := range inst.f.Exports {
		if e.Class == "CMaterialInstance" {
			_, rest, _ = inst.f.Props(e.Data)
		}
	}
	n, rest, err := cr2w.Array(rest, 8)
	if err != nil {
		return cubes{}, err
	}
	var c cubes
	for range n {
		if len(rest) < 8 {
			return cubes{}, errFormat
		}
		size := uint64(binary.LittleEndian.Uint32(rest))
		if size < 8 || size > uint64(len(rest)) {
			return cubes{}, fmt.Errorf("%w: material parameter size %d", errFormat, size)
		}
		name, err := inst.f.Name(rest[4:])
		if err != nil {
			return cubes{}, err
		}
		v := rest[8:size]
		rest = rest[size:]
		switch name {
		case "WorldPosTex":
			i, err := integer(v)
			if err != nil || i < 1 || i > uint64(len(imports)) {
				return cubes{}, fmt.Errorf("%w: texture import %d", errFormat, i)
			}
			c.texture = imports[i-1]
		case "TransMin":
			c.lo, err = vector(inst.f, v)
		case "TransMax":
			c.hi, err = vector(inst.f, v)
		case "CubeSize":
			c.size, err = float(v, 0)
		}
		if err != nil {
			return cubes{}, fmt.Errorf("%s: %w", name, err)
		}
	}
	if c.texture == "" || c.size <= 0 {
		return cubes{}, fmt.Errorf("%w: not a building material", errFormat)
	}
	return c, nil
}

// boxes reads the footprints of the boxes in a point-cloud texture.
func (m cubes) boxes(segs [][]byte) ([]box, error) {
	tex, err := parseExport(segs[0], "rendRenderTextureBlobPC")
	if err != nil {
		return nil, err
	}
	header, _, err := tex.f.Props(tex.get("header"))
	if err != nil {
		return nil, err
	}
	sizes, _, err := tex.f.Props(cr2w.Get(header, "sizeInfo"))
	if err != nil {
		return nil, err
	}
	w, err1 := integer(cr2w.Get(sizes, "width"))
	h, err2 := integer(cr2w.Get(sizes, "height"))
	pix, err3 := buffer(tex.get("textureData"), segs)
	if err1 != nil || err2 != nil || err3 != nil {
		return nil, fmt.Errorf("%w: texture size or data", errFormat)
	}
	return m.decode(w, h, pix)
}

// decode reads a texture of three square blocks side by side of 16-bit RGBA
// texels holding, per box, its centre between lo and hi with alpha set when
// the texel is used, its orientation as a quaternion mapped from [-1, 1] to
// [0, 1], and its size as a fraction of the cube size.
func (m cubes) decode(w, h uint64, pix []byte) ([]box, error) {
	if w != 3*h || h > maxTextureSide || uint64(len(pix)) < 8*w*h {
		return nil, fmt.Errorf("%w: %d×%d texture of %d bytes is not three blocks of RGBA16 up to %d a side", errFormat, w, h, len(pix), maxTextureSide)
	}
	var out []box
	texel := func(block, i uint64) [4]float64 {
		y, x := i/h, i%h
		p := pix[8*(y*w+block*h+x):]
		var t [4]float64
		for k := range t {
			t[k] = float64(binary.LittleEndian.Uint16(p[2*k:])) / 65535
		}
		return t
	}
	for i := range h * h {
		pos := texel(0, i)
		if pos[3] < 0.5 {
			continue
		}
		q, s := texel(1, i), texel(2, i)
		var centre vec3
		for k := range centre {
			centre[k] = m.lo[k] + pos[k]*(m.hi[k]-m.lo[k])
		}
		turn := placement{scale: vec3{1, 1, 1}}
		norm := 0.0
		for k := range q {
			turn.rot[k] = 2*q[k] - 1
			norm += turn.rot[k] * turn.rot[k]
		}
		if norm < 1e-6 {
			continue
		}
		for k := range turn.rot {
			turn.rot[k] /= math.Sqrt(norm)
		}
		ax, ay := turn.apply(vec3{s[0] * m.size / 2}), turn.apply(vec3{0, s[1] * m.size / 2})
		var corner box
		for k, sign := range [4][2]float64{{1, 1}, {1, -1}, {-1, -1}, {-1, 1}} {
			for d := range 3 {
				corner[k][d] = centre[d] + sign[0]*ax[d] + sign[1]*ay[d]
			}
		}
		out = append(out, corner)
	}
	return out, nil
}
