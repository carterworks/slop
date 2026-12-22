package save

import (
	"bytes"
	"errors"
	"math/bits"
	"os"
	"reflect"
	"strconv"
	"strings"
	"testing"

	"gbsp/games/animal-well/save/savetest"
)

func madeUpSlot() savetest.Slot {
	return savetest.Slot{
		Year: 2031, Month: 2, Day: 3, Hour: 4, Minute: 5, Second: 6,
		Steps: 1234, Eggs: 1<<0 | 1<<5 | 1<<63, Bunnies: 0b1011, Keys: 2, Matches: 3, Firecrackers: 4,
		InGameFrames: 60*3600 + 59, TotalFrames: 60 * 4000, SaveRoomX: 7, SaveRoomY: 9,
		Equipment: 0b110, Items: 0b1, Hits: 77, Deaths: 8, Flames: [4]uint8{5, 0, 4, 3},
		Revealed: [][2]int{{0, 0}, {9, 1}, {799, 527}},
	}
}

func TestParseReadsEachSlot(t *testing.T) {
	f, err := Parse(savetest.File(2, [3]savetest.Slot{{}, madeUpSlot(), {}}))
	if err != nil {
		t.Fatal(err)
	}
	if f.LastPlayed != 2 || !f.Slots[0].Empty || f.Slots[1].Empty || !f.Slots[2].Empty {
		t.Fatalf("last played %d, slots empty %v %v %v", f.LastPlayed, f.Slots[0].Empty, f.Slots[1].Empty, f.Slots[2].Empty)
	}
	s := f.Slots[1]
	want := Slot{
		SavedAt: "2031-02-03T04:05:06", Steps: 1234, Eggs: s.Eggs, Bunnies: 3, Keys: 2, Matches: 3, Firecrackers: 4,
		PlaySeconds: 3600, TotalSeconds: 4000, SaveRoom: Room{7, 9}, Tools: 2, Items: 1, Hits: 77, Deaths: 8,
		Flames: [4]bool{true, false, true, false}, Revealed: s.Revealed, Pencil: s.Pencil, Stamps: []Stamp{},
	}
	if !reflect.DeepEqual(s, want) {
		t.Fatalf("got  %+v\nwant %+v", s, want)
	}
	if len(s.Eggs) != 64 || !s.Eggs[0] || !s.Eggs[5] || !s.Eggs[63] || s.Eggs[1] {
		t.Errorf("eggs %v", s.Eggs)
	}
	if len(s.Revealed) != MapWidth*MapHeight/8 || s.Revealed[0] != 1 || s.Revealed[100+1] != 1<<1 || s.Revealed[len(s.Revealed)-1] != 1<<7 {
		t.Errorf("revealed is not the bitmap, least significant bit first")
	}
}

// Stamps and pencil marks are the player's own notes on the map. Their places were checked by
// making both in the game and comparing its map with these bitmaps.
func TestParseReadsTheMarksThePlayerMade(t *testing.T) {
	s := madeUpSlot()
	s.Pencil = [][2]int{{8, 0}, {799, 527}}
	s.Stamps = [][3]uint16{{12, 34, 0}, {799, 527, 7}}
	f, err := Parse(savetest.File(1, [3]savetest.Slot{s}))
	if err != nil {
		t.Fatal(err)
	}
	got := f.Slots[0]
	if want := []Stamp{{12, 34, 0}, {799, 527, 7}}; !reflect.DeepEqual(got.Stamps, want) {
		t.Errorf("stamps %+v, want %+v", got.Stamps, want)
	}
	if len(got.Pencil) != MapWidth*MapHeight/8 || got.Pencil[1] != 1 || got.Pencil[len(got.Pencil)-1] != 1<<7 || got.Pencil[0] != 0 {
		t.Errorf("the pencil layer is not the bitmap after the revealed map and a byte")
	}
}

