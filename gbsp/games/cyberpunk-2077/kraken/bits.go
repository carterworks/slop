package kraken

import "math/bits"

// at returns b[i], or 0 outside b. The bitstream readers fetch whole words
// that may overhang their stream; the overhanging bits are never consumed by
// valid data, so zeros stand in for whatever ooz happens to read there.
func at(b []byte, i int) byte {
	if uint(i) < uint(len(b)) {
		return b[i]
	}
	return 0
}

func le16(b []byte, i int) uint32 { return uint32(at(b, i)) | uint32(at(b, i+1))<<8 }

func le32(b []byte, i int) uint32 { return le16(b, i) | le16(b, i+2)<<16 }

func be32(b []byte, i int) uint32 {
	return uint32(at(b, i))<<24 | uint32(at(b, i+1))<<16 | uint32(at(b, i+2))<<8 | uint32(at(b, i+3))
}

// bitReader reads bits MSB first, forwards from p up to end or, for the
// backwards readers, backwards from p down to end.
type bitReader struct {
	buf    []byte
	p, end int
	bits   uint32
	// bitpos is where the next byte lands in bits, counted from the top.
	bitpos   int
	backward bool
}

func newBitReader(buf []byte, p, end int) *bitReader {
	br := &bitReader{buf: buf, p: p, end: end, bitpos: 24}
	br.refill()
	return br
}

func newBackwardBitReader(buf []byte, p, end int) *bitReader {
	br := &bitReader{buf: buf, p: p, end: end, bitpos: 24, backward: true}
	br.refillBackwards()
	return br
}

// refill tops bits up to at least 24 bits.
func (br *bitReader) refill() {
	for br.bitpos > 0 {
		if br.p < br.end {
			br.bits |= uint32(at(br.buf, br.p)) << uint(br.bitpos)
		}
		br.bitpos -= 8
		br.p++
	}
}

func (br *bitReader) refillBackwards() {
	for br.bitpos > 0 {
		br.p--
		if br.p >= br.end {
			br.bits |= uint32(at(br.buf, br.p)) << uint(br.bitpos)
		}
		br.bitpos -= 8
	}
}

func (br *bitReader) fill() {
	if br.backward {
		br.refillBackwards()
	} else {
		br.refill()
	}
}

// pos returns the first byte not yet consumed by a forward reader.
func (br *bitReader) pos() int { return br.p - (24-br.bitpos)/8 }

func (br *bitReader) bit() bool {
	r := br.bits >> 31
	br.bits <<= 1
	br.bitpos++
	return r != 0
}

func (br *bitReader) refillBit() bool {
	br.refill()
	return br.bit()
}

// read takes n bits, 1 <= n <= 24, without refilling.
func (br *bitReader) read(n int) int {
	r := br.bits >> (32 - uint(n))
	br.bits <<= uint(n)
	br.bitpos += n
	return int(r)
}

// readZero is read for 0 <= n <= 24.
func (br *bitReader) readZero(n int) int {
	r := br.bits >> 1 >> (31 - uint(n))
	br.bits <<= uint(n)
	br.bitpos += n
	return int(r)
}

func (br *bitReader) leadingZeros() int { return bits.LeadingZeros32(br.bits) }

func (br *bitReader) readMoreThan24(n int) uint32 {
	var r uint32
	if n <= 24 {
		r = uint32(br.readZero(n))
	} else {
		r = uint32(br.read(24)) << uint(n-24)
		br.fill()
		r += uint32(br.read(n - 24))
	}
	br.fill()
	return r
}

// distance reads an LZ offset whose shape is given by the packed code v.
func (br *bitReader) distance(v uint32) uint32 {
	var r uint32
	if v < 0xf0 {
		n := v>>4 + 4
		w := bits.RotateLeft32(br.bits|1, int(n))
		br.bitpos += int(n)
		m := uint32(2)<<n - 1
		br.bits = w &^ m
		r = (w&m)<<4 + v&0xf - 248
	} else {
		n := v - 0xf0 + 4
		w := bits.RotateLeft32(br.bits|1, int(n))
		br.bitpos += int(n)
		m := uint32(2)<<n - 1
		br.bits = w &^ m
		r = 8322816 + (w&m)<<12
		br.fill()
		r += br.bits >> 20
		br.bitpos += 12
		br.bits <<= 12
	}
	br.fill()
	return r
}

// length reads an Elias-gamma style long length.
func (br *bitReader) length() (uint32, bool) {
	n := br.leadingZeros()
	if n > 12 {
		return 0, false
	}
	br.bitpos += n
	br.bits <<= uint(n)
	br.fill()
	n += 7
	br.bitpos += n
	r := br.bits>>(32-uint(n)) - 64
	br.bits <<= uint(n)
	br.fill()
	return r, true
}

