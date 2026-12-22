package kraken

import (
	"math/bits"
	"slices"
)

type tansEntry struct {
	x      uint32
	bitsX  uint8
	symbol uint8
	w      uint16
}

// tansWeights lists the symbols of weight 1 and, packed as symbol<<16 |
// weight, those of greater weight.
type tansWeights struct {
	ones []byte
	more []uint32
}

// decodeTans decodes an array coded with tANS: five interleaved states, two
// bitstreams read towards each other, and the final states as the last bytes.
func decodeTans(src, out []byte) error {
	if len(src) < 8 || len(out) < 5 {
		return corrupt("tANS array too small")
	}
	br := newBitReader(src, 0, len(src))
	if br.bit() {
		return corrupt("tANS reserved bit")
	}
	lBits := br.read(2) + 8
	weights, err := readTansWeights(br, lBits)
	if err != nil {
		return err
	}
	s := br.pos()
	if s >= len(src) {
		return corrupt("truncated tANS array")
	}
	lut, err := tansTable(weights, lBits)
	if err != nil {
		return err
	}

	mask := uint32(1)<<uint(lBits) - 1
	e := len(src) - 4
	bitsF, bitsB := le32(src, s), be32(src, e)
	s += 4
	bitposF, bitposB := 32, 32
	var state [5]uint32
	for i := 0; i < 4; i += 2 {
		state[i], state[i+1] = bitsF&mask, bitsB&mask
		bitsF >>= uint(lBits)
		bitsB >>= uint(lBits)
		bitposF -= lBits
		bitposB -= lBits
	}
	bitsF |= le32(src, s) << uint(bitposF)
	s += (31 - bitposF) >> 3
	bitposF |= 24
	state[4] = bitsF & mask
	bitsF >>= uint(lBits)
	bitposF -= lBits

	ptrF, ptrB := s-bitposF>>3, e+bitposB>>3
	bitposF &= 7
	bitposB &= 7
	if ptrF > ptrB {
		return corrupt("tANS streams overlap")
	}

	d, dEnd := 0, len(out)-5
	round := func(st *uint32, b *uint32, bitpos *int) bool {
		if int(*st) >= len(lut) {
			return false
		}
		ent := lut[*st]
		out[d] = ent.symbol
		d++
		*bitpos -= int(ent.bitsX)
		*st = *b&ent.x + uint32(ent.w)
		*b >>= ent.bitsX
		return true
	}
	// The forward stream feeds the five states in turn, then the backward
	// stream does, refilling before the first, third and fifth state.
	for step := 0; d < dEnd; step = (step + 1) % 10 {
		ok := true
		if step < 5 {
			if step&1 == 0 {
				bitsF |= le32(src, ptrF) << uint(bitposF)
				ptrF += (31 - bitposF) >> 3
				bitposF |= 24
			}
			ok = round(&state[step], &bitsF, &bitposF)
		} else {
			if step&1 == 1 {
				bitsB |= be32(src, ptrB-4) << uint(bitposB)
				ptrB -= (31 - bitposB) >> 3
				bitposB |= 24
			}
			ok = round(&state[step-5], &bitsB, &bitposB)
		}
		if !ok {
			return corrupt("tANS state out of range")
		}
	}

	if ptrB-ptrF+bitposF>>3+bitposB>>3 != 0 {
		return corrupt("tANS streams do not meet")
	}
	for i, st := range state {
		if st > 0xff {
			return corrupt("tANS final state")
		}
		out[dEnd+i] = byte(st)
	}
	return nil
}

func readTansWeights(br *bitReader, lBits int) (*tansWeights, error) {
	br.refill()
	if br.bit() {
		return readTansWeightsRice(br, lBits)
	}
	l := 1 << uint(lBits)
	var seen [256]bool
	count := br.read(3) + 1
	maxDeltaBits := br.read(bits.Len(uint(lBits)))
	if maxDeltaBits == 0 || maxDeltaBits > lBits {
		return nil, corrupt("tANS weight width")
	}
	w := &tansWeights{}
	weight, total := 0, 0
	for range count {
		br.refill()
		sym := br.read(8)
		if seen[sym] {
			return nil, corrupt("tANS symbol repeated")
		}
		weight += br.read(maxDeltaBits)
		if weight == 0 {
			return nil, corrupt("tANS weight")
		}
		seen[sym] = true
		if weight == 1 {
			w.ones = append(w.ones, byte(sym))
		} else {
			w.more = append(w.more, uint32(sym<<16+weight))
		}
		total += weight
	}
	br.refill()
	sym := br.read(8)
	if seen[sym] {
		return nil, corrupt("tANS symbol repeated")
	}
	if l-total < weight || l-total <= 1 {
		return nil, corrupt("tANS weights")
	}
	w.more = append(w.more, uint32(sym<<16+l-total))
	slices.Sort(w.ones)
	slices.Sort(w.more)
	return w, nil
}

