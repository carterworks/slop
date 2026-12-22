package citymap

import (
	"os"
	"path/filepath"
	"testing"

	"gbsp/games/cyberpunk-2077/archive"
	"gbsp/games/cyberpunk-2077/archive/archivetest"
)

func TestReadFileIgnoresBrokenModArchives(t *testing.T) {
	install := t.TempDir()
	write := func(rel string, data []byte) {
		path := filepath.Join(install, rel)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, data, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	const path = `base\thing.bin`
	write("archive/pc/content/basegame.archive", archivetest.Build(map[string][]byte{path: []byte("game")}))
	write("archive/pc/mod/a_garbage.archive", []byte("this is not an archive at all, just text padding it out"))

	in, err := archive.OpenInstall(install)
	if err != nil {
		t.Fatal(err)
	}
	defer in.Close()
	segs, err := readFile(in, path)
	if err != nil || len(segs) != 1 || string(segs[0]) != "game" {
		t.Fatalf("readFile = %q, %v; want the game's copy", segs, err)
	}
	if len(in.Skipped()) != 1 {
		t.Errorf("skipped %v, want the garbage archive", in.Skipped())
	}
}
