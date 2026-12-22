// Package pak reads Unreal Engine 4.27 .pak files of version 11: the footer,
// the primary index, the full directory index and each file's bytes, stored
// or compressed with zlib.
package pak

import (
	"bytes"
	"compress/zlib"
	"crypto/sha1"
	"encoding/binary"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"maps"
	"os"
	"slices"
	"strings"
	"unicode/utf16"
)

const (
	version    = 11
	magic      = 0x5A6F12E1
	footerSize = 16 + 1 + 4 + 4 + 8 + 8 + 20 + numMethods*methodNameLen

	numMethods    = 5
	methodNameLen = 32

	// entryHeaderSize is a serialized FPakEntry without its compression
	// blocks; one is written before each file's data as well as in the index.
	entryHeaderSize = 8 + 8 + 8 + 4 + 20 + 1 + 4
	blockLen        = 16

	maxIndexSize = 64 << 20
	maxFileSize  = 256 << 20

	mountPrefix = "../../../"
)

// Pak is an open .pak file. Its methods are safe for concurrent use.
type Pak struct {
	r       *os.File
	size    int64
	methods [numMethods]string
	entries map[string]entry
	names   []string
}

// entry is where one file lies. blocks holds each compressed block's stored
// size as a little-endian uint32; the blocks follow each other after the
// entry's header.
type entry struct {
	offset, size, usize int64
	method              uint32
	encrypted           bool
	blockSize           uint32
	blocks              []byte
}

func (e entry) headerSize() int64 {
	if e.method == 0 {
		return entryHeaderSize
	}
	return entryHeaderSize + 4 + blockLen*int64(e.blockCount())
}

func (e entry) blockCount() int { return len(e.blocks) / 4 }

// Open reads the footer, the primary index and the full directory index of
// the pak at path.
func Open(path string) (*Pak, error) {
	r, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	info, err := r.Stat()
	if err != nil {
		r.Close()
		return nil, err
	}
	p := &Pak{r: r, size: info.Size()}
	if err := p.readIndex(); err != nil {
		r.Close()
		return nil, fmt.Errorf("pak %s: %w", path, err)
	}
	return p, nil
}

func (p *Pak) Close() error { return p.r.Close() }

// Files returns every file's path, the mount point (without its leading
// "../../../") joined with its path in the directory index, sorted. The
// caller must not modify it.
func (p *Pak) Files() []string { return p.names }

func (p *Pak) readRange(offset, size int64, limit int64, what string) ([]byte, error) {
	if size < 0 || size > limit {
		return nil, fmt.Errorf("%s of %d bytes is over the %d-byte limit", what, size, limit)
	}
	if offset < 0 || offset > p.size || size > p.size-offset {
		return nil, fmt.Errorf("%s of %d bytes at %#x overruns the %d-byte file", what, size, offset, p.size)
	}
	b := make([]byte, size)
	if _, err := p.r.ReadAt(b, offset); err != nil {
		return nil, fmt.Errorf("reading %s: %w", what, err)
	}
	return b, nil
}

func (p *Pak) readIndex() error {
	if p.size < footerSize {
		return fmt.Errorf("%d bytes is too short for a pak footer", p.size)
	}
	footer, err := p.readRange(p.size-footerSize, footerSize, footerSize, "footer")
	if err != nil {
		return err
	}
	f := &reader{b: footer}
	f.take(16)
	encryptedIndex := f.u8()
	if m := f.u32(); m != magic {
		return fmt.Errorf("magic %#x is not a pak's", m)
	}
	if v := f.i32(); v != version {
		return fmt.Errorf("version %d is not supported, only %d", v, version)
	}
	if encryptedIndex != 0 {
		return errors.New("the index is encrypted")
	}
	indexOffset, indexSize := f.i64(), f.i64()
	indexHash := f.take(sha1.Size)
	for i := range p.methods {
		p.methods[i] = string(bytes.TrimRight(f.take(methodNameLen), "\x00"))
	}
	if indexOffset > p.size-footerSize {
		return fmt.Errorf("index at %#x overlaps the footer", indexOffset)
	}
	index, err := p.readRange(indexOffset, indexSize, min(maxIndexSize, p.size-footerSize-max(indexOffset, 0)), "index")
	if err != nil {
		return err
	}
	if sha1.Sum(index) != [sha1.Size]byte(indexHash) {
		return errors.New("the index does not match its hash")
	}

	ix := &reader{b: index}
	mount := strings.TrimPrefix(ix.str(), mountPrefix)
	numEntries := ix.i32()
	ix.take(8)
	if ix.boolean() {
		ix.take(8 + 8 + sha1.Size)
	}
	if !ix.boolean() {
		if ix.err != nil {
			return ix.err
		}
		return errors.New("the pak has no full directory index")
	}
	dirOffset, dirSize := ix.i64(), ix.i64()
	dirHash := ix.take(sha1.Size)
	encoded := ix.take(ix.count(1))
	listed := make([]entry, 0, ix.count(entryHeaderSize))
	for range cap(listed) {
		listed = append(listed, ix.entry())
	}
	if ix.err != nil {
		return fmt.Errorf("index: %w", ix.err)
	}
	if len(ix.b) != 0 {
		return fmt.Errorf("index has %d bytes left over", len(ix.b))
	}

	dir, err := p.readRange(dirOffset, dirSize, maxIndexSize, "directory index")
	if err != nil {
		return err
	}
	if sha1.Sum(dir) != [sha1.Size]byte(dirHash) {
		return errors.New("the directory index does not match its hash")
	}
	p.entries, err = p.readDirectory(dir, mount, encoded, listed)
	if err != nil {
		return fmt.Errorf("directory index: %w", err)
	}
	if len(p.entries) != int(numEntries) {
		return fmt.Errorf("the directory index lists %d files, the index says %d", len(p.entries), numEntries)
	}
	p.names = slices.Sorted(maps.Keys(p.entries))
	return nil
}