func TestParseRefusesWhatItDoesNotKnow(t *testing.T) {
	good := savetest.File(1, [3]savetest.Slot{madeUpSlot()})
	edit := func(f func(b []byte)) []byte {
		b := bytes.Clone(good)
		f(b)
		savetest.Seal(b)
		return b
	}
	for name, c := range map[string]struct {
		file []byte
		want error
	}{
		"another version":     {edit(func(b []byte) { b[0] = 10 }), ErrUnknown},
		"a byte short":        {good[:len(good)-1], ErrUnknown},
		"a byte long":         {append(bytes.Clone(good), 0), ErrUnknown},
		"empty":               {nil, ErrUnknown},
		"half-written":        {func() []byte { b := bytes.Clone(good); b[0x5000] ^= 1; return b }(), ErrDamaged},
		"a fourth slot":       {edit(func(b []byte) { b[0x0c] = 3 }), ErrUnknown},
		"month 13":            {edit(func(b []byte) { b[0x18+2] = 13 }), ErrUnknown},
		"31 February":         {edit(func(b []byte) { b[0x18+2], b[0x18+3] = 2, 31 }), ErrUnknown},
		"second 60":           {edit(func(b []byte) { b[0x18+6] = 60 }), ErrUnknown},
		"a date and no year":  {edit(func(b []byte) { b[0x18], b[0x19] = 0, 0 }), ErrUnknown},
		"a flame state of 6":  {edit(func(b []byte) { b[0x18+0x21f] = 6 }), ErrUnknown},
		"a room off the map":  {edit(func(b []byte) { b[0x18+0x1d8] = 24 }), ErrUnknown},
		"65 stamps":           {edit(func(b []byte) { b[0x18+0x225] = 65 }), ErrUnknown},
		"a stamp off the map": {edit(func(b []byte) { b[0x18+0x225] = 1; b[0x18+0x228], b[0x18+0x229] = 0x20, 0x03 }), ErrUnknown},
	} {
		if _, err := Parse(c.file); !errors.Is(err, c.want) {
			t.Errorf("%s: err = %v, want %v", name, err, c.want)
		}
	}
}

func TestParseSurvivesDamage(t *testing.T) {
	good := savetest.File(3, [3]savetest.Slot{madeUpSlot(), {}, madeUpSlot()})
	for _, n := range []int{0, 1, 0x0d, 0x18, 0x18 + 0x3ec, len(good) / 2, len(good) - 1} {
		if _, err := Parse(good[:n]); err == nil {
			t.Fatalf("file cut to %d bytes: no error", n)
		}
	}
	// The checksum would turn away almost every flip, so each damaged copy is sealed again to reach
	// the checks behind it.
	for i := 0; i < 0x18+0x400; i++ {
		for _, flip := range []byte{0xff, 0x80, 0x01} {
			b := bytes.Clone(good)
			b[i] ^= flip
			savetest.Seal(b)
			Parse(b)
		}
	}
}

func FuzzParse(f *testing.F) {
	f.Add(savetest.File(1, [3]savetest.Slot{madeUpSlot()})[:0x400])
	f.Add([]byte{9, 0, 0, 0})
	f.Fuzz(func(t *testing.T, b []byte) { Parse(b) })
}

// FuzzParseSlot reaches the checks that Parse makes only behind the file's size and checksum,
// which a fuzzer seldom gets past on its own. Fuzzing whole sealed files instead stalled, each run
// copying and summing the whole file.
func FuzzParseSlot(f *testing.F) {
	good := savetest.File(1, [3]savetest.Slot{madeUpSlot()})[0x18 : 0x18+0x27010]
	// Every field but the two bitmaps lies in the first fields bytes. One buffer serves every run:
	// copying a whole slot each time stalled the fuzzer.
	const fields = 0x400
	f.Add(good[:fields])
	slot := bytes.Clone(good)
	f.Fuzz(func(t *testing.T, b []byte) {
		copy(slot, good[:fields])
		copy(slot, b[:min(len(b), fields)])
		parseSlot(slot)
	})
}

