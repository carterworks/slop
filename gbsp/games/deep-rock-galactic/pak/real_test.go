package pak_test

import (
	"bytes"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"gbsp/games/deep-rock-galactic/pak"
)

var packageMagic = []byte{0xC1, 0x83, 0x2A, 0x9E}

// TestRealPaks reads every file of the game's paks. It logs counts only:
// names and contents from the game must not end up in a test's output.
func TestRealPaks(t *testing.T) {
	install := os.Getenv("GBSP_DEEP_ROCK_GALACTIC_INSTALL")
	if install == "" {
		t.Skip("set GBSP_DEEP_ROCK_GALACTIC_INSTALL to the Deep Rock Galactic install folder to run this test")
	}
	paths, err := filepath.Glob(filepath.Join(install, "*", "Content", "Paks", "*.pak"))
	if err != nil || len(paths) == 0 {
		t.Fatalf("no paks found: %v", err)
	}
	for _, path := range paths {
		start := time.Now()
		p, err := pak.Open(path)
		if err != nil {
			t.Fatal(err)
		}
		defer p.Close()
		t.Logf("opened in %v, %d files", time.Since(start), len(p.Files()))
		if len(p.Files()) < 10000 {
			t.Fatalf("only %d files", len(p.Files()))
		}

		packages := 0
		for _, name := range p.Files()[:300] {
			if !strings.HasSuffix(name, ".uasset") {
				continue
			}
			b, err := p.Read(name)
			if err != nil {
				t.Fatalf("file %d: %v", packages, err)
			}
			if !bytes.HasPrefix(b, packageMagic) {
				t.Errorf("a .uasset does not start with the package magic")
			}
			packages++
		}
		if packages == 0 {
			t.Error("no .uasset among the first 300 files")
		}

		start = time.Now()
		names := make(chan string)
		var mu sync.Mutex
		var total int64
		var failed int
		var wg sync.WaitGroup
		for range runtime.NumCPU() {
			wg.Go(func() {
				for name := range names {
					b, err := p.Read(name)
					mu.Lock()
					total += int64(len(b))
					if err != nil {
						failed++
						if failed <= 3 {
							t.Error(strings.ReplaceAll(err.Error(), name, "a file"))
						}
					}
					mu.Unlock()
				}
			})
		}
		for _, name := range p.Files() {
			names <- name
		}
		close(names)
		wg.Wait()
		t.Logf("read %d files, %d MiB, in %v; %d failed", len(p.Files()), total>>20, time.Since(start), failed)
	}
}