func (p *Pak) readDirectory(dir []byte, mount string, encoded []byte, listed []entry) (map[string]entry, error) {
	d := &reader{b: dir}
	// The smallest directory is an empty name and a file count; the smallest
	// file a one-character name and a location.
	entries := make(map[string]entry)
	for range d.count(4 + 4) {
		dirName := d.str()
		if dirName == "/" {
			dirName = ""
		} else if !strings.HasSuffix(dirName, "/") {
			return nil, fmt.Errorf("directory %q does not end in a slash", dirName)
		}
		for range d.count(4 + 2 + 4) {
			fileName := d.str()
			location := d.i32()
			if d.err != nil {
				return nil, d.err
			}
			if fileName == "" {
				return nil, errors.New("a file has no name")
			}
			name := mount + dirName + fileName
			var e entry
			var err error
			switch {
			case location >= 0:
				e, err = p.decode(encoded, int(location))
			case -int64(location)-1 < int64(len(listed)):
				e = listed[-int64(location)-1]
			default:
				err = fmt.Errorf("location %d is not in the index", location)
			}
			if err == nil {
				err = p.check(e)
			}
			if err != nil {
				return nil, fmt.Errorf("%q: %w", name, err)
			}
			if _, ok := entries[name]; ok {
				return nil, fmt.Errorf("%q is listed twice", name)
			}
			entries[name] = e
		}
	}
	if d.err != nil {
		return nil, d.err
	}
	if len(d.b) != 0 {
		return nil, fmt.Errorf("%d bytes left over", len(d.b))
	}
	return entries, nil
}

// decode reads an entry packed as FPakFile::EncodePakEntry writes it.
func (p *Pak) decode(encoded []byte, at int) (entry, error) {
	if at > len(encoded) {
		return entry{}, fmt.Errorf("encoded entry at %d is past the %d encoded bytes", at, len(encoded))
	}
	r := &reader{b: encoded[at:]}
	bits := r.u32()
	e := entry{
		method:    bits >> 23 & 0x3f,
		encrypted: bits&(1<<22) != 0,
		blockSize: (bits & 0x3f) << 11,
	}
	if bits&0x3f == 0x3f {
		e.blockSize = r.u32()
	}
	e.offset = r.wide(bits&(1<<31) == 0)
	e.usize = r.wide(bits&(1<<30) == 0)
	e.size = e.usize
	if e.method != 0 {
		e.size = r.wide(bits&(1<<29) == 0)
	}
	count := int(bits >> 6 & 0xffff)
	if count == 1 && !e.encrypted {
		e.blockSize = uint32(min(e.usize, 1<<32-1))
		e.blocks = binary.LittleEndian.AppendUint32(nil, uint32(min(e.size, 1<<32-1)))
	} else {
		e.blocks = r.take(4 * count)
	}
	if r.err != nil {
		return entry{}, r.err
	}
	if e.method == 0 && count != 0 {
		return entry{}, fmt.Errorf("stored entry has %d compression blocks", count)
	}
	return e, nil
}

