package save

import (
	"encoding/binary"
	"errors"
	"fmt"
)

var errFormat = errors.New("save: malformed sav.dat")

type node struct{ offset, size int }

type archive struct {
	stream []byte
	base   int
	nodes  map[string]node
}

// maxExpansion bounds a save's decompressed size by its file size, and
// maxStream by itself, each several times above what real saves need.
const (
	maxExpansion = 32
	maxStream    = 1 << 30
)

type chunk struct {
	src  []byte
	size int
}

// openArchive decompresses every chunk and indexes the node table. Chunk
// offsets, not a fixed table size, locate the data: older saves reserve 0x100
// chunk slots and version 269 reserves 0x200.
func openArchive(data []byte) (*archive, error) {
	if len(data) < 33 || string(data[:4]) != "VASC" || string(data[25:29]) != "FZLC" {
		return nil, errFormat
	}
	count := uint64(binary.LittleEndian.Uint32(data[29:]))
	if count == 0 || 33+12*count > uint64(len(data)) {
		return nil, errFormat
	}
	limit := min(maxExpansion*len(data), maxStream)
	next := 33 + 12*int(count)
	base := -1
	total := 0
	chunks := make([]chunk, count)
	for i := range chunks {
		e := data[33+12*i:]
		offset, compSize, size := uint64(binary.LittleEndian.Uint32(e)), uint64(binary.LittleEndian.Uint32(e[4:])), int(binary.LittleEndian.Uint32(e[8:]))
		if compSize < 8 || offset < uint64(next) || offset+compSize > uint64(len(data)) {
			return nil, errFormat
		}
		src := data[offset : offset+compSize]
		if string(src[:4]) != "4ZLX" || int(binary.LittleEndian.Uint32(src[4:])) != size || size > limit-total {
			return nil, errFormat
		}
		if base < 0 {
			base = int(offset)
		}
		next = int(offset + compSize)
		total += size
		chunks[i] = chunk{src[8:], size}
	}
	a := &archive{base: base, stream: make([]byte, total), nodes: map[string]node{}}
	dst := a.stream
	for _, c := range chunks {
		if err := lz4Decode(dst[:c.size], c.src); err != nil {
			return nil, err
		}
		dst = dst[c.size:]
	}
	return a, a.readNodes(data)
}

func (a *archive) readNodes(data []byte) error {
	end := len(data) - 8
	if string(data[end+4:]) != "ENOD" {
		return errFormat
	}
	r := reader{b: data[:end], p: int(binary.LittleEndian.Uint32(data[end:]))}
	if r.p < 0 || r.p > end || string(r.take(4)) != "EDON" {
		return errFormat
	}
	count := r.packed()
	if r.err != nil || count < 0 || count > (end-r.p)/17 {
		return errFormat
	}
	for range count {
		length := r.packed()
		if length >= 0 {
			return errFormat
		}
		name := string(r.take(-length))
		r.take(8)
		n := node{offset: int(r.i32()), size: int(r.i32())}
		if _, dup := a.nodes[name]; !dup {
			a.nodes[name] = n
		}
	}
	if r.err != nil || r.p != end {
		return errFormat
	}
	return nil
}

func (a *archive) node(name string) ([]byte, error) {
	n, ok := a.nodes[name]
	start := n.offset - a.base
	if !ok || start < 0 || n.size < 0 || start+n.size > len(a.stream) {
		return nil, fmt.Errorf("save: node %q missing or out of range", name)
	}
	return a.stream[start : start+n.size], nil
}

type reader struct {
	b   []byte
	p   int
	err error
}

func (r *reader) take(n int) []byte {
	if r.err != nil || n < 0 || n > len(r.b)-r.p {
		r.err = errFormat
		return make([]byte, min(max(n, 0), 8))
	}
	s := r.b[r.p : r.p+n]
	r.p += n
	return s
}

func (r *reader) i32() int32 { return int32(binary.LittleEndian.Uint32(r.take(4))) }

// packed reads the game's variable-length integer: 6 data bits in the first
// byte (0x40 continues, 0x80 negates), then 7 per byte (0x80 continues), at
// most five bytes.
func (r *reader) packed() int {
	first := r.take(1)[0]
	v := int(first & 0x3f)
	if first&0x40 != 0 {
		for shift := 6; shift <= 27; shift += 7 {
			b := r.take(1)[0]
			v |= int(b&0x7f) << shift
			if b&0x80 == 0 {
				break
			}
		}
	}
	if first&0x80 != 0 {
		return -v
	}
	return v
}
