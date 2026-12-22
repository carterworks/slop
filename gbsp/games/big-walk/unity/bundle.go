// Package unity reads the parts of Unity's file formats that Big Walk's data needs: a UnityFS
// bundle of LZ4 or stored blocks, the serialized files inside it, and the IL2CPP metadata that
// names a script class's fields. The layouts follow those that AssetStudio and UnityPy read;
// no code is taken from either.
package unity

import (
	"bytes"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"sort"
	"sync"
)

var ErrFormat = errors.New("unity: data laid out in a way this reader does not know")

func formatError(what string, args ...any) error {
	return fmt.Errorf("%w: "+what, append([]any{ErrFormat}, args...)...)
}

// Bundle is a UnityFS bundle opened for random access over its uncompressed contents. Only the
// blocks a read touches are decompressed, so a bundle of gigabytes is never held in memory.
type Bundle struct {
	Version string
	Files   []File

	r      io.ReaderAt
	blocks []block

	mu        sync.Mutex
	cached    int
	cachedBuf []byte
}

type File struct {
	Path         string
	Offset, Size int64
}

type block struct {
	offset, compressedOffset int64
	size, compressedSize     uint32
	compression              uint16
}

const (
	compressionNone  = 0
	compressionLZ4   = 2
	compressionLZ4HC = 3

	flagCompression         = 0x3f
	flagInfoAtEnd           = 0x80
	flagPaddingBeforeBlocks = 0x200

	// Unity writes blocks of 128 KiB; a far larger one is damage, and would cost memory.
	maxBlockSize = 4 << 20
	maxInfoSize  = 16 << 20
	// maxBlocks is far above a big game's tens of thousands, and bounds what a directory costs.
	maxBlocks = 1 << 20
	maxPath   = 1024
)

// OpenBundle reads a bundle's header and directory from r, which holds size bytes.
func OpenBundle(r io.ReaderAt, size int64) (*Bundle, error) {
	head := make([]byte, min(size, 512))
	if _, err := r.ReadAt(head, 0); err != nil {
		return nil, formatError("header: %v", err)
	}
	c := cursor{b: head}
	if c.cstring() != "UnityFS" {
		return nil, formatError("no UnityFS signature")
	}
	format := c.u32be()
	c.cstring()
	version := c.cstring()
	total := c.i64be()
	infoCompressed, infoSize, flags := c.u32be(), c.u32be(), c.u32be()
	if c.err != nil {
		return nil, formatError("header cut short")
	}
	if format < 6 || format > 8 {
		return nil, formatError("format version %d", format)
	}
	if total != size {
		return nil, formatError("header gives %d bytes, file has %d", total, size)
	}
	if infoCompressed > maxInfoSize || infoSize > maxInfoSize || uint64(infoSize) > 255*uint64(infoCompressed)+16 {
		return nil, formatError("directory of %d bytes", infoSize)
	}
	pos := int64(c.pos)
	if format >= 7 {
		pos = align16(pos)
	}
	infoAt := pos
	if flags&flagInfoAtEnd != 0 {
		infoAt = size - int64(infoCompressed)
	} else {
		pos += int64(infoCompressed)
	}
	if infoAt < int64(c.pos) || infoAt+int64(infoCompressed) > size {
		return nil, formatError("directory outside the file")
	}
	raw := make([]byte, infoCompressed)
	if _, err := r.ReadAt(raw, infoAt); err != nil {
		return nil, formatError("directory: %v", err)
	}
	info, err := decompress(uint16(flags&flagCompression), raw, int(infoSize))
	if err != nil {
		return nil, formatError("directory: %v", err)
	}
	if flags&flagPaddingBeforeBlocks != 0 {
		pos = align16(pos)
	}
	b := &Bundle{Version: version, r: r, cached: -1}
	if err := b.readDirectory(info, pos, size); err != nil {
		return nil, err
	}
	return b, nil
}

func (b *Bundle) readDirectory(info []byte, dataAt, size int64) error {
	c := cursor{b: info, pos: 16}
	count := c.count(10)
	if count > maxBlocks {
		return formatError("%d blocks", count)
	}
	var offset, compressed int64 = 0, dataAt
	for i := 0; i < count && c.err == nil; i++ {
		bl := block{offset: offset, compressedOffset: compressed, size: c.u32be(), compressedSize: c.u32be(), compression: c.u16be() & flagCompression}
		if bl.size > maxBlockSize || bl.compressedSize > maxBlockSize {
			return formatError("block of %d bytes", bl.size)
		}
		offset += int64(bl.size)
		compressed += int64(bl.compressedSize)
		b.blocks = append(b.blocks, bl)
	}
	if c.err == nil && compressed > size {
		return formatError("blocks run past the end of the file")
	}
	nodes := c.count(21)
	for i := 0; i < nodes && c.err == nil; i++ {
		f := File{Offset: c.i64be(), Size: c.i64be()}
		c.u32be()
		f.Path = c.cstring()
		if f.Offset < 0 || f.Size < 0 || f.Offset > offset || f.Size > offset-f.Offset {
			return formatError("file outside the blocks")
		}
		b.Files = append(b.Files, f)
	}
	if c.err != nil {
		return formatError("directory cut short")
	}
	return nil
}

