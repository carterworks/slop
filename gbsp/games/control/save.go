package control

import (
	"encoding/binary"
	"errors"
	"fmt"
)

// progressComponent is the type id of the component holding the player's progress, and
// progressVersion the only layout of it this reader knows. The id is the same in every save seen,
// and no other component shares its type tag; nothing in a save names it, and nearly every
// component starts with the same header, so it cannot be found by shape instead. A game update
// that changes the layout changes the version, and the reader then refuses the file rather than
// misread it.
const (
	progressComponent uint64 = 0x669776bf07b70dc4
	progressVersion   uint32 = 21
)

// maxFileSize is far above any real slot file, so that a stray huge file is refused rather than
// read into memory.
const maxFileSize = 16 << 20

var errUnknown = errors.New("not a persistent file this reader knows")

// persistent is what this reader takes from a slot's persistent file: the ids of the collectibles
// found, which collectibles.go names from the game's own table.
type persistent struct {
	collected []uint64
}

// parseProgress reads the progress component of a slot's persistent file. The file must be read to
// its last byte, so that one cut short while the game writes it is refused.
func parseProgress(b []byte) (persistent, error) {
	if len(b) > maxFileSize {
		return persistent{}, errUnknown
	}
	r := reader{b: b}
	if first, second := r.u32(), r.u32(); first != 6 || second != 6 {
		return persistent{}, errUnknown
	}
	r.skip(4)
	if string(r.str()) != "persistent" {
		return persistent{}, errUnknown
	}
	r.skip(1 + 4)
	count := r.count(12)
	var payload []byte
	var last uint64
	for i := range count {
		id, size := r.u64(), r.u32()
		if i > 0 && id <= last {
			return persistent{}, fmt.Errorf("%w: components out of order", errUnknown)
		}
		last = id
		body := r.bytes(int(size))
		if id == progressComponent {
			payload = body
		}
	}
	if r.err != nil || r.off != len(b) {
		return persistent{}, fmt.Errorf("%w: the file does not end where its components do", errUnknown)
	}
	if payload == nil {
		return persistent{}, fmt.Errorf("%w: no progress component", errUnknown)
	}
	return parseProgressComponent(payload)
}

// parseProgressComponent skips the points and the lists before the collectibles found, reads
// those, then checks the list of the world's checkpoints after them, whose names are printable text
// only if every count before them was read right. GBSP does not serve the points, which the game's
// menu header shows a key press away.
func parseProgressComponent(b []byte) (persistent, error) {
	r := reader{b: b}
	if r.u32() != progressVersion {
		return persistent{}, fmt.Errorf("%w: progress layout", errUnknown)
	}
	for _, want := range []uint32{0, 5, 2, 1} {
		if r.u32() != want {
			return persistent{}, fmt.Errorf("%w: progress header", errUnknown)
		}
	}
	r.skip(3 * 4)
	r.skip(r.count(8) * 8)
	r.skip(r.count(4) * 4)
	r.skip(8)
	collected := make([]uint64, r.count(8))
	for i := range collected {
		collected[i] = r.u64()
	}
	for range r.count(12 + 3*4) {
		r.skip(12)
		for range 3 {
			if !isName(r.str()) {
				r.err = errUnknown
			}
		}
	}
	if r.err != nil {
		return persistent{}, fmt.Errorf("%w: progress", errUnknown)
	}
	return persistent{collected: collected}, nil
}

// reader reads little-endian values, and after its first overrun returns zeros and keeps err.
type reader struct {
	b   []byte
	off int
	err error
}

func (r *reader) bytes(n int) []byte {
	if r.err != nil || n < 0 || n > len(r.b)-r.off {
		r.err = errUnknown
		return nil
	}
	r.off += n
	return r.b[r.off-n : r.off]
}

func (r *reader) skip(n int) { r.bytes(n) }

func (r *reader) u32() uint32 {
	if b := r.bytes(4); b != nil {
		return binary.LittleEndian.Uint32(b)
	}
	return 0
}

func (r *reader) u64() uint64 {
	if b := r.bytes(8); b != nil {
		return binary.LittleEndian.Uint64(b)
	}
	return 0
}

// count reads a count of items at least minSize bytes each, refusing one the bytes left cannot hold.
func (r *reader) count(minSize int) int {
	n := int(r.u32())
	if r.err == nil && n > (len(r.b)-r.off)/minSize {
		r.err = errUnknown
		return 0
	}
	return n
}

func (r *reader) str() []byte {
	return r.bytes(r.count(1))
}

func isName(b []byte) bool {
	for _, c := range b {
		if c < 0x20 || c > 0x7e {
			return false
		}
	}
	return len(b) > 0
}
