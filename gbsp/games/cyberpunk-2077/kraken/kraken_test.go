package kraken_test

import (
	"bytes"
	"errors"
	"math/rand/v2"
	"strings"
	"testing"

	"gbsp/games/cyberpunk-2077/kraken"
)

const blockSize = 0x40000

func TestDecompressBlockFraming(t *testing.T) {
	uncompressed := []byte{0x4c, 0x06}
	compressed := []byte{0x8c, 0x06}
	memset := []byte{0x07, 0xff, 0xff}

	tests := []struct {
		name string
		src  []byte
		want []byte
	}{
		{
			name: "uncompressed blocks",
			src: concat(uncompressed, bytes.Repeat([]byte{0xab}, blockSize),
				uncompressed, []byte("tail")),
			want: concat(bytes.Repeat([]byte{0xab}, blockSize), []byte("tail")),
		},
		{
			name: "memset quantum",
			src:  concat(compressed, memset, []byte{0x5a}),
			want: bytes.Repeat([]byte{0x5a}, 1000),
		},
		{
			name: "stored quantum",
			src:  concat(compressed, []byte{0x00, 0x00, 0x04}, []byte("hello")),
			want: []byte("hello"),
		},
		{
			name: "memset then stored across a block boundary",
			src: concat(compressed, memset, []byte{0x01},
				compressed, []byte{0x00, 0x00, 0x02}, []byte("end")),
			want: concat(bytes.Repeat([]byte{0x01}, blockSize), []byte("end")),
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := kraken.Decompress(tt.src, len(tt.want))
			if err != nil {
				t.Fatal(err)
			}
			if !bytes.Equal(got, tt.want) {
				t.Fatalf("got %d bytes %.16x..., want %d bytes %.16x...", len(got), got, len(tt.want), tt.want)
			}
		})
	}
}

func TestDecompressRejectsMalformedFraming(t *testing.T) {
	tests := []struct {
		name    string
		src     []byte
		size    int
		wantErr string
	}{
		{"empty", nil, 1, ""},
		{"trailing bytes", []byte{0x8c, 0x06, 0x07, 0xff, 0xff, 0x00, 0x00}, 4, ""},
		{"short stored quantum", []byte{0x8c, 0x06, 0x00, 0x00, 0x04, 'h', 'i'}, 5, ""},
		{"quantum larger than block", []byte{0x8c, 0x06, 0x00, 0x00, 0x05, 'h', 'e', 'l', 'l', 'o', '!'}, 5, ""},
		{"bad block header", []byte{0x8d, 0x06, 0x07, 0xff, 0xff, 0x00}, 4, ""},
		{"Mermaid", []byte{0x8c, 0x0a, 0x07, 0xff, 0xff, 0x00}, 4, "Mermaid"},
		{"Leviathan", []byte{0x8c, 0x0c, 0x07, 0xff, 0xff, 0x00}, 4, "Leviathan"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, err := kraken.Decompress(tt.src, tt.size)
			if err == nil {
				t.Fatal("no error")
			}
			if !strings.Contains(err.Error(), tt.wantErr) {
				t.Fatalf("error %q does not name %q", err, tt.wantErr)
			}
		})
	}
}

func TestDecompressRejectsRandomInput(t *testing.T) {
	if _, err := kraken.Decompress(nil, 0); err != nil {
		t.Fatalf("empty output from empty input: %v", err)
	}
	rng := rand.New(rand.NewPCG(1, 2))
	for i := range 20000 {
		size := 1 + rng.IntN(1<<18)
		body := make([]byte, rng.IntN(4096))
		for j := range body {
			body[j] = byte(rng.Uint32())
		}
		// Most cases carry a valid block and quantum header so the garbage
		// reaches the entropy and LZ decoders instead of failing on framing.
		src := body
		if i%8 != 0 {
			n := len(body) - 1
			src = concat([]byte{0x8c, 0x06, byte(n >> 16 & 3), byte(n >> 8), byte(n)}, body)
		}
		if _, err := kraken.Decompress(src, size); err == nil && len(body) < size/2 {
			t.Fatalf("case %d: %d random bytes decoded to %d without error", i, len(src), size)
		}
	}
}

func concat(parts ...[]byte) []byte {
	return bytes.Join(parts, nil)
}

func TestDecompressRejectsSizeTheInputCannotProduce(t *testing.T) {
	memsetBlock := []byte{0x8c, 0x06, 0x07, 0xff, 0xff, 0x00}
	if _, err := kraken.Decompress(concat(memsetBlock, memsetBlock), 2*blockSize); err != nil {
		t.Fatalf("two memset blocks, the densest input: %v", err)
	}
	for _, size := range []int{0xfffffff0, 1 << 31} {
		if _, err := kraken.Decompress(concat(memsetBlock, memsetBlock), size); !errors.Is(err, kraken.ErrCorrupt) {
			t.Errorf("size %d from 12 bytes: %v, want ErrCorrupt", size, err)
		}
	}
}
