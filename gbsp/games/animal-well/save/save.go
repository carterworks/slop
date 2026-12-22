// Package save reads Animal Well's save file, AnimalWell.sav: a header, three slots and the
// game's options, each at a fixed place in a file of fixed size.
//
// The layout was learned from two open save editors, apocalyptech/animalwellsave and Kein/awsgtools,
// and each field read here was checked against the game's own screens on a real save. The revealed
// map starts a byte earlier than animalwellsave reads it: only from there do the seen parts of the
// map fill exactly sixteen rooms across.
package save

import (
	"encoding/binary"
	"errors"
	"fmt"
	"math/bits"
	"time"
)

const (
	headerSize  = 0x18
	slotSize    = 0x27010
	optionsSize = 56
	slots       = 3
	Size        = headerSize + slots*slotSize + optionsSize
	version     = 9
)

// The map is a grid of rooms, one bit for each tile of each room.
const (
	RoomWidth  = 40
	RoomHeight = 22
	MapWidth   = 20 * RoomWidth
	MapHeight  = 24 * RoomHeight
)

var (
	// ErrUnknown is a file this package does not know the layout of, such as one from another
	// version of the game: nothing in it is read.
	ErrUnknown = errors.New("not an Animal Well save GBSP can read")
	// ErrDamaged is a file whose checksum does not match, as when the game is writing it.
	ErrDamaged = errors.New("the save's checksum does not match")
)

type File struct {
	// LastPlayed is the slot the game last loaded, 1 to 3.
	LastPlayed int
	Slots      [slots]Slot
}

type Slot struct {
	Empty bool
	// SavedAt is when the slot was saved, in the game's local time with no zone, as
	// 2006-01-02T15:04:05.
	SavedAt string
	// PlaySeconds leaves out time in the pause menu; TotalSeconds counts it.
	PlaySeconds, TotalSeconds int
	Steps, Deaths, Hits       int
	// Eggs and Flames hold one entry for each egg and each flame, true once the player has it.
	Eggs   []bool
	Flames [4]bool
	// Tools and Items count what the player holds in each part of the inventory.
	Tools, Items, Bunnies       int
	Matches, Firecrackers, Keys int
	// SaveRoom is the room the player last saved in.
	SaveRoom Room
	// Revealed has one bit for each tile of the map, rows from the top, the least significant bit
	// of each byte first: set where the player has seen the map.
	Revealed []byte
	// Pencil is laid out as Revealed: set where the player drew on the map.
	Pencil []byte
	Stamps []Stamp
}

// Stamp is a mark the player placed on the map. X and Y are the map pixel at its top left corner;
// Kind is the game's number for which of its marks it is.
type Stamp struct {
	X    int `json:"x"`
	Y    int `json:"y"`
	Kind int `json:"kind"`
}

// Room is a room's place in the map's grid of rooms.
type Room struct {
	X int `json:"x"`
	Y int `json:"y"`
}

// Parse reads a whole save file. It refuses a file it does not fully understand rather than read
// part of it.
func Parse(b []byte) (File, error) {
	if len(b) != Size || binary.LittleEndian.Uint32(b) != version {
		return File{}, ErrUnknown
	}
	if checksum(b) != b[0x0d] {
		return File{}, ErrDamaged
	}
	f := File{LastPlayed: int(b[0x0c]) + 1}
	if f.LastPlayed > slots {
		return File{}, fmt.Errorf("%w: last played slot %d", ErrUnknown, f.LastPlayed)
	}
	for i := range f.Slots {
		s, err := parseSlot(b[headerSize+i*slotSize : headerSize+(i+1)*slotSize])
		if err != nil {
			return File{}, fmt.Errorf("%w: slot %d: %v", ErrUnknown, i+1, err)
		}
		f.Slots[i] = s
	}
	return f, nil
}

func checksum(b []byte) byte {
	var sum byte
	for i, c := range b {
		if i != 0x0d {
			sum ^= c
		}
	}
	return sum
}

// The pencil layer starts a byte after the revealed map ends, as the game's own map showed a
// stroke drawn there.
const (
	mapBytes   = MapWidth * MapHeight / 8
	revealedAt = 0x3ec
	pencilAt   = revealedAt + mapBytes + 1
	// The stamp list has room for this many before the next field.
	maxStamps = 64
)

const (
	flameCollected  = 4
	flameUsed       = 5
	framesPerSecond = 60
)

func parseSlot(b []byte) (Slot, error) {
	le := binary.LittleEndian
	year := le.Uint16(b)
	month, day, hour, minute, second, pad := b[2], b[3], b[4], b[5], b[6], b[7]
	if le.Uint64(b) == 0 {
		return Slot{Empty: true}, nil
	}
	t := time.Date(int(year), time.Month(month), int(day), int(hour), int(minute), int(second), 0, time.UTC)
	if year == 0 || int(month) != int(t.Month()) || int(day) != t.Day() || int(hour) != t.Hour() || int(minute) != t.Minute() || int(second) != t.Second() || pad != 0 {
		return Slot{}, errors.New("its time is not a date")
	}
	s := Slot{
		SavedAt:      fmt.Sprintf("%04d-%02d-%02dT%02d:%02d:%02d", year, month, day, hour, minute, second),
		Steps:        int(le.Uint32(b[0x108:])),
		Eggs:         bitList(le.Uint64(b[0x188:]), 64),
		Bunnies:      bits.OnesCount32(le.Uint32(b[0x194:])),
		Keys:         int(b[0x1b1]),
		Matches:      int(b[0x1b2]),
		Firecrackers: int(b[0x1b3]),
		PlaySeconds:  int(le.Uint32(b[0x1bc:]) / framesPerSecond),
		TotalSeconds: int(le.Uint32(b[0x1c0:]) / framesPerSecond),
		Tools:        bits.OnesCount16(le.Uint16(b[0x1dc:])),
		Items:        bits.OnesCount8(b[0x1de]),
		Hits:         int(le.Uint16(b[0x1e2:])),
		Deaths:       int(le.Uint16(b[0x1e4:])),
		Revealed:     b[revealedAt : revealedAt+mapBytes],
		Pencil:       b[pencilAt : pencilAt+mapBytes],
	}
	roomX, roomY := le.Uint32(b[0x1d4:]), le.Uint32(b[0x1d8:])
	if roomX >= MapWidth/RoomWidth || roomY >= MapHeight/RoomHeight {
		return Slot{}, fmt.Errorf("it was saved in room %d,%d, off the map", roomX, roomY)
	}
	s.SaveRoom = Room{int(roomX), int(roomY)}
	n := int(b[0x225])
	if n > maxStamps {
		return Slot{}, fmt.Errorf("it holds %d stamps", n)
	}
	s.Stamps = make([]Stamp, n)
	for i := range s.Stamps {
		p := b[0x228+6*i:]
		st := Stamp{int(le.Uint16(p)), int(le.Uint16(p[2:])), int(le.Uint16(p[4:]))}
		if st.X >= MapWidth || st.Y >= MapHeight {
			return Slot{}, fmt.Errorf("stamp %d is off the map, at %d,%d", i, st.X, st.Y)
		}
		s.Stamps[i] = st
	}
	for i, state := range b[0x21e:0x222] {
		if state > flameUsed {
			return Slot{}, fmt.Errorf("flame %d is in state %d", i, state)
		}
		s.Flames[i] = state >= flameCollected
	}
	return s, nil
}

func bitList(v uint64, n int) []bool {
	l := make([]bool, n)
	for i := range l {
		l[i] = v&(1<<i) != 0
	}
	return l
}
