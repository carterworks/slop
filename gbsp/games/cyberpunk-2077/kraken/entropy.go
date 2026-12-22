package kraken

import (
	"math"
	"math/bits"
)

// decodeBytes decodes the entropy-coded array at the start of src, which may
// expand to at most limit bytes, and returns it with the number of source
// bytes it used. The array is written to into when into is non-nil; otherwise
// a stored array is returned in place and any other is decoded into a new slice.
func decodeBytes(src []byte, limit int, into []byte) ([]byte, int, error) {
	if len(src) < 2 {
		return nil, 0, corrupt("truncated entropy header")
	}
	kind := src[0] >> 4 & 7
	if kind == 0 {
		size, header, err := storedHeader(src, limit)
		if err != nil {
			return nil, 0, err
		}
		stored := src[header : header+size]
		if into != nil {
			stored = into[:copy(into, stored)]
		}
		return stored, header + size, nil
	}

	srcSize, dstSize, header, err := entropyHeader(src)
	if err != nil {
		return nil, 0, err
	}
	if len(src)-header < srcSize || dstSize > limit {
		return nil, 0, corrupt("entropy array size")
	}
	out := into
	if out == nil {
		out = make([]byte, dstSize)
	}
	out = out[:dstSize]
	body := src[header : header+srcSize]
	switch kind {
	case 1:
		err = decodeTans(body, out)
	case 2, 4:
		err = decodeHuffman(body, out, int(kind>>1))
	case 3:
		err = decodeRLE(body, out)
	case 5:
		err = decodeRecursive(body, out)
	default:
		err = corrupt("entropy array type")
	}
	if err != nil {
		return nil, 0, err
	}
	return out, header + srcSize, nil
}

func storedHeader(src []byte, limit int) (size, header int, err error) {
	if src[0] >= 0x80 {
		size, header = (int(src[0])<<8|int(src[1]))&0xfff, 2
	} else {
		if len(src) < 3 {
			return 0, 0, corrupt("truncated entropy header")
		}
		size, header = int(src[0])<<16|int(src[1])<<8|int(src[2]), 3
		if size&^0x3ffff != 0 {
			return 0, 0, corrupt("reserved bits in stored array header")
		}
	}
	if size > limit || len(src)-header < size {
		return 0, 0, corrupt("stored array size")
	}
	return size, header, nil
}

// entropyHeader parses the sizes in front of a non-stored entropy array.
func entropyHeader(src []byte) (srcSize, dstSize, header int, err error) {
	if src[0] >= 0x80 {
		if len(src) < 3 {
			return 0, 0, 0, corrupt("truncated entropy header")
		}
		v := int(src[0])<<16 | int(src[1])<<8 | int(src[2])
		srcSize = v & 0x3ff
		return srcSize, srcSize + v>>10&0x3ff + 1, 3, nil
	}
	if len(src) < 5 {
		return 0, 0, 0, corrupt("truncated entropy header")
	}
	v := int(be32(src, 1))
	srcSize = v & 0x3ffff
	dstSize = (v>>18|int(src[0])<<14)&0x3ffff + 1
	if srcSize >= dstSize {
		return 0, 0, 0, corrupt("entropy array larger than its output")
	}
	return srcSize, dstSize, 5, nil
}

// arraySize returns how many bytes the entropy array at the start of src
// expands to, without decoding it.
func arraySize(src []byte, limit int) (int, error) {
	if len(src) < 2 {
		return 0, corrupt("truncated entropy header")
	}
	switch src[0] >> 4 & 7 {
	case 0:
		size, _, err := storedHeader(src, limit)
		return size, err
	case 6, 7:
		return 0, corrupt("entropy array type")
	}
	srcSize, dstSize, header, err := entropyHeader(src)
	if err != nil {
		return 0, err
	}
	if len(src)-header < srcSize || dstSize > limit {
		return 0, corrupt("entropy array size")
	}
	return dstSize, nil
}