// check refuses an entry that does not fit the file or contradicts itself,
// whether or not Read could decode it.
func (p *Pak) check(e entry) error {
	if e.offset < 0 || e.size < 0 || e.usize < 0 {
		return errors.New("negative offset or size")
	}
	if e.method > numMethods || e.method != 0 && p.methods[e.method-1] == "" {
		return fmt.Errorf("compression method %d is not named in the footer", e.method)
	}
	if !within(e.offset, e.headerSize(), p.size) || !within(e.offset+e.headerSize(), e.size, p.size) {
		return fmt.Errorf("data of %d bytes at %#x overruns the %d-byte file", e.size, e.offset, p.size)
	}
	if e.method == 0 {
		if e.size != e.usize {
			return fmt.Errorf("stored entry of %d bytes says it holds %d", e.size, e.usize)
		}
		return nil
	}
	if e.encrypted {
		return nil
	}
	var sum int64
	for i := range e.blockCount() {
		sum += int64(binary.LittleEndian.Uint32(e.blocks[4*i:]))
	}
	if sum != e.size {
		return fmt.Errorf("blocks of %d bytes in all, the entry says %d", sum, e.size)
	}
	if n := e.blockCount(); n > 0 && (e.blockSize == 0 || (e.usize+int64(e.blockSize)-1)/int64(e.blockSize) != int64(n)) ||
		n == 0 && e.usize != 0 {
		return fmt.Errorf("%d blocks of %d bytes cannot hold %d bytes", n, e.blockSize, e.usize)
	}
	return nil
}

func within(offset, size, fileSize int64) bool {
	return offset >= 0 && size >= 0 && offset <= fileSize && size <= fileSize-offset
}

// Read returns one file's bytes, decompressed. A name not in Files is an
// error wrapping fs.ErrNotExist.
func (p *Pak) Read(name string) ([]byte, error) {
	e, ok := p.entries[name]
	if !ok {
		return nil, fmt.Errorf("pak: %q: %w", name, fs.ErrNotExist)
	}
	b, err := p.read(e)
	if err != nil {
		return nil, fmt.Errorf("pak: %q: %w", name, err)
	}
	return b, nil
}

func (p *Pak) read(e entry) ([]byte, error) {
	if e.encrypted {
		return nil, errors.New("the file is encrypted")
	}
	if e.method != 0 && !strings.EqualFold(p.methods[e.method-1], "Zlib") {
		return nil, fmt.Errorf("compression method %q is not supported", p.methods[e.method-1])
	}
	if e.usize > maxFileSize {
		return nil, fmt.Errorf("%d bytes is over the %d-byte limit", e.usize, maxFileSize)
	}
	stored, err := p.readRange(e.offset, e.headerSize()+e.size, maxFileSize+e.headerSize(), "file")
	if err != nil {
		return nil, err
	}
	header, data := stored[:e.headerSize()], stored[e.headerSize():]
	if err := e.matches(header, data); err != nil {
		return nil, err
	}
	if e.method == 0 {
		return data, nil
	}
	var out bytes.Buffer
	// Grow only as far as the stored bytes plausibly expand, so that a size
	// that lies costs no more than the data really holds.
	out.Grow(int(min(e.usize, 16*e.size)))
	for i := range e.blockCount() {
		n := binary.LittleEndian.Uint32(e.blocks[4*i:])
		want := min(int64(e.blockSize), e.usize-int64(out.Len()))
		if err := inflate(data[:n], &out, want); err != nil {
			return nil, fmt.Errorf("block %d: %w", i, err)
		}
		data = data[n:]
	}
	return out.Bytes(), nil
}

// matches checks the copy of the entry written before its data, and the
// data's hash, which only that copy holds.
func (e entry) matches(header, data []byte) error {
	h := &reader{b: header}
	h.take(8)
	size, usize, method := h.i64(), h.i64(), h.u32()
	hash := h.take(sha1.Size)
	if size != e.size || usize != e.usize || method != e.method {
		return errors.New("the entry before the data differs from the index")
	}
	if e.method != 0 {
		if n := h.i32(); int(n) != e.blockCount() {
			return errors.New("the entry before the data has other blocks than the index")
		}
		start := e.headerSize()
		for i := range e.blockCount() {
			end := start + int64(binary.LittleEndian.Uint32(e.blocks[4*i:]))
			if h.i64() != start || h.i64() != end {
				return errors.New("the entry before the data has other blocks than the index")
			}
			start = end
		}
	}
	if h.u8()&1 != 0 {
		return errors.New("the entry before the data says it is encrypted")
	}
	if sha1.Sum(data) != [sha1.Size]byte(hash) {
		return errors.New("the data does not match its hash")
	}
	return nil
}

