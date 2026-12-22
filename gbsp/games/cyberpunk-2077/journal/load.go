package journal

import (
	"errors"
	"fmt"
	"io/fs"
	"path/filepath"
	"reflect"
	"slices"

	"gbsp/core"
	"gbsp/games/cyberpunk-2077/archive"
	"gbsp/games/cyberpunk-2077/save"
)

// cacheVersion changes whenever what the parsing code makes of the same
// archives does. A change to the cached types' fields needs no bump: the cache
// key covers them through cacheShape.
const cacheVersion = "4"

// cacheShape makes the cache key follow the cached types, because gob would
// decode a table written for other fields without complaint and leave the
// differing ones zero.
var cacheShape = core.ShapeOf(reflect.TypeFor[Table](), reflect.TypeFor[[]Skipped]())

// Skipped is a resource a mod listed that the table could not use: missing
// from every archive, damaged, or an ArchiveXL file that could not be read.
type Skipped struct{ Path, Reason string }

// Load returns the journal table of the install at install in language
// lang, such as "en-us". Building it reads hundreds of megabytes of
// archives, so the table is cached under the user cache directory and
// rebuilt only when an archive or ArchiveXL file is added, removed, resized
// or touched.
func Load(install, lang string) (Table, error) {
	t, _, err := LoadWithSkipped(install, lang)
	return t, err
}

// LoadWithSkipped is Load that also returns the mod resources it left out.
// A damaged mod costs only its own entries; a damaged game resource is an
// error.
func LoadWithSkipped(install, lang string) (Table, []Skipped, error) {
	if !validLanguage(lang) {
		return nil, nil, fmt.Errorf("journal: invalid language %q", lang)
	}
	key, err := cacheKey(install, lang, cacheShape)
	if err != nil {
		return nil, nil, err
	}
	file, err := CacheFile("journal-" + lang + ".gob")
	if err != nil {
		return nil, nil, err
	}
	var t Table
	var skipped []Skipped
	if core.ReadCache(file, key, &t, &skipped) {
		return t, skipped, nil
	}
	t, skipped, err = build(install, lang)
	if err != nil {
		return nil, nil, err
	}
	// A failed write costs only a rebuild on the next load.
	_ = core.WriteCache(file, key, t, skipped)
	return t, skipped, nil
}

var errNotInArchives = fmt.Errorf("not in any archive: %w", fs.ErrNotExist)

func build(install, lang string) (Table, []Skipped, error) {
	in, err := archive.OpenInstall(install)
	if err != nil {
		return nil, nil, err
	}
	defer in.Close()
	xl, err := xlFiles(install)
	if err != nil {
		return nil, nil, err
	}
	modJournals, modOnscreens, skipped := readXL(xl, lang)
	r := resources{in: in}
	tx, err := r.texts(modOnscreens, lang)
	if err != nil {
		return nil, nil, err
	}
	gameJournals := []string{`base\journal\cooked_journal.journal`, `ep1\journal\cooked_journal.journal`}
	t := Table{}
	addJournal := func(data []byte) error {
		entries, err := readJournal(data)
		for _, e := range entries {
			h := save.Hash(e.Path)
			if _, dup := t[h]; !dup {
				e.Text, e.MaleText = tx.resolve(e.Text)
				if e.Kind == Description || e.Kind == Objective {
					e.Order = len(t)
				}
				t[h] = e
			}
		}
		return err
	}
	for i, p := range gameJournals {
		if err := r.readGame(p, i == 0, addJournal); err != nil {
			return nil, nil, err
		}
	}
	for _, p := range withoutGame(modJournals, gameJournals) {
		r.readMod(p, addJournal)
	}
	skipped = append(skipped, r.skipped...)
	for _, a := range in.Skipped() {
		if s := (Skipped{a.Path, a.Err.Error()}); !slices.Contains(skipped, s) {
			skipped = append(skipped, s)
		}
	}
	return t, skipped, nil
}

// texts reads the onscreens tables, a mod's winning over the game's.
func (r *resources) texts(modOnscreens []string, lang string) (*texts, error) {
	tx := newTexts()
	gameOnscreens := []string{`base\localization\` + lang + `\onscreens\onscreens.json`, `ep1\localization\` + lang + `\onscreens\onscreens.json`}
	for _, p := range withoutGame(modOnscreens, gameOnscreens) {
		r.readMod(p, tx.read)
	}
	for i, p := range gameOnscreens {
		if err := r.readGame(p, i == 0, tx.read); err != nil {
			return nil, err
		}
	}
	return tx, nil
}

// withoutGame drops the game's own paths from a mod's list: a mod naming one
// would otherwise be skipped, rather than fail the build, when it is damaged.
func withoutGame(listed, game []string) []string {
	return slices.DeleteFunc(slices.Clone(listed), func(p string) bool {
		return slices.ContainsFunc(game, func(g string) bool { return archive.Hash(g) == archive.Hash(p) })
	})
}

// resources reads resources from the archives, mods winning over the game.
type resources struct {
	in      *archive.Install
	skipped []Skipped
}

func readFrom(set interface{ Read(string) ([]byte, error) }, path string, read func([]byte) error) error {
	data, err := set.Read(path)
	if errors.Is(err, fs.ErrNotExist) {
		return errNotInArchives
	}
	if err != nil {
		return err
	}
	return read(data)
}

// readMod passes a resource a mod listed to read, recording the resource when
// it cannot be read.
func (r *resources) readMod(path string, read func([]byte) error) {
	if err := readFrom(r.in, path, read); err != nil {
		r.skipped = append(r.skipped, Skipped{path, err.Error()})
	}
}

// readGame passes one of the game's own resources to read. Only an optional
// one may be missing: Phantom Liberty is. A copy damaged in a mod archive
// that overrides it is recorded and the game's is used instead.
func (r *resources) readGame(path string, required bool, read func([]byte) error) error {
	err := readFrom(r.in, path, read)
	if err != nil && !errors.Is(err, fs.ErrNotExist) && len(r.in.Game()) < len(r.in.Set) {
		r.skipped = append(r.skipped, Skipped{path, err.Error()})
		err = readFrom(r.in.Game(), path, read)
	}
	if errors.Is(err, fs.ErrNotExist) && !required {
		return nil
	}
	if err != nil {
		return fmt.Errorf("journal: %s: %w", path, err)
	}
	return nil
}

// CacheFile returns the path of the named file in the game plugin's cache folder.
func CacheFile(name string) (string, error) {
	dir, err := core.CacheDir("cyberpunk-2077")
	if err != nil {
		return "", err
	}
	return filepath.Join(dir, name), nil
}

// cacheKey digests the name, size and modification time of every file the
// table is built from.
func cacheKey(install, lang, shape string) (string, error) {
	sources, err := Sources(install)
	if err != nil {
		return "", err
	}
	files := map[string]string{}
	for _, p := range sources {
		files[p] = p
	}
	return core.Fingerprint(files, cacheVersion, shape, install, lang)
}

// Sources returns the files the game's texts are read from: its archives and ArchiveXL files.
func Sources(install string) ([]string, error) {
	paths, err := archive.Paths(install)
	if err != nil {
		return nil, err
	}
	xl, err := xlFiles(install)
	return append(paths, xl...), err
}
