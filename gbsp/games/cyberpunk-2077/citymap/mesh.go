package citymap

import (
	"encoding/binary"
	"errors"
	"fmt"
	"math"

	"gbsp/games/cyberpunk-2077/cr2w"
)

type vec3 [3]float64

// mesh is a mesh's first level of detail: vertices and triangle indices.
type mesh struct {
	verts []vec3
	tris  []uint32
	// read counts the buffer bytes chunks claim, so that chunks that all
	// point at the same bytes cannot make the mesh outgrow its buffer.
	read uint64
}

var errFormat = errors.New("citymap: unexpected resource layout")

// decodeMesh reads a CMesh resource whose buffers follow it as further
// segments. Vertex positions are signed 16-bit triples scaled into the
// mesh's quantization box; indices are 16-bit, one buffer per chunk.
func decodeMesh(segs [][]byte) (mesh, error) {
	blob, err := parseExport(segs[0], "rendRenderMeshBlob")
	if err != nil {
		return mesh{}, err
	}
	f := blob.f
	buf, err := buffer(blob.get("renderBuffer"), segs)
	if err != nil {
		return mesh{}, err
	}
	header, _, err := f.Props(blob.get("header"))
	if err != nil {
		return mesh{}, fmt.Errorf("render blob header: %w", err)
	}
	scale, err := vector(f, cr2w.Get(header, "quantizationScale"))
	if err != nil {
		return mesh{}, err
	}
	offset, err := vector(f, cr2w.Get(header, "quantizationOffset"))
	if err != nil {
		return mesh{}, err
	}
	indexStart, err := integer(cr2w.Get(header, "indexBufferOffset"))
	if err != nil {
		return mesh{}, err
	}
	n, chunks, err := cr2w.Array(cr2w.Get(header, "renderChunkInfos"), 3)
	if err != nil {
		return mesh{}, err
	}
	var m mesh
	for range n {
		var c []cr2w.Prop
		if c, chunks, err = f.Props(chunks); err != nil {
			return mesh{}, err
		}
		if err := m.addChunk(f, c, buf, indexStart, scale, offset); err != nil {
			return mesh{}, err
		}
	}
	return m, nil
}

func (m *mesh) addChunk(f *cr2w.File, c []cr2w.Prop, buf []byte, indexStart uint64, scale, offset vec3) error {
	lods, err := integer(cr2w.Get(c, "lodMask"))
	if err != nil || lods&1 == 0 && lods != 0 {
		return err
	}
	vertices, _, err := f.Props(cr2w.Get(c, "chunkVertices"))
	if err != nil {
		return err
	}
	layout, _, err := f.Props(cr2w.Get(vertices, "vertexLayout"))
	if err != nil {
		return err
	}
	if err := checkPositions(f, cr2w.Get(layout, "elements")); err != nil {
		return err
	}
	stride, err := first(cr2w.Get(layout, "slotStrides"), 1)
	if err != nil {
		return err
	}
	start, err := first(cr2w.Get(vertices, "byteOffsets"), 4)
	if err != nil {
		return err
	}
	indices, _, err := f.Props(cr2w.Get(c, "chunkIndices"))
	if err != nil {
		return err
	}
	at, err := integer(cr2w.Get(indices, "teOffset"))
	if err != nil {
		return err
	}
	nv, err := integer(cr2w.Get(c, "numVertices"))
	if err != nil {
		return err
	}
	ni, err := integer(cr2w.Get(c, "numIndices"))
	if err != nil {
		return err
	}
	return m.addSpan(buf, span{start, stride, nv, at + indexStart, ni}, scale, offset)
}

// The bounds sit several times above the largest mesh the map draws.
const (
	maxMeshVertices = 1 << 21
	maxMeshIndices  = 1 << 21
)

// span locates a chunk's vertices and indices in the render buffer.
type span struct {
	start, stride, nv, at, ni uint64
}

