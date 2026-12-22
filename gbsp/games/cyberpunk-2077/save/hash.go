// Package save reads Cyberpunk 2077 save folders from outside the game.
package save

import (
	"encoding/binary"
	"math/bits"
)

const journalSeed = 0x5EEDBA5E

// Hash is the game's journal path hash: Murmur3-32 over the UTF-8 path with
// ids joined by "/" and no leading slash.
func Hash(path string) uint32 {
	const c1, c2 = 0xcc9e2d51, 0x1b873593
	b := []byte(path)
	h := uint32(journalSeed)
	mix := func(k uint32) uint32 { return bits.RotateLeft32(k*c1, 15) * c2 }
	i := 0
	for ; i+4 <= len(b); i += 4 {
		h ^= mix(binary.LittleEndian.Uint32(b[i:]))
		h = bits.RotateLeft32(h, 13)*5 + 0xe6546b64
	}
	var k uint32
	for j := len(b) - 1; j >= i; j-- {
		k = k<<8 | uint32(b[j])
	}
	if i < len(b) {
		h ^= mix(k)
	}
	h ^= uint32(len(b))
	h ^= h >> 16
	h *= 0x85ebca6b
	h ^= h >> 13
	h *= 0xc2b2ae35
	return h ^ h>>16
}
