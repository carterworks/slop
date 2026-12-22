// Package savetest writes made-up Animal Well save files for tests, in the real layout.
package savetest

import (
	"encoding/binary"
)

const (
	headerSize  = 0x18
	slotSize    = 0x27010
	optionsSize = 56
	Size        = headerSize + 3*slotSize + optionsSize
	mapBytes    = 800 * 528 / 8
)

// Slot is one made-up slot. The zero value is an empty slot.
type Slot struct {
	Year                             uint16
	Month, Day, Hour, Minute, Second uint8
	Steps                            uint32
	Eggs                             uint64
	Bunnies                          uint32
	Keys, Matches, Firecrackers      uint8
	InGameFrames, TotalFrames        uint32
	SaveRoomX, SaveRoomY             uint32
	Equipment                        uint16
	Items                            uint8
	Hits, Deaths                     uint16
	Flames                           [4]uint8
	// Revealed lists the map pixels the player has seen, and Pencil those the player drew on.
	Revealed, Pencil [][2]int
	// Stamps are the marks the player placed on the map: x, y and kind.
	Stamps [][3]uint16
}

// File builds a whole save file with a correct checksum; lastPlayed is 1 to 3.
func File(lastPlayed int, slots [3]Slot) []byte {
	b := make([]byte, Size)
	binary.LittleEndian.PutUint32(b, 9)
	b[0x0c] = byte(lastPlayed - 1)
	for i, s := range slots {
		if s.Year != 0 {
			put(b[headerSize+i*slotSize:], s)
		}
	}
	Seal(b)
	return b
}

// Seal sets the checksum byte, for a test that changes a file after File made it.
func Seal(b []byte) {
	if len(b) <= 0x0d {
		return
	}
	var sum byte
	for i, c := range b {
		if i != 0x0d {
			sum ^= c
		}
	}
	b[0x0d] = sum
}

func put(b []byte, s Slot) {
	le := binary.LittleEndian
	le.PutUint16(b, s.Year)
	copy(b[2:], []byte{s.Month, s.Day, s.Hour, s.Minute, s.Second})
	le.PutUint32(b[0x108:], s.Steps)
	le.PutUint64(b[0x188:], s.Eggs)
	le.PutUint32(b[0x194:], s.Bunnies)
	b[0x1b1], b[0x1b2], b[0x1b3] = s.Keys, s.Matches, s.Firecrackers
	le.PutUint32(b[0x1bc:], s.InGameFrames)
	le.PutUint32(b[0x1c0:], s.TotalFrames)
	le.PutUint32(b[0x1d4:], s.SaveRoomX)
	le.PutUint32(b[0x1d8:], s.SaveRoomY)
	le.PutUint16(b[0x1dc:], s.Equipment)
	b[0x1de] = s.Items
	le.PutUint16(b[0x1e2:], s.Hits)
	le.PutUint16(b[0x1e4:], s.Deaths)
	copy(b[0x21e:], s.Flames[:])
	setBits(b[0x3ec:0x3ec+mapBytes], s.Revealed)
	setBits(b[0xd22d:0xd22d+mapBytes], s.Pencil)
	b[0x225] = byte(len(s.Stamps))
	for i, st := range s.Stamps {
		for j, v := range st {
			le.PutUint16(b[0x228+6*i+2*j:], v)
		}
	}
}

func setBits(bitmap []byte, pixels [][2]int) {
	for _, p := range pixels {
		i := p[1]*800 + p[0]
		bitmap[i/8] |= 1 << (i % 8)
	}
}
