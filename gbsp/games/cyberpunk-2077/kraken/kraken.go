// Package kraken is a Go port of oozextract (https://github.com/lvlvllvlvllvlvl/oozextract), see LICENSE-oozextract.
//
// It decompresses Oodle Kraken streams. Where oozextract and the ooz decoder
// it was ported from (Powzix, GPL-3.0-or-later) disagree, this package follows
// ooz, which is the oracle its output is checked against byte for byte.
package kraken

import (
	"errors"
	"fmt"
)

// ErrCorrupt is wrapped by every error caused by malformed input.
var ErrCorrupt = errors.New("kraken: corrupt input")

func corrupt(what string) error {
	return fmt.Errorf("%w: %s", ErrCorrupt, what)
}

const (
	blockSize = 0x40000
	chunkSize = 0x20000

	// maxOutput is above every segment in the game's archives.
	maxOutput = 1 << 30
	// minBlockInput is the least input a full block takes: a two-byte block
	// header and a four-byte memset quantum, which expands 43,690:1.
	minBlockInput = 6
)

var otherDecoders = map[byte]string{
	0x2: "LZB16",
	0x5: "LZNA",
	0xa: "Mermaid/Selkie",
	0xb: "Bitknit",
	0xc: "Leviathan",
}

// Decompress decodes a Kraken stream that expands to exactly decompressedSize bytes.
func Decompress(src []byte, decompressedSize int) ([]byte, error) {
	if decompressedSize < 0 {
		return nil, fmt.Errorf("kraken: negative size %d", decompressedSize)
	}
	if decompressedSize > maxOutput || decompressedSize > blockSize*(len(src)/minBlockInput+1) {
		return nil, corrupt(fmt.Sprintf("%d input bytes cannot expand to %d", len(src), decompressedSize))
	}
	out := make([]byte, decompressedSize)
	var hdr blockHeader
	pos := 0
	for written := 0; written < len(out); {
		if written%blockSize == 0 {
			if len(src)-pos < 2 {
				return nil, corrupt("truncated block header")
			}
			b0, b1 := src[pos], src[pos+1]
			pos += 2
			if b0&0xf != 0xc || b0>>4&3 != 0 {
				return nil, corrupt(fmt.Sprintf("block header %#02x%02x", b0, b1))
			}
			if t := b1 & 0x7f; t != 0x6 {
				if name, ok := otherDecoders[t]; ok {
					return nil, fmt.Errorf("kraken: unsupported %s block (decoder type %#x)", name, t)
				}
				return nil, corrupt(fmt.Sprintf("decoder type %#x", t))
			}
			hdr = blockHeader{uncompressed: b0&0x40 != 0, checksums: b1&0x80 != 0}
		}
		n := min(blockSize, len(out)-written)
		used, err := decodeBlock(src[pos:], out, written, n, hdr)
		if err != nil {
			return nil, err
		}
		pos += used
		written += n
	}
	if pos != len(src) {
		return nil, corrupt(fmt.Sprintf("%d bytes left after the output was full", len(src)-pos))
	}
	return out, nil
}

type blockHeader struct {
	uncompressed bool
	checksums    bool
}

// decodeBlock fills out[at:at+n] from the block at the start of src and
// returns the number of source bytes it used.
func decodeBlock(src, out []byte, at, n int, hdr blockHeader) (int, error) {
	dst := out[at : at+n]
	if hdr.uncompressed {
		if len(src) < n {
			return 0, corrupt("truncated uncompressed block")
		}
		copy(dst, src)
		return n, nil
	}

	if len(src) < 3 {
		return 0, corrupt("truncated quantum header")
	}
	v := int(src[0])<<16 | int(src[1])<<8 | int(src[2])
	size := v & 0x3ffff
	if size == 0x3ffff {
		if v>>18 != 1 || len(src) < 4 {
			return 0, corrupt("quantum header")
		}
		fill(dst, src[3])
		return 4, nil
	}
	size++
	headerLen := 3
	if hdr.checksums {
		// ooz cannot verify these checksums either (it rejects any that is
		// nonzero), so they are skipped.
		headerLen += 3
	}
	if len(src) < headerLen {
		return 0, corrupt("truncated quantum header")
	}
	body := src[headerLen:]
	if len(body) < size {
		return 0, corrupt("truncated quantum")
	}
	if size > n {
		return 0, corrupt("quantum larger than its block")
	}
	if size < n {
		if err := decodeQuantum(body[:size], out, at, n); err != nil {
			return 0, err
		}
	} else {
		copy(dst, body)
	}
	return headerLen + size, nil
}

// decodeQuantum decodes one block, made of chunks of up to 128 KiB that share
// the history before them, from src (which it must use exactly) into
// out[at:at+n].
func decodeQuantum(src, out []byte, at, n int) error {
	pos := 0
	for dst, end := at, at+n; dst < end; {
		count := min(end-dst, chunkSize)
		if len(src)-pos < 4 {
			return corrupt("truncated chunk header")
		}
		hdr := int(src[pos])<<16 | int(src[pos+1])<<8 | int(src[pos+2])
		if hdr&0x800000 == 0 {
			got, used, err := decodeBytes(src[pos:], count, out[dst:dst+count])
			if err != nil {
				return err
			}
			if len(got) != count {
				return corrupt("entropy-only chunk has the wrong size")
			}
			pos += used
		} else {
			pos += 3
			used := hdr & 0x7ffff
			mode := hdr >> 19 & 0xf
			if len(src)-pos < used {
				return corrupt("truncated chunk")
			}
			switch {
			case used < count:
				if err := decodeLZ(src[pos:pos+used], out, dst, count, mode); err != nil {
					return err
				}
			case used > count || mode != 0:
				return corrupt("chunk header")
			default:
				copy(out[dst:dst+count], src[pos:])
			}
			pos += used
		}
		dst += count
	}
	if pos != len(src) {
		return corrupt("quantum size disagrees with its chunks")
	}
	return nil
}
