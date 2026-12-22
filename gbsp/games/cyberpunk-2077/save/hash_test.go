package save

import "testing"

func TestHash(t *testing.T) {
	for _, c := range []struct {
		in   string
		want uint32
	}{
		{"", 0x2da2c601},
		{"a", 0xaba6e309},
		{"ab", 0xddf00a6b},
		{"abc", 0xbb679eea},
		{"abcd", 0x32195fd3},
		{"abcde", 0x32b5e9d9},
		{"quests/made_main/act_one/errand/harbour/wait_a_day", 0x3b530d99},
	} {
		if got := Hash(c.in); got != c.want {
			t.Errorf("Hash(%q) = %#x, want %#x", c.in, got, c.want)
		}
	}
}
