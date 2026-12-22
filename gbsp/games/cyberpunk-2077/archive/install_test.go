package archive_test

import (
	"encoding/binary"
	"os"
	"path/filepath"
	"testing"

	"gbsp/games/cyberpunk-2077/archive"
	"gbsp/games/cyberpunk-2077/archive/archivetest"
)

const (
	both     = `base\both.txt`
	gameOnly = `base\game_only.txt`
)

func writeArchive(t *testing.T, install, rel string, data []byte) string {
	t.Helper()
	path := filepath.Join(install, rel)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, data, 0o644); err != nil {
		t.Fatal(err)
	}
	return path
}

func fakeInstall(t *testing.T) string {
	t.Helper()
	install := t.TempDir()
	writeArchive(t, install, "archive/pc/content/basegame.archive", archivetest.Build(map[string][]byte{both: []byte("game"), gameOnly: []byte("game only")}))
	return install
}

func TestOpenInstallSkipsBrokenModArchives(t *testing.T) {
	install := fakeInstall(t)
	good := archivetest.Build(map[string][]byte{both: []byte("mod")})
	writeArchive(t, install, "archive/pc/mod/a_good.archive", good)
	garbage := writeArchive(t, install, "archive/pc/mod/b_garbage.archive", []byte("this is not an archive at all, just text padding it out"))
	truncated := writeArchive(t, install, "mods/m/archives/truncated.archive", good[:len(good)-10])
	empty := writeArchive(t, install, "archive/pc/mod/c_empty.archive", nil)

	lib, err := archive.OpenInstall(install)
	if err != nil {
		t.Fatal(err)
	}
	defer lib.Close()

	if got, err := lib.Read(both); err != nil || string(got) != "mod" {
		t.Errorf("Read(both) = %q, %v; want the mod's copy", got, err)
	}
	if got, err := lib.Read(gameOnly); err != nil || string(got) != "game only" {
		t.Errorf("Read(gameOnly) = %q, %v", got, err)
	}
	if len(lib.Set) != 2 || len(lib.Game()) != 1 {
		t.Errorf("opened %d archives, %d of them the game's; want 2 and 1", len(lib.Set), len(lib.Game()))
	}
	skipped := map[string]error{}
	for _, s := range lib.Skipped() {
		skipped[s.Path] = s.Err
	}
	for _, p := range []string{garbage, truncated, empty} {
		if skipped[p] == nil {
			t.Errorf("%s not reported as skipped: %v", p, lib.Skipped())
		}
	}
	if len(skipped) != 3 {
		t.Errorf("skipped %d archives, want 3: %v", len(skipped), lib.Skipped())
	}
}

func TestOpenInstallFailsOnBrokenGameArchive(t *testing.T) {
	install := fakeInstall(t)
	writeArchive(t, install, "archive/pc/ep1/ep1.archive", []byte("garbage"))
	if _, err := archive.OpenInstall(install); err == nil {
		t.Fatal("a broken game archive opened")
	}
}

func TestReadFallsThroughCorruptModSegment(t *testing.T) {
	install := fakeInstall(t)
	mod := archivetest.Build(map[string][]byte{both: []byte("mod")})
	// The last four bytes are the segment's decompressed size; a mismatch
	// makes the stored bytes claim to be compressed.
	binary.LittleEndian.PutUint32(mod[len(mod)-4:], 99)
	path := writeArchive(t, install, "archive/pc/mod/bad_segment.archive", mod)

	lib, err := archive.OpenInstall(install)
	if err != nil {
		t.Fatal(err)
	}
	defer lib.Close()
	if got, err := lib.Read(both); err != nil || string(got) != "game" {
		t.Fatalf("Read(both) = %q, %v; want the game's copy", got, err)
	}
	if s := lib.Skipped(); len(s) != 1 || s[0].Path != path || s[0].Err == nil {
		t.Errorf("Skipped() = %v; want the corrupt mod archive", s)
	}
}

func TestReadDoesNotFallThroughCorruptGameSegment(t *testing.T) {
	install := t.TempDir()
	game := archivetest.Build(map[string][]byte{both: []byte("game")})
	binary.LittleEndian.PutUint32(game[len(game)-4:], 99)
	writeArchive(t, install, "archive/pc/content/basegame.archive", game)
	lib, err := archive.OpenInstall(install)
	if err != nil {
		t.Fatal(err)
	}
	defer lib.Close()
	if _, err := lib.Read(both); err == nil {
		t.Fatal("a corrupt game segment was read")
	}
	if len(lib.Skipped()) != 0 {
		t.Errorf("Skipped() = %v; game failures are errors, not skips", lib.Skipped())
	}
}
