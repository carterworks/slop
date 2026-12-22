package main

import (
	"errors"
	"slices"
	"strings"
)

// qrBlocks is error correction level M for versions 1 to 6, whose blocks are all one size.
// Stopping at 6 holds 106 bytes, plenty for a URL, and spares the version information that
// version 7 and up carry.
var qrBlocks = [...]struct{ count, data, ec int }{
	{1, 16, 10}, {1, 28, 16}, {1, 44, 26}, {2, 32, 18}, {2, 43, 24}, {4, 27, 16},
}

// qrCode draws text as a QR code in half-block characters, two module rows to a character so that
// modules come out roughly square. Light modules are the blocks: on a terminal's dark
// background that gives the dark-on-light code phone cameras expect.
func qrCode(text string) (string, error) {
	version := 0
	for v, b := range qrBlocks {
		if len(text) <= b.count*b.data-2 {
			version = v + 1
			break
		}
	}
	if version == 0 {
		return "", errors.New("too long for a QR code of version 6")
	}
	g := newQRGrid(version)
	g.place(qrCodewords(text, qrBlocks[version-1]))
	g.chooseMask()

	const quiet = 4
	light := func(x, y int) bool { return x < 0 || y < 0 || x >= g.size || y >= g.size || !g.dark[y][x] }
	var out strings.Builder
	for y := -quiet; y < g.size+quiet; y += 2 {
		for x := -quiet; x < g.size+quiet; x++ {
			switch top, bottom := light(x, y), light(x, y+1); {
			case top && bottom:
				out.WriteRune('█')
			case top:
				out.WriteRune('▀')
			case bottom:
				out.WriteRune('▄')
			default:
				out.WriteRune(' ')
			}
		}
		out.WriteByte('\n')
	}
	return out.String(), nil
}

func qrCodewords(text string, b struct{ count, data, ec int }) []byte {
	var bits []bool
	put := func(value, n int) {
		for i := n - 1; i >= 0; i-- {
			bits = append(bits, value>>i&1 == 1)
		}
	}
	put(0b0100, 4)
	put(len(text), 8)
	for i := range len(text) {
		put(int(text[i]), 8)
	}
	capacity := b.count * b.data * 8
	put(0, min(4, capacity-len(bits)))
	put(0, (8-len(bits)%8)%8)
	for pad := 0xEC; len(bits) < capacity; pad ^= 0xEC ^ 0x11 {
		put(pad, 8)
	}
	data := make([]byte, len(bits)/8)
	for i, bit := range bits {
		if bit {
			data[i/8] |= 0x80 >> (i % 8)
		}
	}

	var out, ec []byte
	for i := range b.data {
		for block := range b.count {
			out = append(out, data[block*b.data+i])
		}
	}
	divisor := rsDivisor(b.ec)
	for block := range b.count {
		ec = append(ec, rsRemainder(data[block*b.data:(block+1)*b.data], divisor)...)
	}
	for i := range b.ec {
		for block := range b.count {
			out = append(out, ec[block*b.ec+i])
		}
	}
	return out
}

func gfMul(x, y byte) byte {
	var z int
	for i := 7; i >= 0; i-- {
		z = z<<1 ^ (z>>7)*0x11D
		z ^= int(y>>i&1) * int(x)
	}
	return byte(z)
}

// rsDivisor is the generator polynomial (x - 1)(x - 2)…(x - 2^(degree-1)) without its leading 1.
func rsDivisor(degree int) []byte {
	result := make([]byte, degree)
	result[degree-1] = 1
	root := byte(1)
	for range degree {
		for j := range result {
			result[j] = gfMul(result[j], root)
			if j+1 < degree {
				result[j] ^= result[j+1]
			}
		}
		root = gfMul(root, 2)
	}
	return result
}

func rsRemainder(data, divisor []byte) []byte {
	result := make([]byte, len(divisor))
	for _, b := range data {
		factor := b ^ result[0]
		copy(result, result[1:])
		result[len(result)-1] = 0
		for i, c := range divisor {
			result[i] ^= gfMul(c, factor)
		}
	}
	return result
}

type qrGrid struct {
	size        int
	dark, fixed [][]bool
}

func newQRGrid(version int) *qrGrid {
	g := &qrGrid{size: 17 + 4*version}
	for range g.size {
		g.dark = append(g.dark, make([]bool, g.size))
		g.fixed = append(g.fixed, make([]bool, g.size))
	}
	for i := range g.size {
		g.set(6, i, i%2 == 0)
		g.set(i, 6, i%2 == 0)
	}
	for _, c := range [][2]int{{3, 3}, {g.size - 4, 3}, {3, g.size - 4}} {
		for dy := -4; dy <= 4; dy++ {
			for dx := -4; dx <= 4; dx++ {
				x, y := c[0]+dx, c[1]+dy
				if x >= 0 && y >= 0 && x < g.size && y < g.size {
					d := max(abs(dx), abs(dy))
					g.set(x, y, d != 2 && d != 4)
				}
			}
		}
	}
	if version > 1 {
		c := g.size - 7
		for dy := -2; dy <= 2; dy++ {
			for dx := -2; dx <= 2; dx++ {
				g.set(c+dx, c+dy, max(abs(dx), abs(dy)) != 1)
			}
		}
	}
	g.drawFormat(0)
	return g
}

