// The game data source is Cyberpunk 2077's in miniature (games/cyberpunk-2077/journal): a save
// names quests only by hash, so the names are extracted from the game's own data on the player's
// machine, in the player's language and with what mods add, and cached. The full-size version
// reads them out of the game's compressed archives and caches them the same way.

package demo

import (
	"encoding/json"
	"errors"
	"hash/fnv"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"sync"

	"gbsp/core"
)

type names struct {
	Language string           `json:"language"`
	Entries  map[uint32]entry `json:"entries"`
	Ignored  []ignored        `json:"ignored"`
}

// entry is a quest, or an objective when its Path is "<quest>/<objective>".
type entry struct {
	Path     string `json:"path"`
	Text     string `json:"text"`
	Type     string `json:"type,omitempty"`
	Optional bool   `json:"optional,omitempty"`
	Counter  int    `json:"counter,omitempty"`
}

type ignored struct {
	File   string `json:"file"`
	Reason string `json:"reason"`
}

type journalQuest struct {
	ID         string `json:"id"`
	Key        string `json:"key"`
	Type       string `json:"type"`
	Objectives []struct {
		ID           string `json:"id"`
		Key          string `json:"key"`
		Optional     bool   `json:"optional"`
		CounterTotal int    `json:"counterTotal"`
	} `json:"objectives"`
}

const defaultLanguage = "en-us"

type namesCache struct {
	mu    sync.Mutex
	key   string
	names *names
}

// get holds the lock while it builds, so that concurrent requests wait for one build.
func (c *namesCache) get(d dirs) (*names, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	lang := language(d)
	files, err := sources(d, lang)
	if err != nil {
		return nil, err
	}
	key, err := cacheKey(d, lang, files)
	if err != nil {
		return nil, err
	}
	if c.names != nil && c.key == key {
		return c.names, nil
	}
	// Without a cache folder every hub builds afresh, which costs only time.
	dir, dirErr := core.CacheDir("demo")
	file := filepath.Join(dir, "names-"+lang+".gob")
	n := &names{}
	if dirErr != nil || !core.ReadCache(file, key, n) {
		if n, err = build(lang, files); err != nil {
			return nil, err
		}
		if dirErr == nil {
			// A failed write costs only a rebuild by the next hub.
			_ = core.WriteCache(file, key, n)
		}
	} else if n.Ignored == nil {
		// gob reads an empty slice back as nil, which JSON would send as null.
		n.Ignored = []ignored{}
	}
	c.names, c.key = n, key
	return n, nil
}

func language(d dirs) string {
	var settings struct{ Language string }
	data, err := readFile(d.settings)
	if err != nil || json.Unmarshal(data, &settings) != nil || !validLanguage(settings.Language) {
		return defaultLanguage
	}
	if _, err := os.Stat(filepath.Join(d.data, "localization", settings.Language+".json")); err != nil {
		return defaultLanguage
	}
	return settings.Language
}

// validLanguage keeps a language safe to put in a file name.
func validLanguage(lang string) bool {
	return lang != "" && strings.Trim(lang, "abcdefghijklmnopqrstuvwxyz0123456789-") == ""
}

// sources is in the order build relies on: the game's journal and language table, then the mods
// by name.
func sources(d dirs, lang string) ([]string, error) {
	files := []string{filepath.Join(d.data, "journal.json"), filepath.Join(d.data, "localization", lang+".json")}
	mods, err := os.ReadDir(d.mods)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	for _, m := range mods {
		if strings.HasSuffix(m.Name(), ".mod.json") {
			files = append(files, filepath.Join(d.mods, m.Name()))
		}
	}
	return files, nil
}

// cacheVersion changes whenever build makes something different of the same files.
const cacheVersion = "1"

var cacheShape = core.ShapeOf(reflect.TypeFor[names]())

// cacheKey names the files by their place in the data or mods folder, not by where those folders
// are, so that identical files elsewhere share a cache. It changes when a source file is added,
// removed, resized or touched, which is cheaper to check on every request than reading the files.
func cacheKey(d dirs, lang string, files []string) (string, error) {
	named := map[string]string{}
	for _, file := range files {
		named[relativeToRoot(d, file)] = file
	}
	return core.Fingerprint(named, cacheVersion, cacheShape, lang)
}

// relativeToRoot is the file's name within the folder it was found in; mods sit directly in theirs.
func relativeToRoot(d dirs, file string) string {
	root := d.data
	if filepath.Dir(file) == d.mods {
		root = d.mods
	}
	rel, _ := filepath.Rel(root, file)
	return rel
}

// build fails only on the game's own files: a mod that cannot be read costs only its own names.
func build(lang string, files []string) (*names, error) {
	var journal struct{ Quests []journalQuest }
	var table struct{ Entries map[string]string }
	if err := readJSON(files[0], &journal); err != nil {
		return nil, err
	}
	if err := readJSON(files[1], &table); err != nil {
		return nil, err
	}
	n := &names{Language: lang, Entries: map[uint32]entry{}, Ignored: []ignored{}}
	texts := maps.Clone(table.Entries)
	n.add(journal.Quests, texts)
	for _, file := range files[2:] {
		var mod struct {
			Quests       []journalQuest
			Localization map[string]map[string]string
		}
		if err := readJSON(file, &mod); err != nil {
			n.Ignored = append(n.Ignored, ignored{filepath.Base(file), reason(err)})
			continue
		}
		modTexts, ok := mod.Localization[lang]
		if !ok {
			modTexts = mod.Localization[defaultLanguage]
		}
		maps.Copy(texts, modTexts)
		n.add(mod.Quests, texts)
	}
	return n, nil
}

// add keeps the first entry for a path, so that a mod cannot replace the game's own quests.
func (n *names) add(quests []journalQuest, texts map[string]string) {
	put := func(e entry) {
		if h := pathHash(e.Path); n.Entries[h].Path == "" {
			n.Entries[h] = e
		}
	}
	for _, q := range quests {
		put(entry{Path: q.ID, Text: texts[q.Key], Type: q.Type})
		for _, o := range q.Objectives {
			put(entry{Path: q.ID + "/" + o.ID, Text: texts[o.Key], Optional: o.Optional, Counter: o.CounterTotal})
		}
	}
}

func pathHash(path string) uint32 {
	h := fnv.New32a()
	h.Write([]byte(path))
	return h.Sum32()
}

func readJSON(path string, v any) error {
	data, err := readFile(path)
	if err != nil {
		return err
	}
	return json.Unmarshal(data, v)
}

// reason drops the path from an error, since it is shown in the browser.
func reason(err error) string {
	if pathErr, ok := errors.AsType[*fs.PathError](err); ok {
		return pathErr.Err.Error()
	}
	return err.Error()
}
