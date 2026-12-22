package island

import (
	"crypto/sha256"
	"encoding/binary"
	"fmt"
	"math"
	"os"
	"path/filepath"

	"gbsp/games/big-walk/unity"
)

// Coordinates are the game's own, as its GPS device and its signs show them. The world position
// is turned North degrees about the vertical, clockwise seen from above, to (x', z'); then
// X = XAt + ⌊x'⌋ and Z = ZAt + ⌊−z'⌋, and a sign writes them "Z<Separator>X".
type Coordinates struct {
	North     float64 `json:"north"`
	XAt       int32   `json:"xAt"`
	ZAt       int32   `json:"zAt"`
	Separator string  `json:"separator"`
}

// The rule is not in the game's data but in its compiled code: GPSTracker's GetX and GetZ, and
// CoordinatesHelper's GetCoordinateString, which joins them. Each is read only if its code has
// exactly the shape it had when the rule was worked out from it: the same bytes, apart from the
// holes, the four-byte fields that hold addresses, which move with every build, and the constants
// read here. Code of another shape is refused rather than guessed at.
type shape struct {
	size  int
	holes []int
	sum   string
}

const (
	angleHole  = 0
	engineHole = 1
	oneHole    = 2
)

var (
	// holes: the angle, the engine's quaternion call, the constant 1, Math.Floor, the offset.
	getXShape = shape{0xe0, []int{0x32, 0x38, 0x9b, 0xbd, 0xd6}, "1083c9e13ea0e5dd43079a3e96b2e9520bacfff6de7142ea14c6789dce990301"}
	// holes: the angle, the engine's call, the constant 1, the sign mask, Math.Floor, the offset.
	getZShape = shape{0xf1, []int{0x32, 0x38, 0x63, 0xc4, 0xce, 0xe7}, "9b9d504882e000bb5f891a6613f322d70d04d61ad21d3da06e9b7a345222d9e1"}
	// holes: GetX, GetZ, two Int32.ToString, the separator's slot, String.Concat.
	stringShape = shape{0xa1, []int{0x26, 0x4e, 0x60, 0x7e, 0x85, 0x9d}, "f764903ce56a0d56165a7ec1c157da86d708b7746270adc6ddc5de42cf51256c"}
)

const literalUsage = 5

// ReadCoordinates reads the game's coordinates from its compiled code and its metadata.
func ReadCoordinates(install string) (Coordinates, error) {
	_, metaPath, err := Files(install)
	if err != nil {
		return Coordinates{}, err
	}
	metaBytes, err := os.ReadFile(metaPath)
	if err != nil {
		return Coordinates{}, err
	}
	f, err := os.Open(filepath.Join(install, "GameAssembly.dll"))
	if err != nil {
		return Coordinates{}, err
	}
	defer f.Close()
	return readCoordinates(f, metaBytes)
}