func abs(n int) int { return max(n, -n) }

func (g *qrGrid) set(x, y int, dark bool) {
	g.dark[y][x] = dark
	g.fixed[y][x] = true
}

func (g *qrGrid) drawFormat(mask int) {
	data := mask // level M's two bits are 00
	rem := data
	for range 10 {
		rem = rem<<1 ^ (rem>>9)*0x537
	}
	bits := (data<<10 | rem) ^ 0x5412
	bit := func(i int) bool { return bits>>i&1 == 1 }
	for i := range 6 {
		g.set(8, i, bit(i))
	}
	g.set(8, 7, bit(6))
	g.set(8, 8, bit(7))
	g.set(7, 8, bit(8))
	for i := 9; i < 15; i++ {
		g.set(14-i, 8, bit(i))
	}
	for i := range 8 {
		g.set(g.size-1-i, 8, bit(i))
	}
	for i := 8; i < 15; i++ {
		g.set(8, g.size-15+i, bit(i))
	}
	g.set(8, g.size-8, true)
}

func (g *qrGrid) place(codewords []byte) {
	i := 0
	for right := g.size - 1; right >= 1; right -= 2 {
		if right == 6 {
			right = 5
		}
		for vert := range g.size {
			for j := range 2 {
				x, y := right-j, vert
				if (right+1)&2 == 0 {
					y = g.size - 1 - vert
				}
				if !g.fixed[y][x] && i < len(codewords)*8 {
					g.dark[y][x] = codewords[i/8]>>(7-i%8)&1 == 1
					i++
				}
			}
		}
	}
}

var qrMasks = [8]func(x, y int) bool{
	func(x, y int) bool { return (x+y)%2 == 0 },
	func(x, y int) bool { return y%2 == 0 },
	func(x, y int) bool { return x%3 == 0 },
	func(x, y int) bool { return (x+y)%3 == 0 },
	func(x, y int) bool { return (x/3+y/2)%2 == 0 },
	func(x, y int) bool { return x*y%2+x*y%3 == 0 },
	func(x, y int) bool { return (x*y%2+x*y%3)%2 == 0 },
	func(x, y int) bool { return ((x+y)%2+x*y%3)%2 == 0 },
}

func (g *qrGrid) applyMask(mask int) {
	for y := range g.size {
		for x := range g.size {
			if !g.fixed[y][x] && qrMasks[mask](x, y) {
				g.dark[y][x] = !g.dark[y][x]
			}
		}
	}
}

func (g *qrGrid) chooseMask() {
	best, lowest := 0, -1
	for mask := range qrMasks {
		g.applyMask(mask)
		g.drawFormat(mask)
		if p := g.penalty(); lowest < 0 || p < lowest {
			best, lowest = mask, p
		}
		g.applyMask(mask)
	}
	g.applyMask(best)
	g.drawFormat(best)
}

func (g *qrGrid) penalty() int {
	score, darkCount := 0, 0
	finderLike := [][]bool{
		{true, false, true, true, true, false, true, false, false, false, false},
		{false, false, false, false, true, false, true, true, true, false, true},
	}
	for i := range g.size {
		row, col := make([]bool, g.size), make([]bool, g.size)
		for j := range g.size {
			row[j], col[j] = g.dark[i][j], g.dark[j][i]
		}
		for _, line := range [][]bool{row, col} {
			run := 1
			for j := 1; j <= len(line); j++ {
				if j < len(line) && line[j] == line[j-1] {
					run++
					continue
				}
				if run >= 5 {
					score += run - 2
				}
				run = 1
			}
			for j := 0; j+11 <= len(line); j++ {
				for _, pattern := range finderLike {
					if slices.Equal(line[j:j+11], pattern) {
						score += 40
					}
				}
			}
		}
	}
	for y := range g.size {
		for x := range g.size {
			if g.dark[y][x] {
				darkCount++
			}
			if x > 0 && y > 0 {
				d := g.dark[y][x]
				if g.dark[y-1][x] == d && g.dark[y][x-1] == d && g.dark[y-1][x-1] == d {
					score += 3
				}
			}
		}
	}
	percent := darkCount * 100 / (g.size * g.size)
	return score + 10*(abs(percent-50)/5)
}
