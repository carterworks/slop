package core

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"maps"
	"os"
	"slices"
)

// Fingerprint digests extra and the files as they are now, so that a cache built from them is
// stale when one is added, removed, renamed, resized or touched. files maps the name to digest
// to the path to stat, which lets a caller leave out the folder the files happen to be in. It
// does not depend on the order of the map, and fails if a file cannot be stat'ed.
func Fingerprint(files map[string]string, extra ...string) (string, error) {
	h := sha256.New()
	for _, e := range extra {
		fmt.Fprintf(h, "%s\x00", e)
	}
	for _, name := range slices.Sorted(maps.Keys(files)) {
		info, err := os.Stat(files[name])
		if err != nil {
			return "", err
		}
		fmt.Fprintf(h, "%s\x00%d\x00%d\x00", name, info.Size(), info.ModTime().UnixNano())
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}
