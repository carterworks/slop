package control

import (
	"encoding/binary"
	"errors"
	"runtime"
	"testing"
	"time"
)

type madeUpComponent struct {
	id      uint64
	payload []byte
}

func persistentFile(name string, components ...madeUpComponent) []byte {
	b := binary.LittleEndian.AppendUint32(nil, 6)
	b = binary.LittleEndian.AppendUint32(b, 6)
	b = binary.LittleEndian.AppendUint32(b, 0x1234abcd)
	b = appendString(b, name)
	b = append(b, 0)
	b = binary.LittleEndian.AppendUint32(b, 0)
	b = binary.LittleEndian.AppendUint32(b, uint32(len(components)))
	for _, c := range components {
		b = binary.LittleEndian.AppendUint64(b, c.id)
		b = binary.LittleEndian.AppendUint32(b, uint32(len(c.payload)))
		b = append(b, c.payload...)
	}
	return b
}

func appendString(b []byte, s string) []byte {
	return append(binary.LittleEndian.AppendUint32(b, uint32(len(s))), s...)
}

func appendWords(b []byte, words ...uint32) []byte {
	for _, w := range words {
		b = binary.LittleEndian.AppendUint32(b, w)
	}
	return b
}

// progressPayload lays out a made-up progress component with ids 0x3000 and up as the
// collectibles found.
func progressPayload(collected int) []byte {
	b := appendWords(nil, progressVersion, 0, 5, 2, 1, 31415, 0, 4)
	b = appendWords(b, 2)
	b = binary.LittleEndian.AppendUint64(b, 0x1111)
	b = binary.LittleEndian.AppendUint64(b, 0)
	b = appendWords(b, 3, 7, 0, 9)
	b = binary.LittleEndian.AppendUint64(b, 0x2222)
	b = appendWords(b, uint32(collected))
	for i := range collected {
		b = binary.LittleEndian.AppendUint64(b, uint64(0x3000+i))
	}
	b = appendWords(b, 2)
	for _, place := range []string{"first place", "second place"} {
		b = binary.LittleEndian.AppendUint64(b, 0x4444)
		b = appendWords(b, 0)
		b = appendString(b, "made up world")
		b = appendString(b, "made up area")
		b = appendString(b, place)
	}
	return append(b, 1, 2, 3, 4, 5, 6, 7, 8)
}

func madeUpPersistent(collected int) []byte {
	return persistentFile("persistent",
		madeUpComponent{id: 0x10, payload: appendWords(nil, 1, 0, 5, 2, 1, 42)},
		madeUpComponent{id: progressComponent, payload: progressPayload(collected)},
		madeUpComponent{id: progressComponent + 1, payload: appendWords(nil, 3, 0)},
	)
}

func TestParseProgressReadsTheProgressComponent(t *testing.T) {
	got, err := parseProgress(madeUpPersistent(27))
	if err != nil || len(got.collected) != 27 || got.collected[0] != 0x3000 || got.collected[26] != 0x3000+26 {
		t.Fatalf("got %+v, %v", got, err)
	}
}

func TestParseProgressRefusesWhatItDoesNotKnow(t *testing.T) {
	p := 3
	newer := progressPayload(p)
	binary.LittleEndian.PutUint32(newer, progressVersion+1)
	unsorted := persistentFile("persistent",
		madeUpComponent{id: progressComponent, payload: progressPayload(p)},
		madeUpComponent{id: 0x10, payload: appendWords(nil, 1)},
	)
	garbled := progressPayload(p)
	garbled[len(garbled)-9] = 0
	for name, file := range map[string][]byte{
		"a garbled place":  persistentFile("persistent", madeUpComponent{id: progressComponent, payload: garbled}),
		"another area":     persistentFile("madeuparea", madeUpComponent{id: progressComponent, payload: progressPayload(p)}),
		"no progress":      persistentFile("persistent", madeUpComponent{id: 0x10, payload: appendWords(nil, 1)}),
		"a newer version":  persistentFile("persistent", madeUpComponent{id: progressComponent, payload: newer}),
		"unsorted":         unsorted,
		"bytes left over":  append(madeUpPersistent(p), 0),
		"a short progress": persistentFile("persistent", madeUpComponent{id: progressComponent, payload: progressPayload(p)[:60]}),
	} {
		if got, err := parseProgress(file); err == nil {
			t.Errorf("%s: got %+v, want an error", name, got)
		}
	}
}

// Every length, count and offset in a save is untrusted: a crafted file must fail fast, with
// bounded allocation, wherever it is damaged.
func TestParseProgressSurvivesDamage(t *testing.T) {
	good := madeUpPersistent(40)
	start := time.Now()
	for cut := range len(good) {
		if _, err := parseProgress(good[:cut]); err == nil {
			t.Fatalf("a file cut to %d bytes was read", cut)
		}
	}
	for at := 0; at+4 <= len(good); at++ {
		damaged := append([]byte(nil), good...)
		binary.LittleEndian.PutUint32(damaged[at:], 0xffffffff)
		var before, after runtime.MemStats
		runtime.ReadMemStats(&before)
		parseProgress(damaged)
		runtime.ReadMemStats(&after)
		if allocated := after.TotalAlloc - before.TotalAlloc; allocated > 64<<10 {
			t.Fatalf("huge value at %d: %d bytes allocated", at, allocated)
		}
	}
	if elapsed := time.Since(start); elapsed > 5*time.Second {
		t.Fatalf("damage took %v", elapsed)
	}
}

func TestParseProgressRefusesAHugeFile(t *testing.T) {
	huge := make([]byte, maxFileSize+1)
	if _, err := parseProgress(huge); !errors.Is(err, errUnknown) {
		t.Fatalf("got %v", err)
	}
}

func FuzzParseProgress(f *testing.F) {
	f.Add(madeUpPersistent(7))
	f.Fuzz(func(t *testing.T, b []byte) {
		parseProgress(b)
	})
}
