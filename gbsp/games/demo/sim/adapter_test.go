package sim

import "testing"

func TestAHeadingNeverRoundsUpToAFullTurn(t *testing.T) {
	for in, want := range map[float64]float64{0: 0, 359.994: 359.99, 359.996: 0, 90.004: 90} {
		if got := roundHeading(in); got != want {
			t.Errorf("roundHeading(%v) = %v, want %v", in, got, want)
		}
	}
}
