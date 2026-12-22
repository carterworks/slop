package archive

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
)

// Paths returns the .archive files of an install, highest priority first:
// archive/pc/mod in name order, then REDmod's mods/*/archives, then the
// Phantom Liberty and base game archives. Missing folders are skipped.
//
// Mods win over the game and, among themselves, the name that sorts first
// wins, which is why mod authors prefix names with "#" or "0" to win conflicts.
func Paths(install string) ([]string, error) {
	mods, game, err := layout(install)
	return append(mods, game...), err
}

// layout is Paths split into third-party mod archives and the game's own.
func layout(install string) (mods, game []string, err error) {
	pc := filepath.Join(install, "archive", "pc")
	dirs := []string{filepath.Join(pc, "mod")}
	redmods, err := os.ReadDir(filepath.Join(install, "mods"))
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, nil, err
	}
	for _, m := range redmods {
		if m.IsDir() {
			dirs = append(dirs, filepath.Join(install, "mods", m.Name(), "archives"))
		}
	}
	if mods, err = archivesIn(dirs); err != nil {
		return nil, nil, err
	}
	game, err = archivesIn([]string{filepath.Join(pc, "ep1"), filepath.Join(pc, "content")})
	return mods, game, err
}

func archivesIn(dirs []string) ([]string, error) {
	var paths []string
	for _, dir := range dirs {
		entries, err := os.ReadDir(dir)
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, err
		}
		for _, e := range entries {
			if e.Type().IsRegular() && strings.EqualFold(filepath.Ext(e.Name()), ".archive") {
				paths = append(paths, filepath.Join(dir, e.Name()))
			}
		}
	}
	return paths, nil
}

// Set is several archives searched in priority order, as the game does.
type Set []*Archive

// OpenSet opens every archive in paths, keeping their order.
func OpenSet(paths []string) (Set, error) {
	s := make(Set, 0, len(paths))
	for _, p := range paths {
		a, err := Open(p)
		if err != nil {
			s.Close()
			return nil, err
		}
		s = append(s, a)
	}
	return s, nil
}

func (s Set) Close() error {
	var errs []error
	for _, a := range s {
		errs = append(errs, a.Close())
	}
	return errors.Join(errs...)
}

// Read returns the resource at path from the first archive that has it. The
// error wraps fs.ErrNotExist when none does.
func (s Set) Read(path string) ([]byte, error) {
	h := Hash(path)
	for _, a := range s {
		if f, ok := a.File(h); ok {
			return a.Read(f)
		}
	}
	return nil, fmt.Errorf("%s: %w", path, fs.ErrNotExist)
}

// Skipped is a mod archive the game would ignore: one that could not be
// opened, or that failed to read a resource.
type Skipped struct {
	Path string
	Err  error
}

// Install is the archives of a game install. Unlike a plain Set it ignores
// broken mod archives, as the game does, and keeps the game's own strict.
// Set holds the archives that opened, mods first; call Close on the Install.
type Install struct {
	Set
	mods    int
	mu      sync.Mutex
	skipped []Skipped
}

// OpenInstall opens the archives of an install in Paths order. A mod archive
// that cannot be opened is skipped and listed by Skipped; a game archive that
// cannot be opened is an error.
func OpenInstall(install string) (*Install, error) {
	mods, game, err := layout(install)
	if err != nil {
		return nil, err
	}
	in := &Install{}
	for _, p := range mods {
		a, err := Open(p)
		if err != nil {
			in.skip(p, err)
			continue
		}
		in.Set = append(in.Set, a)
	}
	in.mods = len(in.Set)
	for _, p := range game {
		a, err := Open(p)
		if err != nil {
			in.Close()
			return nil, err
		}
		in.Set = append(in.Set, a)
	}
	return in, nil
}

// Game returns the game's own archives, which follow the mods in Set.
func (in *Install) Game() Set { return in.Set[in.mods:] }

// Skipped returns the mod archives ignored so far, in the order they failed.
func (in *Install) Skipped() []Skipped {
	in.mu.Lock()
	defer in.mu.Unlock()
	return slices.Clone(in.skipped)
}

func (in *Install) skip(path string, err error) {
	in.mu.Lock()
	defer in.mu.Unlock()
	in.skipped = append(in.skipped, Skipped{path, err})
}

// Read returns the resource at path from the first archive that has it and
// can read it. A mod archive that fails is skipped in favour of the next one;
// a failing game archive is an error.
func (in *Install) Read(path string) ([]byte, error) {
	h := Hash(path)
	for i, a := range in.Set {
		f, ok := a.File(h)
		if !ok {
			continue
		}
		b, err := a.Read(f)
		if err == nil || i >= in.mods {
			return b, err
		}
		in.skip(a.r.Name(), err)
	}
	return nil, fmt.Errorf("%s: %w", path, fs.ErrNotExist)
}