func (b *Bundle) Open(path string) (*io.SectionReader, bool) {
	for _, f := range b.Files {
		if f.Path == path {
			return io.NewSectionReader(b, f.Offset, f.Size), true
		}
	}
	return nil, false
}

// ReadAt reads the bundle's uncompressed contents.
func (b *Bundle) ReadAt(p []byte, off int64) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	n := 0
	for n < len(p) {
		at := off + int64(n)
		i := sort.Search(len(b.blocks), func(i int) bool { return b.blocks[i].offset+int64(b.blocks[i].size) > at })
		if i == len(b.blocks) || at < 0 {
			return n, io.EOF
		}
		data, err := b.block(i)
		if err != nil {
			return n, err
		}
		n += copy(p[n:], data[at-b.blocks[i].offset:])
	}
	return n, nil
}

func (b *Bundle) block(i int) ([]byte, error) {
	if b.cached == i {
		return b.cachedBuf, nil
	}
	bl := b.blocks[i]
	raw := make([]byte, bl.compressedSize)
	if _, err := b.r.ReadAt(raw, bl.compressedOffset); err != nil {
		return nil, formatError("block %d: %v", i, err)
	}
	data, err := decompress(bl.compression, raw, int(bl.size))
	if err != nil {
		return nil, formatError("block %d: %v", i, err)
	}
	b.cached, b.cachedBuf = i, data
	return data, nil
}

func decompress(kind uint16, src []byte, size int) ([]byte, error) {
	switch kind {
	case compressionNone:
		if len(src) != size {
			return nil, errors.New("stored block of the wrong size")
		}
		return src, nil
	case compressionLZ4, compressionLZ4HC:
		if size > 255*len(src) {
			return nil, errLZ4
		}
		dst := make([]byte, size)
		return dst, lz4Decode(dst, src)
	}
	return nil, fmt.Errorf("compression %d", kind)
}

func align16(n int64) int64 { return (n + 15) &^ 15 }

// cursor reads a byte slice and remembers the first overrun instead of panicking.
type cursor struct {
	b   []byte
	pos int
	le  bool
	err error
}

var errShort = errors.New("cut short")

func (c *cursor) take(n int) []byte {
	if c.err != nil || n < 0 || n > len(c.b)-c.pos {
		c.err = errShort
		return nil
	}
	s := c.b[c.pos : c.pos+n]
	c.pos += n
	return s
}

func (c *cursor) order() binary.ByteOrder {
	if c.le {
		return binary.LittleEndian
	}
	return binary.BigEndian
}

func (c *cursor) u8() byte {
	s := c.take(1)
	if c.err != nil {
		return 0
	}
	return s[0]
}

func (c *cursor) u16be() uint16 {
	return padded(c, 2, func(s []byte) uint16 { return binary.BigEndian.Uint16(s) })
}
func (c *cursor) u32be() uint32 {
	return padded(c, 4, func(s []byte) uint32 { return binary.BigEndian.Uint32(s) })
}
func (c *cursor) i64be() int64 {
	return padded(c, 8, func(s []byte) int64 { return int64(binary.BigEndian.Uint64(s)) })
}
func (c *cursor) u16() uint16 {
	return padded(c, 2, func(s []byte) uint16 { return c.order().Uint16(s) })
}
func (c *cursor) u32() uint32 {
	return padded(c, 4, func(s []byte) uint32 { return c.order().Uint32(s) })
}
func (c *cursor) i32() int32 { return int32(c.u32()) }
func (c *cursor) u64() uint64 {
	return padded(c, 8, func(s []byte) uint64 { return c.order().Uint64(s) })
}
func (c *cursor) i64() int64 { return int64(c.u64()) }

func padded[T any](c *cursor, n int, read func([]byte) T) T {
	s := c.take(n)
	if c.err != nil {
		var zero T
		return zero
	}
	return read(s)
}

func (c *cursor) align(n int) {
	if rem := c.pos % n; rem != 0 {
		c.take(n - rem)
	}
}

func (c *cursor) cstring() string {
	if c.err != nil {
		return ""
	}
	end := bytes.IndexByte(c.b[c.pos:min(len(c.b), c.pos+maxPath)], 0)
	if end < 0 {
		c.err = errShort
		return ""
	}
	s := string(c.b[c.pos : c.pos+end])
	c.pos += end + 1
	return s
}

// count reads a big-endian or little-endian int32 count of items each at least itemSize bytes,
// refusing one that could not fit in what is left.
func (c *cursor) count(itemSize int) int {
	var n int32
	if c.le {
		n = c.i32()
	} else {
		n = int32(c.u32be())
	}
	if c.err == nil && (n < 0 || int(n) > (len(c.b)-c.pos)/max(itemSize, 1)) {
		c.err = errShort
	}
	if c.err != nil {
		return 0
	}
	return int(n)
}
