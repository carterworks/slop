package kraken_test

import (
	"bufio"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"math/rand/v2"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"gbsp/games/cyberpunk-2077/archive"
	"gbsp/games/cyberpunk-2077/kraken"
)

// archiveDir returns archive/pc of the install named by GBSP_CYBERPUNK_DIR,
// or skips the test when it is unset.
func archiveDir(t *testing.T) string {
	t.Helper()
	dir := os.Getenv("GBSP_CYBERPUNK_DIR")
	if dir == "" {
		t.Skip("GBSP_CYBERPUNK_DIR is unset; point it at the Cyberpunk 2077 install to run tests against the real archives")
	}
	return filepath.Join(dir, "archive", "pc")
}

// digest is one line written by games/cyberpunk-2077/tools/oracle_digests.py.
type digest struct {
	archive string
	hash    uint64
	ordinal int
	size    int
	stored  string
	decoded string
}

func readDigests(t *testing.T, path string) []digest {
	t.Helper()
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	var ds []digest
	sc := bufio.NewScanner(f)
	for sc.Scan() {
		var d digest
		var hash string
		if _, err := fmt.Sscan(sc.Text(), &d.archive, &hash, &d.ordinal, &d.size, &d.stored, &d.decoded); err != nil {
			t.Fatalf("%s: %q: %v", path, sc.Text(), err)
		}
		if d.hash, err = strconv.ParseUint(strings.TrimPrefix(hash, "0x"), 16, 64); err != nil {
			t.Fatalf("%s: %q: %v", path, sc.Text(), err)
		}
		ds = append(ds, d)
	}
	if err := sc.Err(); err != nil {
		t.Fatal(err)
	}
	return ds
}

// segment is a Kraken segment found in the installed archives.
type segment struct {
	digest
	payload []byte
}

var errSkip = errors.New("not in this install")

// loadSegments reads the Kraken payload of each digest's segment, leaving
// out those whose archive, file or stored bytes differ in this install.
func loadSegments(t *testing.T, dir string, ds []digest, each func(segment)) (skipped int) {
	t.Helper()
	archives := map[string]*opened{}
	defer func() {
		for _, o := range archives {
			if o != nil {
				o.Close()
			}
		}
	}()
	for _, d := range ds {
		o, ok := archives[d.archive]
		if !ok {
			o = open(filepath.Join(dir, filepath.FromSlash(d.archive)))
			archives[d.archive] = o
		}
		payload, err := loadPayload(o, d)
		if errors.Is(err, errSkip) {
			skipped++
			continue
		}
		if err != nil {
			t.Fatalf("%s %#x/%d: %v", d.archive, d.hash, d.ordinal, err)
		}
		each(segment{d, payload})
	}
	return skipped
}

// opened is an archive and its raw file, which gives the tests a segment's
// stored bytes without the package exposing them.
type opened struct {
	*archive.Archive
	raw *os.File
}

func (o *opened) Close() { o.Archive.Close(); o.raw.Close() }

func open(path string) *opened {
	a, err := archive.Open(path)
	if err != nil {
		return nil
	}
	raw, err := os.Open(path)
	if err != nil {
		a.Close()
		return nil
	}
	return &opened{a, raw}
}

func loadPayload(o *opened, d digest) ([]byte, error) {
	if o == nil {
		return nil, errSkip
	}
	f, ok := o.File(d.hash)
	if !ok || d.ordinal >= len(f.Segments) {
		return nil, errSkip
	}
	seg := f.Segments[d.ordinal]
	stored := make([]byte, seg.Size)
	if _, err := o.raw.ReadAt(stored, int64(seg.Offset)); err != nil {
		return nil, err
	}
	if sum := sha256.Sum256(stored); hex.EncodeToString(sum[:]) != d.stored {
		return nil, errSkip
	}
	if len(stored) < 8 || string(stored[:4]) != "KARK" {
		return nil, errors.New("no KARK header")
	}
	if size := int(binary.LittleEndian.Uint32(stored[4:])); size != d.size {
		return nil, fmt.Errorf("KARK size %d, digest says %d", size, d.size)
	}
	return stored[8:], nil
}

// oracleDigests reads the digest list named by GBSP_KRAKEN_ORACLE_DIGESTS, or skips the test when
// it is unset. The list is taken from the game's files, so it is never committed.
func oracleDigests(t *testing.T) []digest {
	t.Helper()
	path := os.Getenv("GBSP_KRAKEN_ORACLE_DIGESTS")
	if path == "" {
		t.Skip("GBSP_KRAKEN_ORACLE_DIGESTS is unset; point it at the output of games/cyberpunk-2077/tools/oracle_digests.py")
	}
	return readDigests(t, path)
}

func TestMatchesOracleDigests(t *testing.T) {
	checkDigests(t, archiveDir(t), oracleDigests(t))
}

