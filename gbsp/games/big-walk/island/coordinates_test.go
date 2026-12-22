package island

import (
	"bytes"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"fmt"
	"math"
	"runtime"
	"testing"

	"gbsp/games/big-walk/unity"
	"gbsp/games/big-walk/unity/unitytest"
)

const (
	base      = 0x180000000
	textAt    = 0x1000
	rdataAt   = 0x10000
	dataAt    = 0x20000
	floorAt   = textAt + 0x400
	oneAt     = rdataAt + 0x40
	signAt    = rdataAt + 0x44
	slotAt    = dataAt + 0x40
	moduleAt  = dataAt
	tableAt   = dataAt + 0x20
	functions = textAt
)

// madeUpCode is a GameAssembly.dll whose three functions are filler bytes with their holes
// filled in as the real ones are, and the shapes that match them.
func madeUpCode(angle float32, xAt, zAt int32, roundMode byte) ([]byte, [3]shape) {
	text := bytes.Repeat([]byte{0x90}, 0x500)
	shapes := [3]shape{{size: 0xe0, holes: getXShape.holes}, {size: 0xf1, holes: getZShape.holes}, {size: 0xa1, holes: stringShape.holes}}
	starts := [3]uint64{base + functions, base + functions + 0x100, base + functions + 0x200}
	fill := func(f int, hole int, value uint32) {
		at := int(starts[f]-base-textAt) + shapes[f].holes[hole]
		binary.LittleEndian.PutUint32(text[at:], value)
	}
	relative := func(f, hole int, to uint64) uint32 {
		return uint32(int32(int64(to) - int64(starts[f]+uint64(shapes[f].holes[hole])+4)))
	}
	engine := uint64(base + rdataAt + 0x80)
	fill(0, 0, math.Float32bits(angle))
	fill(0, 1, relative(0, 1, engine))
	fill(0, 2, relative(0, 2, base+oneAt))
	fill(0, 3, relative(0, 3, base+floorAt))
	fill(0, 4, uint32(xAt))
	fill(1, 0, math.Float32bits(angle))
	fill(1, 1, relative(1, 1, engine))
	fill(1, 2, relative(1, 2, base+oneAt))
	fill(1, 3, relative(1, 3, base+signAt))
	fill(1, 4, relative(1, 4, base+floorAt))
	fill(1, 5, uint32(zAt))
	fill(2, 0, relative(2, 0, starts[0]))
	fill(2, 1, relative(2, 1, starts[1]))
	fill(2, 4, relative(2, 4, base+slotAt))
	for f, s := range shapes {
		b := bytes.Clone(text[starts[f]-base-textAt:][:s.size])
		for _, h := range s.holes {
			clear(b[h : h+4])
		}
		shapes[f].sum = fmt.Sprintf("%x", sha256.Sum256(b))
	}
	// Math.Floor's stub: cmp [rip+x], 2; jge to roundsd xmm0, xmm0, mode; ret.
	stub := []byte{0x83, 0x3D, 0, 0, 0, 0, 0x02, 0x0F, 0x8D, 0x20, 0, 0, 0}
	copy(text[floorAt-textAt:], stub)
	copy(text[floorAt-textAt+13+0x20:], []byte{0x66, 0x0F, 0x3A, 0x0B, 0xC0, roundMode, 0xC3})

	rdata := make([]byte, 0x100)
	copy(rdata[0x10:], "\x00Assembly-CSharp.dll\x00")
	binary.LittleEndian.PutUint32(rdata[0x40:], math.Float32bits(1))
	binary.LittleEndian.PutUint32(rdata[0x44:], 0x80000000)
	data := make([]byte, 0x100)
	binary.LittleEndian.PutUint64(data[0:], base+rdataAt+0x11)
	binary.LittleEndian.PutUint32(data[8:], 3)
	binary.LittleEndian.PutUint64(data[16:], base+tableAt)
	for i, s := range starts {
		binary.LittleEndian.PutUint64(data[0x20+8*i:], s)
	}
	binary.LittleEndian.PutUint64(data[0x40:], literalUsage<<29|1<<1|1)
	return unitytest.PE(base, []unitytest.Section{
		{Name: ".text", Address: textAt, Data: text, Code: true},
		{Name: ".rdata", Address: rdataAt, Data: rdata},
		{Name: ".data", Address: dataAt, Data: data},
	}), shapes
}

var madeUpMeta = unitytest.Metadata([]unitytest.Type{
	{Name: "GPSTracker", Methods: []string{"GetX", "GetZ"}},
	{Name: "CoordinatesHelper", Methods: []string{"GetCoordinateString"}},
}, "x", " / ")

func withShapes(t *testing.T, s [3]shape) {
	was := [3]shape{getXShape, getZShape, stringShape}
	getXShape, getZShape, stringShape = s[0], s[1], s[2]
	t.Cleanup(func() { getXShape, getZShape, stringShape = was[0], was[1], was[2] })
}

func TestTheGamesCoordinatesAreReadFromItsCode(t *testing.T) {
	code, shapes := madeUpCode(math.Pi/6, 120, -340, 9)
	withShapes(t, shapes)
	got, err := readCoordinates(bytes.NewReader(code), madeUpMeta)
	if err != nil {
		t.Fatal(err)
	}
	if want := (Coordinates{North: 30, XAt: 120, ZAt: -340, Separator: " / "}); got != want {
		t.Fatalf("got %+v, want %+v", got, want)
	}
}

func TestCodeOfAnotherShapeOrRoundingIsRefused(t *testing.T) {
	code, shapes := madeUpCode(math.Pi/6, 120, -340, 9)
	changed := bytes.Clone(code)
	changed[0x400+0x10]++
	withShapes(t, shapes)
	if _, err := readCoordinates(bytes.NewReader(changed), madeUpMeta); !errors.Is(err, unity.ErrFormat) {
		t.Errorf("changed code: %v", err)
	}
	nearest, shapes := madeUpCode(math.Pi/6, 120, -340, 8)
	withShapes(t, shapes)
	if _, err := readCoordinates(bytes.NewReader(nearest), madeUpMeta); !errors.Is(err, unity.ErrFormat) {
		t.Errorf("rounding to the nearest: %v", err)
	}
}

func TestATableNearTheTopOfMemoryIsRefusedNotAllocated(t *testing.T) {
	code, shapes := madeUpCode(math.Pi/6, 120, -340, 9)
	withShapes(t, shapes)
	at := bytes.Index(code, binary.LittleEndian.AppendUint64(nil, base+tableAt))
	binary.LittleEndian.PutUint64(code[at:], math.MaxUint64-7)
	binary.LittleEndian.PutUint32(code[at-8:], 0x30000000)
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	_, err := readCoordinates(bytes.NewReader(code), madeUpMeta)
	runtime.ReadMemStats(&after)
	if err == nil {
		t.Fatal("a table at the top of memory was read")
	}
	if grew := after.TotalAlloc - before.TotalAlloc; grew > 64<<20 {
		t.Fatalf("a length from the file allocated %d bytes", grew)
	}
}
