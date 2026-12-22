package save

import "testing"

func TestLZ4OverlappingMatch(t *testing.T) {
	block := []byte{0x26, 'a', 'b', 2, 0, 0x10, 'x'}
	got := make([]byte, 13)
	if err := lz4Decode(got, block); err != nil {
		t.Fatal(err)
	}
	if want := "ababababababx"; string(got) != want {
		t.Fatalf("got %q, want %q", got, want)
	}
}

func TestLZ4RejectsCorruptBlocks(t *testing.T) {
	for name, c := range map[string]struct {
		block []byte
		size  int
	}{
		"literals past end":   {[]byte{0x50, 'a'}, 5},
		"offset before start": {[]byte{0x11, 'a', 5, 0}, 9},
		"zero offset":         {[]byte{0x11, 'a', 0, 0}, 9},
		"truncated offset":    {[]byte{0x11, 'a', 1}, 9},
		"output too long":     {[]byte{0x1f, 'a', 1, 0, 0xff}, 4},
		"output too short":    {[]byte{0x10, 'a'}, 4},
		"impossible ratio":    {[]byte{0x10, 'a'}, 1 << 20},
	} {
		if err := lz4Decode(make([]byte, c.size), c.block); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
}