// TestRealSave reads the player's own save. GBSP_ANIMAL_WELL_SAVE names AnimalWell.sav, and
// GBSP_ANIMAL_WELL_EXPECT what the game's own screens show for one slot, such as
// "slot=1,eggs=5,keys=2,flames=3".
func TestRealSave(t *testing.T) {
	path := os.Getenv("GBSP_ANIMAL_WELL_SAVE")
	if path == "" {
		t.Skip("set GBSP_ANIMAL_WELL_SAVE to an AnimalWell.sav to run this test")
	}
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	f, err := Parse(b)
	if err != nil {
		t.Fatal(err)
	}
	for i, s := range f.Slots {
		if s.Empty {
			continue
		}
		t.Logf("slot %d: %s, %d eggs, %d steps, %d deaths, play %ds", i+1, s.SavedAt, count(s.Eggs), s.Steps, s.Deaths, s.PlaySeconds)
		// The player saved in that room, so they have seen it: this fails when the map's offset or
		// bit order is wrong.
		if !seen(s.Revealed, s.SaveRoom) {
			t.Errorf("slot %d: nothing seen in the room it was saved in, %+v", i+1, s.SaveRoom)
		}
		// The world is sixteen rooms each way; read a byte off, the seen parts span seventeen.
		if cols, rows := span(s.Revealed); cols > 16 || rows > 16 {
			t.Errorf("slot %d: the seen parts of the map span %d by %d rooms", i+1, cols, rows)
		}
		if s.PlaySeconds > s.TotalSeconds {
			t.Errorf("slot %d: play time %d is more than the time with pauses, %d", i+1, s.PlaySeconds, s.TotalSeconds)
		}
	}
	expect := os.Getenv("GBSP_ANIMAL_WELL_EXPECT")
	if expect == "" {
		return
	}
	want := map[string]int{}
	for _, kv := range strings.Split(expect, ",") {
		k, v, _ := strings.Cut(kv, "=")
		n, err := strconv.Atoi(v)
		if err != nil {
			t.Fatalf("GBSP_ANIMAL_WELL_EXPECT: %q", kv)
		}
		want[k] = n
	}
	if want["slot"] < 1 || want["slot"] > len(f.Slots) {
		t.Fatalf("GBSP_ANIMAL_WELL_EXPECT: name a slot from 1 to %d", len(f.Slots))
	}
	s := f.Slots[want["slot"]-1]
	got := map[string]int{
		"slot": want["slot"], "eggs": count(s.Eggs), "matches": int(s.Matches), "firecrackers": int(s.Firecrackers),
		"keys": int(s.Keys), "tools": s.Tools, "items": s.Items, "flames": count(s.Flames[:]), "bunnies": s.Bunnies, "stamps": len(s.Stamps),
	}
	for k, n := range want {
		if got[k] != n {
			t.Errorf("%s = %d, the game shows %d", k, got[k], n)
		}
	}
}

func count(bs []bool) int {
	n := 0
	for _, b := range bs {
		if b {
			n++
		}
	}
	return n
}

func span(revealed []byte) (cols, rows int) {
	minX, maxX, minY, maxY := MapWidth, -1, MapHeight, -1
	for y := range MapHeight {
		for x := range MapWidth {
			if revealed[(y*MapWidth+x)/8]>>(x%8)&1 == 1 {
				minX, maxX, minY, maxY = min(minX, x), max(maxX, x), min(minY, y), max(maxY, y)
			}
		}
	}
	if maxX < 0 {
		return 0, 0
	}
	return maxX/RoomWidth - minX/RoomWidth + 1, maxY/RoomHeight - minY/RoomHeight + 1
}

func seen(revealed []byte, r Room) bool {
	for y := r.Y * RoomHeight; y < (r.Y+1)*RoomHeight; y++ {
		row := revealed[y*MapWidth/8:]
		for x := r.X * RoomWidth / 8; x < (r.X+1)*RoomWidth/8; x++ {
			if bits.OnesCount8(row[x]) > 0 {
				return true
			}
		}
	}
	return false
}