func fill(b []byte, v byte) {
	for i := range b {
		b[i] = v
	}
}

func decodeRLE(src, out []byte) error {
	if len(src) <= 1 {
		if len(src) != 1 {
			return corrupt("empty RLE array")
		}
		fill(out, src[0])
		return nil
	}
	cmd := src[1:]
	if src[0] != 0 {
		// The commands start with an entropy-coded prefix.
		prefix, used, err := decodeBytes(src, math.MaxInt, nil)
		if err != nil {
			return err
		}
		cmd = append(prefix[:len(prefix):len(prefix)], src[used:]...)
	}

	// Commands are read backwards from the end; the bytes they copy are read
	// forwards from the start.
	p, e, d := 0, len(cmd), 0
	var rle byte
	for p < e {
		c := uint32(cmd[e-1])
		var copyLen, rleLen int
		switch {
		case c-1 >= 0x2f:
			e--
			copyLen, rleLen = int(^c&0xf), int(c>>4)
		case c >= 0x10:
			v := le16(cmd, e-2) - 4096
			e -= 2
			copyLen, rleLen = int(v&0x3f), int(v>>6)
		case c == 1:
			rle = cmd[p]
			p++
			e--
			continue
		case c >= 9:
			rleLen = int((le16(cmd, e-2) - 0x8ff) * 128)
			e -= 2
		default:
			copyLen = int((le16(cmd, e-2) - 511) * 64)
			e -= 2
		}
		if len(out)-d < copyLen+rleLen || e-p < copyLen {
			return corrupt("RLE command overruns its buffers")
		}
		d += copy(out[d:], cmd[p:p+copyLen])
		p += copyLen
		fill(out[d:d+rleLen], rle)
		d += rleLen
	}
	if p != e || d != len(out) {
		return corrupt("RLE commands disagree with the array size")
	}
	return nil
}

// decodeRecursive decodes an array split into several entropy arrays.
func decodeRecursive(src, out []byte) error {
	if len(src) < 6 {
		return corrupt("truncated recursive array")
	}
	n := int(src[0] & 0x7f)
	if n < 2 {
		return corrupt("recursive array with fewer than two parts")
	}
	if src[0]&0x80 != 0 {
		return decodeMultiArray(src, out)
	}
	pos, d := 1, 0
	for range n {
		got, used, err := decodeBytes(src[pos:], len(out)-d, out[d:])
		if err != nil {
			return err
		}
		d += len(got)
		pos += used
	}
	if d != len(out) || pos != len(src) {
		return corrupt("recursive array sizes")
	}
	return nil
}