func readCoordinates(code interface {
	ReadAt([]byte, int64) (int, error)
}, metaBytes []byte) (Coordinates, error) {
	meta, err := unity.ParseMetadata(metaBytes)
	if err != nil {
		return Coordinates{}, err
	}
	c, err := unity.OpenCode(code)
	if err != nil {
		return Coordinates{}, err
	}
	module, err := c.Module(assembly + ".dll")
	if err != nil {
		return Coordinates{}, err
	}
	function := func(class, method string, s shape) (uint64, []uint32, error) {
		t, err := meta.Type("", class)
		if err != nil {
			return 0, nil, err
		}
		token, err := meta.Method(t, method)
		if err != nil {
			return 0, nil, err
		}
		va, err := c.Function(module, token)
		if err != nil {
			return 0, nil, err
		}
		b, err := c.At(va, s.size)
		if err != nil {
			return 0, nil, err
		}
		holes := make([]uint32, len(s.holes))
		for i, at := range s.holes {
			holes[i] = binary.LittleEndian.Uint32(b[at:])
			clear(b[at : at+4])
		}
		if sum := sha256.Sum256(b); fmt.Sprintf("%x", sum) != s.sum {
			return 0, nil, fmt.Errorf("%w: %s.%s is not the code GBSP knows", unity.ErrFormat, class, method)
		}
		return va, holes, nil
	}
	// A rip-relative operand ends its instruction, so its target is counted from the hole's end.
	target := func(va uint64, s shape, hole int, holes []uint32) uint64 {
		return va + uint64(s.holes[hole]) + 4 + uint64(int64(int32(holes[hole])))
	}
	float := func(va uint64) (uint32, error) {
		b, err := c.At(va, 4)
		if err != nil {
			return 0, err
		}
		return binary.LittleEndian.Uint32(b), nil
	}

	xAt, xHoles, err := function("GPSTracker", "GetX", getXShape)
	if err != nil {
		return Coordinates{}, err
	}
	zAt, zHoles, err := function("GPSTracker", "GetZ", getZShape)
	if err != nil {
		return Coordinates{}, err
	}
	sAt, sHoles, err := function("CoordinatesHelper", "GetCoordinateString", stringShape)
	if err != nil {
		return Coordinates{}, err
	}
	if xHoles[angleHole] != zHoles[angleHole] || xHoles[angleHole]>>31 != 0 {
		return Coordinates{}, fmt.Errorf("%w: GetX and GetZ turn by different angles", unity.ErrFormat)
	}
	if target(xAt, getXShape, engineHole, xHoles) != target(zAt, getZShape, engineHole, zHoles) {
		return Coordinates{}, fmt.Errorf("%w: GetX and GetZ call different engine functions", unity.ErrFormat)
	}
	for _, check := range []struct {
		at   uint64
		want uint32
	}{
		{target(xAt, getXShape, oneHole, xHoles), math.Float32bits(1)},
		{target(zAt, getZShape, oneHole, zHoles), math.Float32bits(1)},
		{target(zAt, getZShape, 3, zHoles), 0x80000000},
	} {
		if v, err := float(check.at); err != nil || v != check.want {
			return Coordinates{}, fmt.Errorf("%w: a constant of GetX or GetZ is not what GBSP knows", unity.ErrFormat)
		}
	}
	for _, f := range []uint64{target(xAt, getXShape, 3, xHoles), target(zAt, getZShape, 4, zHoles)} {
		if err := isFloor(c, f); err != nil {
			return Coordinates{}, err
		}
	}
	if target(sAt, stringShape, 0, sHoles) != xAt || target(sAt, stringShape, 1, sHoles) != zAt {
		return Coordinates{}, fmt.Errorf("%w: GetCoordinateString does not call GetX and GetZ", unity.ErrFormat)
	}
	slot, err := c.Slot(target(sAt, stringShape, 4, sHoles))
	if err != nil {
		return Coordinates{}, err
	}
	if slot&1 != 1 || slot>>29 != literalUsage {
		return Coordinates{}, fmt.Errorf("%w: the separator is not a string literal", unity.ErrFormat)
	}
	separator, err := meta.Literal(uint32(slot&0x1FFFFFFF) >> 1)
	if err != nil {
		return Coordinates{}, err
	}
	north := float64(math.Float32frombits(xHoles[angleHole])) * 180 / math.Pi
	if !(north > -360 && north < 360) || len(separator) > 8 {
		return Coordinates{}, fmt.Errorf("%w: the coordinates' constants are out of range", unity.ErrFormat)
	}
	return Coordinates{
		North:     math.Round(north*1e4) / 1e4,
		XAt:       int32(xHoles[len(xHoles)-1]),
		ZAt:       int32(zHoles[len(zHoles)-1]),
		Separator: separator,
	}, nil
}

// isFloor checks that a call goes to Math.Floor: IL2CPP's stub that, on a CPU with SSE4.1, jumps
// to roundsd with rounding toward minus infinity.
func isFloor(c *unity.Code, va uint64) error {
	stub, err := c.At(va, 13)
	if err != nil {
		return err
	}
	if stub[0] != 0x83 || stub[1] != 0x3D || stub[6] != 0x02 || stub[7] != 0x0F || stub[8] != 0x8D {
		return fmt.Errorf("%w: the coordinates are not rounded by the Math.Floor GBSP knows", unity.ErrFormat)
	}
	round, err := c.At(va+13+uint64(int64(int32(binary.LittleEndian.Uint32(stub[9:])))), 7)
	if err != nil {
		return err
	}
	// roundsd xmm0, xmm0, imm; ret: imm's low bits 01 round down.
	if round[0] != 0x66 || round[1] != 0x0F || round[2] != 0x3A || round[3] != 0x0B || round[4] != 0xC0 || round[5]&3 != 1 || round[6] != 0xC3 {
		return fmt.Errorf("%w: the coordinates are not rounded down", unity.ErrFormat)
	}
	return nil
}
