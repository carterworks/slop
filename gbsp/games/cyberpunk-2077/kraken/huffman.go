package kraken

import "math/bits"

// codePrefixStart is where each code length's symbols start in the 1280-entry
// symbol table that canonical code construction fills.
var codePrefixStart = [12]int{0x0, 0x0, 0x2, 0x6, 0xe, 0x1e, 0x3e, 0x7e, 0xfe, 0x1fe, 0x2fe, 0x3fe}

type huffTable struct {
	syms   [1280]byte
	prefix [12]int
}

func (t *huffTable) add(sym, codeLen int) {
	t.syms[t.prefix[codeLen]] = byte(sym)
	t.prefix[codeLen]++
}

// huffLUT maps the next 11 bits of a stream, least significant first, to the
// code length and symbol they start with.
type huffLUT struct {
	length [2048]uint8
	symbol [2048]uint8
}

// decodeHuffman decodes a Huffman array split into three (kind 1) or six
// (kind 2) interleaved streams.
func decodeHuffman(src, out []byte, kind int) error {
	br := newBitReader(src, 0, len(src))
	t := huffTable{prefix: codePrefixStart}
	var numSyms int
	var err error
	switch {
	case !br.bit():
		numSyms, err = readCodeLengthsOld(br, &t)
	case !br.bit():
		numSyms, err = readCodeLengthsNew(br, &t)
	default:
		err = corrupt("Huffman table type")
	}
	if err != nil {
		return err
	}
	pos := br.pos()
	if numSyms == 1 {
		// ooz rejects a one-symbol table by miscounting the bytes it used;
		// oozextract fills the array with that symbol, which is what the
		// table means.
		fill(out, t.syms[0])
		return nil
	}
	lut, err := makeLUT(&t)
	if err != nil {
		return err
	}

	if kind == 1 {
		if pos+3 > len(src) {
			return corrupt("truncated Huffman streams")
		}
		mid := pos + 2 + int(le16(src, pos))
		return decodeHuffStreams(lut, src, pos+2, mid, len(src), out)
	}
	if pos+6 > len(src) {
		return corrupt("truncated Huffman streams")
	}
	half := (len(out) + 1) >> 1
	splitMid := int(le32(src, pos) & 0xffffff)
	pos += 3
	if splitMid > len(src)-pos {
		return corrupt("Huffman stream split")
	}
	mid := pos + splitMid
	splitLeft := int(le16(src, pos))
	pos += 2
	if mid-pos < splitLeft+2 || len(src)-mid < 3 {
		return corrupt("Huffman stream split")
	}
	splitRight := int(le16(src, mid))
	if len(src)-(mid+2) < splitRight+2 {
		return corrupt("Huffman stream split")
	}
	if err := decodeHuffStreams(lut, src, pos, pos+splitLeft, mid, out[:half]); err != nil {
		return err
	}
	return decodeHuffStreams(lut, src, mid+2, mid+2+splitRight, len(src), out[half:])
}

