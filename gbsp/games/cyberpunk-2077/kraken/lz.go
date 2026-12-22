package kraken

import "fmt"

// decodeLZ decodes one LZ-coded chunk from src into out[dst:dst+count]. The
// whole of out before dst is history that matches may copy from.
func decodeLZ(src, out []byte, dst, count, mode int) error {
	if mode > 1 {
		return corrupt(fmt.Sprintf("LZ mode %d", mode))
	}
	if len(src) < 13 {
		return corrupt("truncated LZ chunk")
	}
	end := dst + count
	s := 0
	if dst == 0 {
		// The stream opens with 8 literal bytes that the LZ commands treat as
		// history, so the first match can already refer back to them.
		copy(out[:8], src)
		dst, s = 8, 8
	}
	if src[s]&0x80 != 0 {
		return corrupt("LZ chunk with excess bytes")
	}

	lit, used, err := decodeBytes(src[s:], count, nil)
	if err != nil {
		return err
	}
	s += used
	cmd, used, err := decodeBytes(src[s:], count, nil)
	if err != nil {
		return err
	}
	s += used
	if len(src)-s < 3 {
		return corrupt("truncated LZ chunk")
	}

	// A set top bit selects offsets coded as a scaled high part plus a low
	// byte from a second array.
	scale := 0
	if src[s]&0x80 != 0 {
		scale = int(src[s]) - 127
		s++
	}
	packedOffs, used, err := decodeBytes(src[s:], len(cmd), nil)
	if err != nil {
		return err
	}
	s += used
	var lowOffs []byte
	if scale > 1 {
		if lowOffs, used, err = decodeBytes(src[s:], len(packedOffs), nil); err != nil {
			return err
		}
		if len(lowOffs) != len(packedOffs) {
			return corrupt("LZ low offset count")
		}
		s += used
	}
	packedLens, used, err := decodeBytes(src[s:], count>>2, nil)
	if err != nil {
		return err
	}
	s += used

	offs, lens, err := unpackOffsets(src[s:], packedOffs, lowOffs, scale, packedLens)
	if err != nil {
		return err
	}
	return copyMatches(out, dst, end, mode == 0, lit, cmd, offs, lens)
}

// unpackOffsets reads the offsets and long lengths from two bitstreams, one
// read forwards from the start of src and one backwards from its end, which
// must meet exactly.
func unpackOffsets(src, packedOffs, lowOffs []byte, scale int, packedLens []byte) ([]int32, []int32, error) {
	a := newBitReader(src, 0, len(src))
	b := newBackwardBitReader(src, len(src), 0)
	readers := [2]*bitReader{a, b}

	if b.bits < 0x2000 {
		return nil, nil, corrupt("LZ long length count")
	}
	n := b.leadingZeros()
	b.bitpos += n
	b.bits <<= uint(n)
	b.refillBackwards()
	n++
	numLong := int(b.bits>>(32-uint(n))) - 1
	b.bitpos += n
	b.bits <<= uint(n)
	b.refillBackwards()

	offs := make([]int32, len(packedOffs))
	for i, code := range packedOffs {
		r := readers[i&1]
		if scale == 0 {
			offs[i] = -int32(r.distance(uint32(code)))
			continue
		}
		if code>>3 > 26 {
			return nil, nil, corrupt("LZ offset code")
		}
		o := (8+uint32(code&7))<<(code>>3) | r.readMoreThan24(int(code>>3))
		offs[i] = 8 - int32(o)
	}
	if scale > 1 {
		for i := range offs {
			offs[i] = int32(scale)*offs[i] - int32(lowOffs[i])
		}
	}

	// At most one long length per 256 bytes of a 128 KiB chunk.
	if numLong > 512 {
		return nil, nil, corrupt("LZ long length count")
	}
	long := make([]uint32, numLong)
	for i := range long {
		v, ok := readers[i&1].length()
		if !ok {
			return nil, nil, corrupt("LZ long length")
		}
		long[i] = v
	}
	if a.p-(24-a.bitpos)>>3 != b.p+(24-b.bitpos)>>3 {
		return nil, nil, corrupt("LZ offset streams do not meet")
	}

	lens := make([]int32, len(packedLens))
	for i, v := range packedLens {
		x := uint32(v)
		if v == 255 {
			if len(long) == 0 {
				return nil, nil, corrupt("LZ long lengths run out")
			}
			x = long[0] + 255
			long = long[1:]
		}
		lens[i] = int32(x + 3)
	}
	if len(long) != 0 {
		return nil, nil, corrupt("LZ long lengths left over")
	}
	return offs, lens, nil
}

// copyMatches runs the LZ commands, filling out[dst:end]. Each command byte
// holds a literal run length, a match length and which of the three most
// recent offsets (or the next new one) the match uses. In mode 0 ("delta
// literals") each literal is added to the byte at the last match offset.
func copyMatches(out []byte, dst, end int, delta bool, lit, cmd []byte, offs, lens []int32) error {
	recent := [7]int32{3: -8, 4: -8, 5: -8}
	last := int32(-8)
	copyLiterals := func(n int) {
		if delta {
			for i := range n {
				out[dst+i] = lit[i] + out[dst+i+int(last)]
			}
		} else {
			copy(out[dst:dst+n], lit[:n])
		}
		dst += n
		lit = lit[n:]
	}

	for _, f := range cmd {
		litLen := int(f & 3)
		which := int(f >> 6)
		matchLen := int(f >> 2 & 0xf)

		if litLen == 3 {
			if len(lens) == 0 {
				return corrupt("LZ lengths run out")
			}
			litLen = int(lens[0])
			lens = lens[1:]
		}
		if litLen < 0 || litLen > end-dst || litLen > len(lit) {
			return corrupt("LZ literal run overruns the chunk")
		}
		copyLiterals(litLen)

		if which == 3 {
			if len(offs) == 0 {
				return corrupt("LZ offsets run out")
			}
			recent[6] = offs[0]
			offs = offs[1:]
		}
		offset := recent[which+3]
		copy(recent[which+1:which+4], recent[which:which+3])
		recent[3] = offset
		last = offset

		// ooz copies matches 8 bytes at a time, which only agrees with a
		// byte-by-byte copy for offsets of at least 8; Kraken never codes
		// shorter ones.
		if offset > -8 || int(-offset) > dst {
			return corrupt(fmt.Sprintf("LZ offset %d at %d", offset, dst))
		}
		n := matchLen + 2
		if matchLen == 15 {
			if len(lens) == 0 {
				return corrupt("LZ lengths run out")
			}
			n = 14 + int(lens[0])
			lens = lens[1:]
		}
		if n < 0 || n > end-dst {
			return corrupt("LZ match overruns the chunk")
		}
		from := dst + int(offset)
		if from+n <= dst {
			copy(out[dst:dst+n], out[from:from+n])
		} else {
			for i := range n {
				out[dst+i] = out[from+i]
			}
		}
		dst += n
	}

	if len(offs) != 0 || len(lens) != 0 {
		return corrupt("LZ offsets or lengths left over")
	}
	if end-dst != len(lit) {
		return corrupt("LZ literals do not fill the chunk")
	}
	copyLiterals(end - dst)
	return nil
}
