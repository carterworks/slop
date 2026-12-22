package luatable

import (
	"fmt"
	"strings"
	"testing"
)

// maxSource is the most of a script the Noita plugin reads.
const maxSource = 2 << 20

// The worst sources of the largest size the plugin reads, one per limit, must each stay within a
// fixed amount of memory however they are shaped.
func TestMemoryIsBoundedForTheLargestSources(t *testing.T) {
	var fields strings.Builder
	for i := 0; fields.Len() < maxSource-64; i++ {
		fmt.Fprintf(&fields, "f%d = \"x\", ", i)
	}
	sources := map[string]string{
		"tokens":    "things = { " + strings.Repeat("a ", maxSource/2),
		"brackets":  "things = { " + strings.Repeat("(", maxSource),
		"commas":    "things = { { id = \"A\" " + strings.Repeat(",", maxSource) + "} }",
		"records":   "things = { " + strings.Repeat("{},", maxSource/3) + "}",
		"fields":    "things = { { " + fields.String() + "} }",
		"strings":   "things = { { id = \"" + strings.Repeat("\\65", maxSource/3) + "\" } }",
		"constants": strings.Repeat("A = 1\n", maxSource/6),
	}
	const budget = 32 << 20
	for name, src := range sources {
		stats := testing.Benchmark(func(b *testing.B) {
			b.ReportAllocs()
			for range b.N {
				Records([]byte(src), "things")
				Numbers([]byte(src))
			}
		})
		if got := stats.AllocedBytesPerOp(); got > budget {
			t.Errorf("%s: %d MB allocated, more than %d", name, got>>20, budget>>20)
		} else {
			t.Logf("%s: %.1f MB", name, float64(got)/(1<<20))
		}
	}
}