// decodeHuffStreams fills out from three streams over src: one forwards from
// s to m, one forwards from m, and one backwards from e to meet it.
func decodeHuffStreams(lut *huffLUT, src []byte, s, m, e int, out []byte) error {
	midStart, srcEnd := m, e
	var sBits, mBits, eBits uint32
	var sPos, mPos, ePos int
	d, dEnd := 0, len(out)
	if s > m {
		return corrupt("Huffman stream split")
	}

	next := func(b *uint32, pos *int) byte {
		k := *b & 0x7ff
		n := lut.length[k]
		*b >>= n
		*pos -= int(n)
		return lut.symbol[k]
	}

	if srcEnd-m >= 4 && dEnd-d >= 6 {
		dEnd -= 5
		e -= 4
		for d < dEnd && s <= m && m <= e {
			sBits |= le32(src, s) << uint(sPos)
			s += (31 - sPos) >> 3
			eBits |= be32(src, e) << uint(ePos)
			e -= (31 - ePos) >> 3
			mBits |= le32(src, m) << uint(mPos)
			m += (31 - mPos) >> 3
			sPos |= 24
			ePos |= 24
			mPos |= 24

			out[d] = next(&sBits, &sPos)
			out[d+1] = next(&eBits, &ePos)
			out[d+2] = next(&mBits, &mPos)
			out[d+3] = next(&sBits, &sPos)
			out[d+4] = next(&eBits, &ePos)
			out[d+5] = next(&mBits, &mPos)
			d += 6
		}
		dEnd += 5

		s -= sPos >> 3
		sPos &= 7
		e += 4 + ePos>>3
		ePos &= 7
		m -= mPos >> 3
		mPos &= 7
	}

	for d < dEnd {
		if m-s <= 1 {
			if m-s == 1 {
				sBits |= uint32(at(src, s)) << uint(sPos)
			}
		} else {
			sBits |= le16(src, s) << uint(sPos)
		}
		out[d] = next(&sBits, &sPos)
		d++
		s += (7 - sPos) >> 3
		sPos &= 7

		if d < dEnd {
			if e-m <= 1 {
				if e-m == 1 {
					eBits |= uint32(at(src, m)) << uint(ePos)
					mBits |= uint32(at(src, m)) << uint(mPos)
				}
			} else {
				v := le16(src, e-2)
				eBits |= ((v>>8 | v<<8) & 0xffff) << uint(ePos)
				mBits |= le16(src, m) << uint(mPos)
			}
			out[d] = next(&eBits, &ePos)
			d++
			e -= (7 - ePos) >> 3
			ePos &= 7
			if d < dEnd {
				out[d] = next(&mBits, &mPos)
				d++
				m += (7 - mPos) >> 3
				mPos &= 7
			}
		}
		if s > m || m > e {
			return corrupt("Huffman streams overlap")
		}
	}
	if s != midStart || e != m {
		return corrupt("Huffman streams do not meet")
	}
	return nil
}

func readCodeLengthsOld(br *bitReader, t *huffTable) (int, error) {
	if !br.bit() {
		return readSparseCodeLengths(br, t)
	}
	sym, numSymbols := 0, 0
	avgBitsX4 := 32
	forced := br.read(2)
	minBits := uint32(1) << (31 - (20 >> uint(forced)))
	skipZeros := br.refillBit()
	for sym != 256 {
		if !skipZeros {
			if br.bits&0xff000000 == 0 {
				return 0, corrupt("Huffman zero run")
			}
			sym += br.read(2*(br.leadingZeros()+1)) - 2 + 1
			if sym >= 256 {
				break
			}
		}
		skipZeros = false
		br.refill()
		if br.bits&0xff000000 == 0 {
			return 0, corrupt("Huffman symbol run")
		}
		n := br.read(2*(br.leadingZeros()+1)) - 2 + 1
		if sym+n > 256 {
			return 0, corrupt("Huffman symbol run")
		}
		br.refill()
		numSymbols += n
		for ; n > 0; n-- {
			if br.bits < minBits {
				return 0, corrupt("Huffman code length")
			}
			lz := br.leadingZeros()
			v := br.read(lz+forced+1) + (lz-1)<<uint(forced)
			codeLen := (-(v & 1) ^ v>>1) + (avgBitsX4+2)>>2
			if codeLen < 1 || codeLen > 11 {
				return 0, corrupt("Huffman code length")
			}
			avgBitsX4 = codeLen + (3*avgBitsX4+2)>>2
			br.refill()
			t.add(sym, codeLen)
			sym++
		}
	}
	if sym != 256 || numSymbols < 2 {
		return 0, corrupt("Huffman symbol count")
	}
	return numSymbols, nil
}

func readSparseCodeLengths(br *bitReader, t *huffTable) (int, error) {
	numSymbols := br.read(8)
	if numSymbols == 0 {
		return 0, corrupt("empty Huffman table")
	}
	if numSymbols == 1 {
		t.syms[0] = byte(br.read(8))
		return 1, nil
	}
	codeLenBits := br.read(3)
	if codeLenBits > 4 {
		return 0, corrupt("Huffman code length width")
	}
	for range numSymbols {
		br.refill()
		sym := br.read(8)
		codeLen := br.readZero(codeLenBits) + 1
		if codeLen > 11 {
			return 0, corrupt("Huffman code length")
		}
		t.add(sym, codeLen)
	}
	return numSymbols, nil
}