// fluff reads how many range entries follow a sparse code-length table.
func (br *bitReader) fluff(numSymbols int) int {
	if numSymbols == 256 {
		return 0
	}
	x := min(257-numSymbols, numSymbols) * 2
	y := uint(bits.Len32(uint32(x - 1)))
	v := br.bits >> (32 - y)
	z := uint32(1)<<y - uint32(x)
	if v>>1 >= z {
		br.bits <<= y
		br.bitpos += int(y)
		return int(v - z)
	}
	br.bits <<= y - 1
	br.bitpos += int(y - 1)
	return int(v >> 1)
}

// riceReader reads the Golomb-Rice coded parts of code-length tables.
type riceReader struct {
	buf    []byte
	p, end int
	bitpos int
}

// riceReaderAt starts a riceReader where br has read up to.
func riceReaderAt(br *bitReader) *riceReader {
	return &riceReader{
		buf:    br.buf,
		p:      br.p - (24-br.bitpos+7)>>3,
		end:    br.end,
		bitpos: (br.bitpos - 24) & 7,
	}
}

// resume hands the position back to br.
func (r *riceReader) resume(br *bitReader) {
	br.bitpos = 24
	br.p = r.p
	br.bits = 0
	br.refill()
	br.bits <<= uint(r.bitpos)
	br.bitpos += r.bitpos
}

// lengths reads the unary quotients of len(dst) values.
func (r *riceReader) lengths(dst []byte) error {
	p := r.p
	if p >= r.end {
		return corrupt("truncated Golomb-Rice lengths")
	}
	count := -r.bitpos
	v := uint32(at(r.buf, p)) & (255 >> uint(r.bitpos))
	p++
	i := 0
	for {
		if v == 0 {
			count += 8
		} else {
			// Each table entry decodes every value that ends in this byte at
			// once, one per output byte; the carry from count can run into
			// the bytes above, as it does in ooz.
			x := riceCodeBits2Value[v]
			putClipped(dst, i, uint64(uint32(count)+x&0x0f0f0f0f)|uint64(x>>4&0x0f0f0f0f)<<32)
			i += bits.OnesCount32(v)
			if i >= len(dst) {
				break
			}
			count = int(x >> 28)
		}
		if p >= r.end {
			return corrupt("truncated Golomb-Rice lengths")
		}
		v = uint32(at(r.buf, p))
		p++
	}
	// The last byte may hold the starts of values past the end; give back
	// their bits.
	for n := i - len(dst); n > 0; n-- {
		v &= v - 1
	}
	r.bitpos = 0
	if v&1 == 0 {
		p--
		r.bitpos = 8 - bits.TrailingZeros32(v)
	}
	r.p = p
	return nil
}

// lowBits appends n low bits to each of the values in dst.
func (r *riceReader) lowBits(dst []byte, n int) error {
	if n == 0 {
		return nil
	}
	bitsRequired := r.bitpos + n*len(dst)
	if (bitsRequired+7)>>3 > r.end-r.p {
		return corrupt("truncated Golomb-Rice bits")
	}
	p, bitpos := r.p, r.bitpos
	r.p += bitsRequired >> 3
	r.bitpos = bitsRequired & 7

	for d := 0; d < len(dst); d += 8 {
		// Spread the next 8*n bits so that each byte of v gets n of them.
		var v uint64
		switch n {
		case 1:
			v = uint64(be32(r.buf, p)>>uint(24-bitpos)) & 0xff
			v = (v | v<<28) & 0xf0000000f
			v = (v | v<<14) & 0x3000300030003
			v = (v | v<<7) & 0x0101010101010101
		case 2:
			v = uint64(be32(r.buf, p)>>uint(16-bitpos)) & 0xffff
			v = (v | v<<24) & 0xff000000ff
			v = (v | v<<12) & 0xf000f000f000f
			v = (v | v<<6) & 0x0303030303030303
		case 3:
			v = uint64(be32(r.buf, p)>>uint(8-bitpos)) & 0xffffff
			v = (v | v<<20) & 0xfff00000fff
			v = (v | v<<10) & 0x3f003f003f003f
			v = (v | v<<5) & 0x0707070707070707
		default:
			return corrupt("Golomb-Rice bit count")
		}
		p += n
		putClipped(dst, d, getClipped(dst, d)<<uint(n)+bits.ReverseBytes64(v))
	}
	return nil
}

// getClipped and putClipped load and store a little-endian uint64 at b[i:],
// dropping the bytes that fall past the end of b.
func getClipped(b []byte, i int) uint64 {
	var v uint64
	for j := 7; j >= 0; j-- {
		v = v<<8 | uint64(at(b, i+j))
	}
	return v
}