func inflate(src []byte, out *bytes.Buffer, want int64) error {
	z, err := zlib.NewReader(bytes.NewReader(src))
	if err != nil {
		return err
	}
	// Reading to the end is what makes zlib check its checksum.
	got, err := io.Copy(out, io.LimitReader(z, want+1))
	if err != nil {
		return err
	}
	if got != want {
		return fmt.Errorf("the block does not hold %d bytes", want)
	}
	return nil
}

// reader reads little-endian values from b. The first read that runs short
// sets err, and every later read returns zero.
type reader struct {
	b   []byte
	err error
}

var errShort = errors.New("too short")

func (r *reader) take(n int) []byte {
	if r.err != nil {
		return nil
	}
	if n < 0 || n > len(r.b) {
		r.err = errShort
		return nil
	}
	b := r.b[:n:n]
	r.b = r.b[n:]
	return b
}

func (r *reader) u8() byte {
	if b := r.take(1); b != nil {
		return b[0]
	}
	return 0
}

func (r *reader) u32() uint32 {
	if b := r.take(4); b != nil {
		return binary.LittleEndian.Uint32(b)
	}
	return 0
}

func (r *reader) i32() int32 { return int32(r.u32()) }

func (r *reader) i64() int64 {
	if b := r.take(8); b != nil {
		return int64(binary.LittleEndian.Uint64(b))
	}
	return 0
}

func (r *reader) wide(is64 bool) int64 {
	if is64 {
		return r.i64()
	}
	return int64(r.u32())
}

func (r *reader) boolean() bool {
	switch v := r.u32(); v {
	case 0:
		return false
	case 1:
		return true
	default:
		r.fail(fmt.Errorf("%d is not a bool", v))
		return false
	}
}

// count reads a count of items, each at least min bytes long, and refuses
// one the bytes left cannot hold.
func (r *reader) count(min int) int {
	n := r.i32()
	if r.err == nil && (n < 0 || int64(n)*int64(min) > int64(len(r.b))) {
		r.fail(fmt.Errorf("a count of %d overruns the %d bytes left", n, len(r.b)))
		return 0
	}
	return int(n)
}

func (r *reader) fail(err error) {
	if r.err == nil {
		r.err = err
	}
}

// str reads an FString: a length counting the closing NUL, negative when
// the characters are UTF-16.
func (r *reader) str() string {
	n := r.i32()
	switch {
	case n == 0:
		return ""
	case n > 0:
		b := r.take(int(n))
		if b == nil {
			return ""
		}
		if bytes.IndexByte(b, 0) != len(b)-1 {
			r.fail(errors.New("a string is not one NUL-terminated run"))
			return ""
		}
		return latin1(b[:len(b)-1])
	default:
		if int64(n) < -int64(len(r.b)/2) {
			r.fail(errShort)
			return ""
		}
		b := r.take(-2 * int(n))
		if b == nil {
			return ""
		}
		units := make([]uint16, len(b)/2)
		for i := range units {
			units[i] = binary.LittleEndian.Uint16(b[2*i:])
		}
		if slices.Index(units, 0) != len(units)-1 {
			r.fail(errors.New("a string is not one NUL-terminated run"))
			return ""
		}
		return string(utf16.Decode(units[:len(units)-1]))
	}
}

func latin1(b []byte) string {
	if !slices.ContainsFunc(b, func(c byte) bool { return c >= 0x80 }) {
		return string(b)
	}
	runes := make([]rune, len(b))
	for i, c := range b {
		runes[i] = rune(c)
	}
	return string(runes)
}

// entry reads an FPakEntry as FPakEntry::Serialize writes it.
func (r *reader) entry() entry {
	e := entry{offset: r.i64(), size: r.i64(), usize: r.i64(), method: r.u32()}
	r.take(sha1.Size)
	var blocks [][2]int64
	if e.method != 0 {
		for range r.count(blockLen) {
			blocks = append(blocks, [2]int64{r.i64(), r.i64()})
		}
	}
	flags := r.u8()
	e.encrypted = flags&1 != 0
	e.blockSize = r.u32()
	e.blocks = make([]byte, 0, 4*len(blocks))
	start := entryHeaderSize + 4 + blockLen*int64(len(blocks))
	for _, b := range blocks {
		if !e.encrypted && b[0] != start || b[1] < b[0] || b[1]-b[0] > 1<<32-1 {
			r.fail(errors.New("compression blocks do not follow each other"))
			return entry{}
		}
		e.blocks = binary.LittleEndian.AppendUint32(e.blocks, uint32(b[1]-b[0]))
		start = b[1]
	}
	if flags&2 != 0 {
		r.fail(errors.New("deleted records are not supported"))
	}
	return e
}