func checkDigests(t *testing.T, dir string, ds []digest) {
	t.Helper()
	var compared, mismatched, oracleFailed, bytes int
	var elapsed time.Duration
	skipped := loadSegments(t, dir, ds, func(s segment) {
		start := time.Now()
		out, err := kraken.Decompress(s.payload, s.size)
		elapsed += time.Since(start)
		if s.decoded == "ERROR" {
			oracleFailed++
			t.Logf("%s %#x/%d: the oracle failed; this decoder returned error %v", s.archive, s.hash, s.ordinal, err)
			return
		}
		compared++
		bytes += s.size
		if err != nil {
			mismatched++
			t.Errorf("%s %#x/%d: %v", s.archive, s.hash, s.ordinal, err)
			return
		}
		if sum := sha256.Sum256(out); hex.EncodeToString(sum[:]) != s.decoded {
			mismatched++
			t.Errorf("%s %#x/%d: SHA-256 %x, oracle %s", s.archive, s.hash, s.ordinal, sum, s.decoded)
		}
	})
	t.Logf("compared %d segments (%d bytes decoded, %.1f MB/s), %d mismatched, %d skipped as absent or changed, %d the oracle failed on",
		compared, bytes, float64(bytes)/1e6/elapsed.Seconds(), mismatched, skipped, oracleFailed)
	if compared == 0 {
		t.Error("no segment of the digest list is in this install")
	}
}

func TestTruncatedRealSegmentsFailAndBitFlipsDoNotPanic(t *testing.T) {
	dir := archiveDir(t)
	all := oracleDigests(t)
	// Each segment costs 25 decodes here, so a list of every segment is cut to a sample.
	var ds []digest
	for i := 0; i < len(all); i += max(1, len(all)/400) {
		ds = append(ds, all[i])
	}
	rng := rand.New(rand.NewPCG(3, 4))
	var cases, flippedOK int
	loadSegments(t, dir, ds, func(s segment) {
		for _, cut := range []int{1, 2, 3, len(s.payload) / 2, len(s.payload) - 1} {
			if cut <= 0 || cut >= len(s.payload) {
				continue
			}
			cases++
			if _, err := kraken.Decompress(s.payload[:cut], s.size); err == nil {
				t.Errorf("%s %#x/%d cut to %d of %d bytes: no error", s.archive, s.hash, s.ordinal, cut, len(s.payload))
			}
		}
		for range 20 {
			damaged := append([]byte(nil), s.payload...)
			damaged[rng.IntN(len(damaged))] ^= 1 << rng.IntN(8)
			cases++
			if _, err := kraken.Decompress(damaged, s.size); err == nil {
				// A flipped bit inside stored or literal bytes still decodes.
				flippedOK++
			}
		}
	})
	t.Logf("%d damaged inputs, %d bit flips decoded without error", cases, flippedOK)
}

// TestDecodesEveryArchive decodes every Kraken segment of every archive in
// content/ and ep1/ when GBSP_KRAKEN_ALL is set, checking only that each one
// decodes without error to its declared size.
func TestDecodesEveryArchive(t *testing.T) {
	dir := archiveDir(t)
	if os.Getenv("GBSP_KRAKEN_ALL") == "" {
		t.Skip("GBSP_KRAKEN_ALL is unset; set it to decode every segment of the install")
	}
	paths, _ := filepath.Glob(filepath.Join(dir, "content", "*.archive"))
	ep1, _ := filepath.Glob(filepath.Join(dir, "ep1", "*.archive"))
	paths = append(paths, ep1...)

	type job struct {
		path string
		a    *archive.Archive
		seg  archive.Segment
	}
	jobs := make(chan job, 256)
	var segments, stored, decoded, failed atomic.Int64
	var wg sync.WaitGroup
	for range runtime.NumCPU() {
		wg.Go(func() {
			for j := range jobs {
				out, err := j.a.ReadSegment(j.seg)
				if err == nil && len(out) != int(j.seg.DecompressedSize) {
					err = fmt.Errorf("decoded %d bytes", len(out))
				}
				if err != nil {
					failed.Add(1)
					t.Errorf("%s segment at %#x: %v", j.path, j.seg.Offset, err)
					continue
				}
				segments.Add(1)
				stored.Add(int64(j.seg.Size))
				decoded.Add(int64(len(out)))
			}
		})
	}

	start := time.Now()
	for _, path := range paths {
		a, err := archive.Open(path)
		if err != nil {
			t.Fatal(err)
		}
		defer a.Close()
		for _, h := range a.Hashes() {
			f, _ := a.File(h)
			for _, s := range f.Segments {
				if s.Size != s.DecompressedSize {
					jobs <- job{path, a, s}
				}
			}
		}
	}
	close(jobs)
	wg.Wait()
	elapsed := time.Since(start)
	t.Logf("%d archives: %d Kraken segments decoded (%d bytes stored, %d decoded) in %v on %d CPUs, %d failed",
		len(paths), segments.Load(), stored.Load(), decoded.Load(), elapsed.Round(time.Second), runtime.NumCPU(), failed.Load())
}