func readCodeLengthsNew(br *bitReader, t *huffTable) (int, error) {
	forced := br.read(2)
	numSymbols := br.read(8) + 1
	fluff := br.fluff(numSymbols)

	var codeLen [512 + 16]byte
	br2 := riceReaderAt(br)
	if err := br2.lengths(codeLen[:numSymbols+fluff]); err != nil {
		return 0, err
	}
	if err := br2.lowBits(codeLen[:numSymbols], forced); err != nil {
		return 0, err
	}
	br2.resume(br)

	runningSum := uint32(0x1e)
	for i := range numSymbols {
		v := int32(codeLen[i])
		v = -(v & 1) ^ v>>1
		codeLen[i] = byte(v + int32(runningSum>>2) + 1)
		if codeLen[i] < 1 || codeLen[i] > 11 {
			return 0, corrupt("Huffman code length")
		}
		runningSum += uint32(v)
	}

	ranges, err := convertToRanges(br, numSymbols, fluff, codeLen[numSymbols:])
	if err != nil {
		return 0, err
	}
	cl := codeLen[:numSymbols]
	for _, r := range ranges {
		for sym := r.symbol; sym < r.symbol+r.num; sym++ {
			t.add(sym, int(cl[0]))
			cl = cl[1:]
		}
	}
	return numSymbols, nil
}

type symbolRange struct{ symbol, num int }

// convertToRanges reads which runs of byte values a sparse table's symbols
// cover; symLen holds the bit widths of the run lengths and gaps.
func convertToRanges(br *bitReader, numSymbols, p int, symLen []byte) ([]symbolRange, error) {
	symIdx, k := 0, 0
	if p&1 != 0 {
		br.refill()
		v := int(symLen[k])
		k++
		if v >= 8 {
			return nil, corrupt("symbol range")
		}
		symIdx = br.read(v+1) + 1<<uint(v+1) - 1
	}
	used := 0
	ranges := make([]symbolRange, 0, p>>1+1)
	for range p >> 1 {
		br.refill()
		v := int(symLen[k])
		if v >= 9 {
			return nil, corrupt("symbol range")
		}
		num := br.readZero(v) + 1<<uint(v)
		v = int(symLen[k+1])
		if v >= 8 {
			return nil, corrupt("symbol range")
		}
		space := br.read(v+1) + 1<<uint(v+1) - 1
		k += 2
		ranges = append(ranges, symbolRange{symIdx, num})
		used += num
		symIdx += num + space
	}
	if symIdx >= 256 || used >= numSymbols || symIdx+numSymbols-used > 256 {
		return nil, corrupt("symbol ranges")
	}
	return append(ranges, symbolRange{symIdx, numSymbols - used}), nil
}

func makeLUT(t *huffTable) (*huffLUT, error) {
	var length, symbol [2048]byte
	slot := 0
	for i := 1; i < 11; i++ {
		start := codePrefixStart[i]
		count := t.prefix[i] - start
		if count == 0 {
			continue
		}
		step := 1 << (11 - i)
		if slot+count*step > 2048 {
			return nil, corrupt("oversubscribed Huffman code")
		}
		fill(length[slot:slot+count*step], byte(i))
		for j := range count {
			fill(symbol[slot+j*step:slot+(j+1)*step], t.syms[start+j])
		}
		slot += count * step
	}
	if count := t.prefix[11] - codePrefixStart[11]; count != 0 {
		if slot+count > 2048 {
			return nil, corrupt("oversubscribed Huffman code")
		}
		fill(length[slot:slot+count], 11)
		copy(symbol[slot:], t.syms[codePrefixStart[11]:t.prefix[11]])
		slot += count
	}
	if slot != 2048 {
		return nil, corrupt("incomplete Huffman code")
	}

	// The streams are read least significant bit first, so index the table
	// by the bit-reversed code.
	lut := new(huffLUT)
	for i := range 2048 {
		r := bits.Reverse16(uint16(i)) >> 5
		lut.length[i] = length[r]
		lut.symbol[i] = symbol[r]
	}
	return lut, nil
}