func putClipped(b []byte, i int, v uint64) {
	for j := range 8 {
		if i+j < len(b) {
			b[i+j] = byte(v >> (8 * j))
		}
	}
}

var riceCodeBits2Value = [256]uint32{
	0x80000000, 0x00000007, 0x10000006, 0x00000006, 0x20000005, 0x00000105, 0x10000005, 0x00000005,
	0x30000004, 0x00000204, 0x10000104, 0x00000104, 0x20000004, 0x00010004, 0x10000004, 0x00000004,
	0x40000003, 0x00000303, 0x10000203, 0x00000203, 0x20000103, 0x00010103, 0x10000103, 0x00000103,
	0x30000003, 0x00020003, 0x10010003, 0x00010003, 0x20000003, 0x01000003, 0x10000003, 0x00000003,
	0x50000002, 0x00000402, 0x10000302, 0x00000302, 0x20000202, 0x00010202, 0x10000202, 0x00000202,
	0x30000102, 0x00020102, 0x10010102, 0x00010102, 0x20000102, 0x01000102, 0x10000102, 0x00000102,
	0x40000002, 0x00030002, 0x10020002, 0x00020002, 0x20010002, 0x01010002, 0x10010002, 0x00010002,
	0x30000002, 0x02000002, 0x11000002, 0x01000002, 0x20000002, 0x00000012, 0x10000002, 0x00000002,
	0x60000001, 0x00000501, 0x10000401, 0x00000401, 0x20000301, 0x00010301, 0x10000301, 0x00000301,
	0x30000201, 0x00020201, 0x10010201, 0x00010201, 0x20000201, 0x01000201, 0x10000201, 0x00000201,
	0x40000101, 0x00030101, 0x10020101, 0x00020101, 0x20010101, 0x01010101, 0x10010101, 0x00010101,
	0x30000101, 0x02000101, 0x11000101, 0x01000101, 0x20000101, 0x00000111, 0x10000101, 0x00000101,
	0x50000001, 0x00040001, 0x10030001, 0x00030001, 0x20020001, 0x01020001, 0x10020001, 0x00020001,
	0x30010001, 0x02010001, 0x11010001, 0x01010001, 0x20010001, 0x00010011, 0x10010001, 0x00010001,
	0x40000001, 0x03000001, 0x12000001, 0x02000001, 0x21000001, 0x01000011, 0x11000001, 0x01000001,
	0x30000001, 0x00000021, 0x10000011, 0x00000011, 0x20000001, 0x00001001, 0x10000001, 0x00000001,
	0x70000000, 0x00000600, 0x10000500, 0x00000500, 0x20000400, 0x00010400, 0x10000400, 0x00000400,
	0x30000300, 0x00020300, 0x10010300, 0x00010300, 0x20000300, 0x01000300, 0x10000300, 0x00000300,
	0x40000200, 0x00030200, 0x10020200, 0x00020200, 0x20010200, 0x01010200, 0x10010200, 0x00010200,
	0x30000200, 0x02000200, 0x11000200, 0x01000200, 0x20000200, 0x00000210, 0x10000200, 0x00000200,
	0x50000100, 0x00040100, 0x10030100, 0x00030100, 0x20020100, 0x01020100, 0x10020100, 0x00020100,
	0x30010100, 0x02010100, 0x11010100, 0x01010100, 0x20010100, 0x00010110, 0x10010100, 0x00010100,
	0x40000100, 0x03000100, 0x12000100, 0x02000100, 0x21000100, 0x01000110, 0x11000100, 0x01000100,
	0x30000100, 0x00000120, 0x10000110, 0x00000110, 0x20000100, 0x00001100, 0x10000100, 0x00000100,
	0x60000000, 0x00050000, 0x10040000, 0x00040000, 0x20030000, 0x01030000, 0x10030000, 0x00030000,
	0x30020000, 0x02020000, 0x11020000, 0x01020000, 0x20020000, 0x00020010, 0x10020000, 0x00020000,
	0x40010000, 0x03010000, 0x12010000, 0x02010000, 0x21010000, 0x01010010, 0x11010000, 0x01010000,
	0x30010000, 0x00010020, 0x10010010, 0x00010010, 0x20010000, 0x00011000, 0x10010000, 0x00010000,
	0x50000000, 0x04000000, 0x13000000, 0x03000000, 0x22000000, 0x02000010, 0x12000000, 0x02000000,
	0x31000000, 0x01000020, 0x11000010, 0x01000010, 0x21000000, 0x01001000, 0x11000000, 0x01000000,
	0x40000000, 0x00000030, 0x10000020, 0x00000020, 0x20000010, 0x00001010, 0x10000010, 0x00000010,
	0x30000000, 0x00002000, 0x10001000, 0x00001000, 0x20000000, 0x00100000, 0x10000000, 0x00000000,
}
