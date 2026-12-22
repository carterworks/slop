package archive_test

import (
	"bytes"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"gbsp/games/cyberpunk-2077/archive"
)

func TestHash(t *testing.T) {
	tests := []struct {
		path string
		want uint64
	}{
		{"", 0xcbf29ce484222325},
		{"a", 0xaf63dc4c8601ec8c},
		{`base\made\up\folder\made_up_file.json`, 0x91c4f60122ce0a04},
		{`Base/Made/Up/folder/made_up_file.JSON`, 0x91c4f60122ce0a04},
	}
	for _, tt := range tests {
		if got := archive.Hash(tt.path); got != tt.want {
			t.Errorf("Hash(%q) = %#x, want %#x", tt.path, got, tt.want)
		}
	}
}

// gameDir returns the Cyberpunk 2077 install named by GBSP_CYBERPUNK_DIR, or
// skips the test when it is unset.
func gameDir(t *testing.T) string {
	t.Helper()
	dir := os.Getenv("GBSP_CYBERPUNK_DIR")
	if dir == "" {
		t.Skip("GBSP_CYBERPUNK_DIR is unset; point it at the Cyberpunk 2077 install to run tests against the real archives")
	}
	return dir
}

func TestOpenRealArchive(t *testing.T) {
	path := filepath.Join(gameDir(t), "archive", "pc", "content", "lang_en_text.archive")
	a, err := archive.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer a.Close()

	hashes := a.Hashes()
	if len(hashes) == 0 {
		t.Fatal("no files listed")
	}
	for i := 1; i < len(hashes); i++ {
		if hashes[i-1] >= hashes[i] {
			t.Fatalf("hashes not sorted at %d", i)
		}
	}

	f, ok := a.Lookup(`base\localization\en-us\onscreens\onscreens.json`)
	if !ok {
		t.Fatal("onscreens.json not found")
	}
	if g, ok := a.File(f.Hash); !ok || g.Hash != f.Hash {
		t.Fatalf("File(%#x) = %v, %v", f.Hash, g, ok)
	}
	first, err := a.Read(f)
	if err != nil {
		t.Fatal(err)
	}
	if int(f.Segments[0].DecompressedSize) != len(first) || !bytes.HasPrefix(first, []byte("CR2W")) {
		t.Fatalf("first segment: %d bytes starting %q, want %d bytes of CR2W", len(first), first[:min(4, len(first))], f.Segments[0].DecompressedSize)
	}
	all, err := a.ReadAll(f)
	if err != nil {
		t.Fatal(err)
	}
	if len(all) != len(f.Segments) || !bytes.Equal(all[0], first) {
		t.Fatalf("ReadAll returned %d segments, want %d starting with the first", len(all), len(f.Segments))
	}
}

func TestPathsPriority(t *testing.T) {
	install := t.TempDir()
	for _, p := range []string{
		"archive/pc/content/basegame_4_gamedata.archive",
		"archive/pc/content/lang_en_text.archive",
		"archive/pc/content/notes.txt",
		"archive/pc/ep1/ep1_2_gamedata.archive",
		"archive/pc/mod/zz_late.archive",
		"archive/pc/mod/#first.archive",
		"archive/pc/mod/quest.archive.xl",
		"mods/b_mod/archives/b.archive",
		"mods/a_mod/archives/a.archive",
	} {
		path := filepath.Join(install, p)
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, nil, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	got, err := archive.Paths(install)
	if err != nil {
		t.Fatal(err)
	}
	var rel []string
	for _, p := range got {
		r, _ := filepath.Rel(install, p)
		rel = append(rel, filepath.ToSlash(r))
	}
	want := []string{
		"archive/pc/mod/#first.archive",
		"archive/pc/mod/zz_late.archive",
		"mods/a_mod/archives/a.archive",
		"mods/b_mod/archives/b.archive",
		"archive/pc/ep1/ep1_2_gamedata.archive",
		"archive/pc/content/basegame_4_gamedata.archive",
		"archive/pc/content/lang_en_text.archive",
	}
	if !slices.Equal(rel, want) {
		t.Fatalf("Paths = %q\nwant    %q", rel, want)
	}
}

func TestSetRealInstall(t *testing.T) {
	paths, err := archive.Paths(gameDir(t))
	if err != nil {
		t.Fatal(err)
	}
	s, err := archive.OpenSet(paths)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	for _, p := range []string{`base\localization\en-us\onscreens\onscreens.json`, `ep1\localization\en-us\onscreens\onscreens.json`} {
		b, err := s.Read(p)
		if err != nil || !bytes.HasPrefix(b, []byte("CR2W")) {
			t.Errorf("Read(%q) = %d bytes, %v; want CR2W", p, len(b), err)
		}
	}
	if _, err := s.Read(`no\such\resource`); !errors.Is(err, fs.ErrNotExist) {
		t.Errorf("Read of a missing resource: %v, want fs.ErrNotExist", err)
	}
}
