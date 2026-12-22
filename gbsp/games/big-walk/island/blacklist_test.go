package island

import (
	"encoding/binary"
	"testing"
	"time"
)

// A run of counts down to zero matches at every length; each must be given up early.
func TestABlacklistSearchOverCountdownsIsQuick(t *testing.T) {
	const k = 1 << 18
	fields := make([]byte, 0, 4*k+4)
	for i := k; i >= 0; i-- {
		fields = binary.LittleEndian.AppendUint32(fields, uint32(i))
	}
	fields = append(fields, 0, 0, 0, 0)
	start := time.Now()
	blacklistOf(fields, map[int32]string{100: "made up"})
	if took := time.Since(start); took > time.Second {
		t.Fatalf("took %v", took)
	}
}
