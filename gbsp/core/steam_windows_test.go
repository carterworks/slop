package core_test

import (
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"gbsp/core"
)

// Steam keeps SteamPath in the registry in lower case with forward slashes.
func TestSteamFoundThroughTheRegistrysSpellingOfItsFolder(t *testing.T) {
	root, library := steamTree(t)
	got := testGame().FindFolders(core.Folders{}, steam(strings.ToLower(filepath.ToSlash(root))))
	if want := filepath.Join(library, "steamapps", "common", "Test Game"); got.Install != want {
		t.Fatalf("got %q, want %q", got.Install, want)
	}
}

func TestSteamIsLookedForInProgramFiles(t *testing.T) {
	programFiles := t.TempDir()
	t.Setenv("ProgramFiles(x86)", programFiles)
	if roots, want := core.SteamRoots(), filepath.Join(programFiles, "Steam"); !slices.Contains(roots, want) {
		t.Fatalf("got %q, want %q among them", roots, want)
	}
}