func readTansWeightsRice(br *bitReader, lBits int) (*tansWeights, error) {
	q := br.read(3)
	numSymbols := br.read(8) + 1
	if numSymbols < 2 {
		return nil, corrupt("tANS symbol count")
	}
	fluff := br.fluff(numSymbols)
	var rice [512 + 16]byte
	r := riceReaderAt(br)
	if err := r.lengths(rice[:numSymbols+fluff]); err != nil {
		return nil, err
	}
	r.resume(br)
	ranges, err := convertToRanges(br, numSymbols, fluff, rice[numSymbols:])
	if err != nil {
		return nil, err
	}
	br.refill()

	w := &tansWeights{}
	nextRice := rice[:numSymbols]
	average, sum := 6, 0
	for _, rg := range ranges {
		for sym := rg.symbol; sym < rg.symbol+rg.num; sym++ {
			br.refill()
			nextra := q + int(nextRice[0])
			nextRice = nextRice[1:]
			if nextra > 15 {
				return nil, corrupt("tANS weight width")
			}
			v := br.readZero(nextra) + 1<<uint(nextra) - 1<<uint(q)
			averageDiv4 := average >> 2
			limit := 2 * averageDiv4
			if v <= limit {
				v = averageDiv4 + (-(v & 1) ^ v>>1)
			}
			limit = min(limit, v)
			v++
			average += limit - averageDiv4
			if v == 1 {
				w.ones = append(w.ones, byte(sym))
			} else if v >= 2 {
				w.more = append(w.more, uint32(sym<<16+v))
			}
			sum += v
		}
	}
	if sum != 1<<uint(lBits) {
		return nil, corrupt("tANS weights do not sum to the table size")
	}
	return w, nil
}

// tansTable spreads the symbols over the 1<<lBits decoding states.
func tansTable(w *tansWeights, lBits int) ([]tansEntry, error) {
	l := 1 << uint(lBits)
	lut := make([]tansEntry, l)
	slotsLeft := l - len(w.ones)
	if slotsLeft < 0 {
		return nil, corrupt("tANS weights")
	}
	var pointers [4]int
	sa, sb := slotsLeft>>2, 0
	for j := 1; j < 4; j++ {
		sb += sa
		if slotsLeft&3 > j-1 {
			sb++
		}
		pointers[j] = sb
	}
	for i, sym := range w.ones {
		lut[slotsLeft+i] = tansEntry{x: uint32(l - 1), bitsX: uint8(lBits), symbol: sym}
	}

	put := func(j int, e tansEntry) bool {
		if pointers[j] >= l {
			return false
		}
		lut[pointers[j]] = e
		pointers[j]++
		return true
	}
	weightsSum := 0
	for _, packed := range w.more {
		weight := int(packed & 0xffff)
		sym := uint8(packed >> 16)
		if weight > 4 {
			symBits := bits.Len(uint(weight)) - 1
			z := lBits - symBits
			e := tansEntry{symbol: sym, bitsX: uint8(z), x: uint32(1)<<uint(z) - 1, w: uint16((l - 1) & (weight << uint(z)))}
			add := 1 << uint(z)
			x := 1<<uint(symBits+1) - weight
			for j := range 4 {
				y := (weight + (weightsSum-j-1)&3) >> 2
				if x >= y {
					for range y {
						if !put(j, e) {
							return nil, corrupt("tANS table overflow")
						}
						e.w += uint16(add)
					}
					x -= y
					continue
				}
				for range x {
					if !put(j, e) {
						return nil, corrupt("tANS table overflow")
					}
					e.w += uint16(add)
				}
				z--
				add >>= 1
				e.bitsX = uint8(z)
				e.w = 0
				e.x >>= 1
				for range y - x {
					if !put(j, e) {
						return nil, corrupt("tANS table overflow")
					}
					e.w += uint16(add)
				}
				x = weight
			}
		} else {
			if weight <= 0 {
				return nil, corrupt("tANS weight")
			}
			slots := uint32(1<<uint(weight)-1) << uint(weightsSum&3)
			slots |= slots >> 4
			for ww := weight; ww < 2*weight; ww++ {
				j := bits.TrailingZeros32(slots)
				slots &= slots - 1
				wb := lBits - (bits.Len(uint(ww)) - 1)
				if !put(j, tansEntry{symbol: sym, bitsX: uint8(wb), x: uint32(1)<<uint(wb) - 1, w: uint16((l - 1) & (ww << uint(wb)))}) {
					return nil, corrupt("tANS table overflow")
				}
			}
		}
		weightsSum += weight
	}
	return lut, nil
}
