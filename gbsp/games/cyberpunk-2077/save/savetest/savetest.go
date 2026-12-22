// Package savetest builds small Cyberpunk 2077 save folders for tests, so that no game data has
// to be committed.
package savetest

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// Record is one journal entry of a save, as save.Entry holds it.
type Record struct{ Hash, State, Timestamp uint32 }

func Put32(b []byte, v uint32) []byte { return binary.LittleEndian.AppendUint32(b, v) }

func packed(v int) []byte {
	neg := v < 0
	if neg {
		v = -v
	}
	first := byte(v & 0x3f)
	if neg {
		first |= 0x80
	}
	v >>= 6
	out := []byte{first}
	for v > 0 {
		out[len(out)-1] |= map[bool]byte{true: 0x40, false: 0x80}[len(out) == 1]
		out = append(out, byte(v&0x7f))
		v >>= 7
	}
	return out
}

type node struct {
	name         string
	offset, size int
}

func literalChunk(data []byte) (chunk []byte, decomp int) {
	block := []byte{0xf0}
	n := len(data) - 15
	for ; n >= 255; n -= 255 {
		block = append(block, 255)
	}
	block = append(block, byte(n))
	block = append(block, data...)
	return Chunk4ZLX(block, len(data)), len(data)
}

// Chunk4ZLX wraps an LZ4 block that expands to decomp bytes.
func Chunk4ZLX(block []byte, decomp int) []byte {
	return append(Put32([]byte("4ZLX"), uint32(decomp)), block...)
}

const firstChunk = 33 + 0x100*12

func journalNode(records []Record, tracked uint32) []byte {
	b := Put32(nil, 7)
	b = Put32(b, uint32(len(records)))
	for i, rec := range records {
		b = Put32(b, rec.Hash)
		b = Put32(b, rec.State)
		b = Put32(b, rec.Timestamp)
		b = append(b, byte(i), 0, 0)
	}
	b = Put32(b, tracked)
	return append(b, "undecoded tail"...)
}

// Sav returns the bytes of a sav.dat whose journal holds records and tracks tracked, split
// across chunks and followed by a filler node that the journal parser has to skip.
func Sav(records []Record, tracked uint32) []byte { return SavWith(records, tracked, nil) }

// SavWith is Sav with a ScriptableSystemsContainer node holding systems, such as Build.Node
// returns, unless systems is nil.
func SavWith(records []Record, tracked uint32, systems []byte) []byte {
	fillerBlock := append([]byte{0x66}, append(Put32(nil, 9), 'a', 'b', 2, 0, 0x10, 'x')...)

	dummy := append(Put32(nil, 1), "pad!"...)
	journal := journalNode(records, tracked)
	stream := append(append(append([]byte{}, dummy...), journal...), systems...)
	split := len(dummy) + 10

	c1, d1 := literalChunk(stream[:split])
	c2, d2 := literalChunk(stream[split:])
	c3 := Chunk4ZLX(fillerBlock, 4+13)
	chunks := [][]byte{c1, c2, c3}
	decomps := []int{d1, d2, 4 + 13}

	var out bytes.Buffer
	out.WriteString("VASC")
	out.Write(Put32(nil, 269))
	out.Write(Put32(nil, 2020))
	out.WriteByte(0)
	out.Write(Put32(nil, 1))
	out.Write(Put32(nil, 2))
	out.Write(Put32(nil, 3))
	out.WriteString("FZLC")
	out.Write(Put32(nil, uint32(len(chunks))))
	table := make([]byte, 0x100*12)
	off := firstChunk
	for i, c := range chunks {
		e := Put32(Put32(Put32(nil, uint32(off)), uint32(len(c))), uint32(decomps[i]))
		copy(table[i*12:], e)
		off += len(c)
	}
	out.Write(table)
	for _, c := range chunks {
		out.Write(c)
	}

	nodes := []node{
		{"Pad", firstChunk, len(dummy)},
		{"JournalManager", firstChunk + len(dummy), len(journal)},
		{"Filler", firstChunk + len(stream), 4 + 13},
	}
	if systems != nil {
		nodes = append(nodes, node{"ScriptableSystemsContainer", firstChunk + len(dummy) + len(journal), len(systems)})
	}
	table0 := out.Len()
	out.WriteString("EDON")
	out.Write(packed(len(nodes)))
	for _, n := range nodes {
		out.Write(packed(-len(n.name)))
		out.WriteString(n.name)
		for _, v := range []int{-1, -1, n.offset, n.size} {
			out.Write(Put32(nil, uint32(int32(v))))
		}
	}
	out.Write(Put32(nil, uint32(table0)))
	out.WriteString("ENOD")
	return out.Bytes()
}

// Write creates the save folder name under root and returns its path. saved is the time the
// game is taken to have written sav.dat.
func Write(t *testing.T, root, name string, meta string, sav []byte, saved time.Time) string {
	t.Helper()
	dir := filepath.Join(root, name)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "metadata.9.json"), []byte(meta), 0o644); err != nil {
		t.Fatal(err)
	}
	savDat := filepath.Join(dir, "sav.dat")
	if err := os.WriteFile(savDat, sav, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(savDat, saved, saved); err != nil {
		t.Fatal(err)
	}
	return dir
}

// Sidecar returns a metadata.9.json with the given fields and made-up others.
func Sidecar(name, ts, playthrough, trackedQuestEntry string) string {
	return fmt.Sprintf(`{"RootType":"saveMetadataContainer","Data":{"metadata":{
		"name":%q,"timestampString":%q,"playthroughID":%q,
		"trackedQuestEntry":%q,"trackedQuest":"LocKey#1","mainQuest":"LocKey#2","locationName":"LocKey#3",
		"playerPosition":{"X":1.5,"Y":-2.5,"Z":3},"finishedQuests":"made_one made_two ","playTime":12.5,
		"level":11.0,"streetCred":6.0,"lifePath":"MadeUpPath","difficulty":"MadeUpDifficulty","bodyGender":"Female","brainGender":"Female",
		"gameVersion":2020,"saveVersion":269,"buildPatch":"0.1"}}}`,
		name, ts, playthrough, trackedQuestEntry)
}