// decodeMultiArray decodes an array interleaved from several entropy arrays:
// a list of (source array, length) intervals says which bytes come from where.
func decodeMultiArray(src, out []byte) error {
	if len(src) < 4 {
		return corrupt("truncated multi-array")
	}
	numArrays := int(src[0])
	pos := 1
	if numArrays&0x80 == 0 {
		return corrupt("multi-array header")
	}
	numArrays &= 0x3f

	if numArrays == 0 {
		got, used, err := decodeBytes(src[pos:], len(out), out)
		if err != nil {
			return err
		}
		if len(got) != len(out) || pos+used != len(src) {
			return corrupt("multi-array sizes")
		}
		return nil
	}

	arrays := make([][]byte, numArrays)
	total := 0
	for i := range arrays {
		got, used, err := decodeBytes(src[pos:], math.MaxInt, nil)
		if err != nil {
			return err
		}
		arrays[i] = got
		total += len(got)
		pos += used
	}
	if total != len(out) {
		return corrupt("multi-array sizes")
	}

	if len(src)-pos < 3 {
		return corrupt("truncated multi-array")
	}
	q := int(le16(src, pos))
	pos += 2
	numIndexes, err := arraySize(src[pos:], total)
	if err != nil {
		return err
	}
	numLens := numIndexes - 1
	if numLens < 1 {
		return corrupt("multi-array without intervals")
	}

	var indexes, lenLog2 []byte
	if q&0x8000 != 0 {
		packed, used, err := decodeBytes(src[pos:], numIndexes, nil)
		if err != nil {
			return err
		}
		if len(packed) != numIndexes {
			return corrupt("multi-array index count")
		}
		pos += used
		indexes, lenLog2 = make([]byte, numIndexes), make([]byte, numIndexes)
		for i, t := range packed {
			lenLog2[i], indexes[i] = t>>4, t&0xf
		}
		numLens = numIndexes
	} else {
		var used int
		if indexes, used, err = decodeBytes(src[pos:], numIndexes, nil); err != nil {
			return err
		}
		if len(indexes) != numIndexes {
			return corrupt("multi-array index count")
		}
		pos += used
		if lenLog2, used, err = decodeBytes(src[pos:], numLens, nil); err != nil {
			return err
		}
		if len(lenLog2) != numLens {
			return corrupt("multi-array length count")
		}
		pos += used
		for _, v := range lenLog2 {
			if v > 16 {
				return corrupt("multi-array length width")
			}
		}
	}

	varbitsLen := q & 0x3fff
	if len(src)-pos < varbitsLen {
		return corrupt("truncated multi-array lengths")
	}
	lens := readIntervalLengths(src, pos, pos+varbitsLen, lenLog2[:numLens])

	if indexes[numIndexes-1] != 0 {
		return corrupt("multi-array index list is not terminated")
	}
	indi, leni, d := 0, 0, 0
	for {
		source := int(indexes[indi])
		indi++
		if source == 0 {
			break
		}
		if source > numArrays || leni >= numLens {
			return corrupt("multi-array interval")
		}
		n := int(lens[leni])
		leni++
		from := arrays[source-1]
		if n > len(from) || n > len(out)-d {
			return corrupt("multi-array interval length")
		}
		d += copy(out[d:], from[:n])
		arrays[source-1] = from[n:]
	}
	if q&0x8000 != 0 {
		leni++
	}
	if indi != numIndexes || leni != numLens {
		return corrupt("multi-array interval count")
	}
	for _, a := range arrays {
		if len(a) != 0 {
			return corrupt("multi-array data left over")
		}
	}
	if pos+varbitsLen != len(src) {
		return corrupt("multi-array size")
	}
	return nil
}

// readIntervalLengths reads one variable-width value per entry of widths,
// alternately from the front of src[start:end] and backwards from its end.
func readIntervalLengths(src []byte, start, end int, widths []byte) []uint32 {
	lens := make([]uint32, len(widths))
	f, b := start, end
	var bitsF, bitsB uint32
	bitposF, bitposB := 24, 24
	i := 0
	for ; i+2 <= len(widths); i += 2 {
		bitsF |= be32(src, f) >> uint(24-bitposF)
		f += (bitposF + 7) >> 3
		bitsB |= le32(src, b-4) >> uint(24-bitposB)
		b -= (bitposB + 7) >> 3

		nf, nb := int(widths[i]), int(widths[i+1])
		bitsF = bits.RotateLeft32(bitsF|1, nf)
		bitposF += nf - 8*((bitposF+7)>>3)
		bitsB = bits.RotateLeft32(bitsB|1, nb)
		bitposB += nb - 8*((bitposB+7)>>3)

		lens[i] = bitsF & lowMask(nf)
		bitsF &^= lowMask(nf)
		lens[i+1] = bitsB & lowMask(nb)
		bitsB &^= lowMask(nb)
	}
	if i < len(widths) {
		bitsF |= be32(src, f) >> uint(24-bitposF)
		nf := int(widths[i])
		bitsF = bits.RotateLeft32(bitsF|1, nf)
		lens[i] = bitsF & lowMask(nf)
	}
	return lens
}

// lowMask keeps an n-bit value together with the 1 bit that the |1 before
// each rotation places above it.
func lowMask(n int) uint32 { return uint32(2)<<uint(n) - 1 }