func (m *mesh) addSpan(buf []byte, s span, scale, offset vec3) error {
	size := uint64(len(buf))
	if s.nv > maxMeshVertices-uint64(len(m.verts)) || s.ni > maxMeshIndices-uint64(len(m.tris)) {
		return fmt.Errorf("%w: more than %d vertices or %d indices", errFormat, maxMeshVertices, maxMeshIndices)
	}
	m.read += 6*s.nv + 2*s.ni
	if s.stride < 6 || s.nv > 0 && s.start+(s.nv-1)*s.stride+6 > size || s.at > size || 2*s.ni > size-s.at || s.ni%3 != 0 || m.read > size {
		return fmt.Errorf("%w: chunk overruns its buffer", errFormat)
	}
	base := uint32(len(m.verts))
	for i := range s.nv {
		v := buf[s.start+i*s.stride:]
		var p vec3
		for k := range p {
			q := float64(int16(binary.LittleEndian.Uint16(v[2*k:]))) / 32767
			p[k] = q*scale[k] + offset[k]
		}
		m.verts = append(m.verts, p)
	}
	for i := range s.ni {
		idx := uint64(binary.LittleEndian.Uint16(buf[s.at+2*i:]))
		if idx >= s.nv {
			return fmt.Errorf("%w: index %d past %d vertices", errFormat, idx, s.nv)
		}
		m.tris = append(m.tris, base+uint32(idx))
	}
	return nil
}

// checkPositions makes sure the first vertex element is the position as
// four signed normalized shorts, the only layout the decoder knows.
func checkPositions(f *cr2w.File, elements []byte) error {
	n, b, err := cr2w.Array(elements, 3)
	if err != nil || n == 0 {
		return fmt.Errorf("%w: no vertex elements", errFormat)
	}
	e, _, err := f.Props(b)
	if err != nil {
		return err
	}
	typ, err1 := f.Name(cr2w.Get(e, "type"))
	usage, err2 := f.Name(cr2w.Get(e, "usage"))
	if err1 != nil || err2 != nil || typ != "PT_Short4N" || usage != "PS_Position" {
		return fmt.Errorf("%w: positions stored as %q %q", errFormat, typ, usage)
	}
	return nil
}

// object is one export of a CR2W resource with its properties read.
type object struct {
	f     *cr2w.File
	props []cr2w.Prop
}

func (o object) get(name string) []byte { return cr2w.Get(o.props, name) }

// parseExport reads the first export of the given class from a resource.
func parseExport(data []byte, class string) (object, error) {
	f, err := cr2w.Parse(data)
	if err != nil {
		return object{}, err
	}
	for _, e := range f.Exports {
		if e.Class == class {
			props, _, err := f.Props(e.Data)
			if err != nil {
				return object{}, fmt.Errorf("%s: %w", class, err)
			}
			return object{f, props}, nil
		}
	}
	return object{}, fmt.Errorf("%w: no %s export", errFormat, class)
}

// buffer returns the archive segment a DataBuffer value names: buffers are
// numbered from one and stored right after the resource.
func buffer(v []byte, segs [][]byte) ([]byte, error) {
	if len(v) < 2 {
		return nil, fmt.Errorf("%w: missing buffer", errFormat)
	}
	i := int(binary.LittleEndian.Uint16(v))
	if i < 1 || i >= len(segs) {
		return nil, fmt.Errorf("%w: buffer %d of %d", errFormat, i, len(segs)-1)
	}
	return segs[i], nil
}

// integer decodes an unsigned integer of its value's width; an absent
// property is zero.
func integer(v []byte) (uint64, error) {
	switch len(v) {
	case 0:
		return 0, nil
	case 1:
		return uint64(v[0]), nil
	case 2:
		return uint64(binary.LittleEndian.Uint16(v)), nil
	case 4:
		return uint64(binary.LittleEndian.Uint32(v)), nil
	}
	return 0, fmt.Errorf("%w: %d-byte integer", errFormat, len(v))
}

func first(v []byte, size int) (uint64, error) {
	n, b, err := cr2w.Array(v, size)
	if err != nil || n == 0 {
		return 0, fmt.Errorf("%w: empty array", errFormat)
	}
	return integer(b[:size])
}

// vector decodes a Vector3 or Vector4 struct; absent components are zero.
func vector(f *cr2w.File, v []byte) (vec3, error) {
	props, _, err := f.Props(v)
	if err != nil {
		return vec3{}, err
	}
	var out vec3
	for i, name := range []string{"X", "Y", "Z"} {
		if out[i], err = float(cr2w.Get(props, name), 0); err != nil {
			return vec3{}, err
		}
	}
	return out, nil
}

func float(v []byte, def float64) (float64, error) {
	if v == nil {
		return def, nil
	}
	if len(v) != 4 {
		return 0, fmt.Errorf("%w: %d-byte float", errFormat, len(v))
	}
	x := float64(math.Float32frombits(binary.LittleEndian.Uint32(v)))
	if math.IsNaN(x) || math.IsInf(x, 0) {
		return 0, fmt.Errorf("%w: float %v", errFormat, x)
	}
	return x, nil
}
