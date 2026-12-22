package journal

import (
	"bytes"
	"encoding/binary"
	"encoding/gob"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"slices"
	"strings"
	"testing"
	"time"

	"gbsp/core"
	"gbsp/games/cyberpunk-2077/archive/archivetest"
	"gbsp/games/cyberpunk-2077/cr2w/cr2wtest"
	"gbsp/games/cyberpunk-2077/save"
)

var (
	prop        = cr2wtest.P
	newCR2W     = cr2wtest.New
	str         = cr2wtest.String
	locStr      = cr2wtest.LocalizationString
	handleArray = cr2wtest.Handles
	handle      = cr2wtest.Handle
)

func id(s string) cr2wtest.Prop { return prop("id", "String", str(s)) }

func entries(hs ...int32) cr2wtest.Prop {
	return prop("entries", "array:handle:gameJournalEntry", handleArray(hs...))
}

type onscreen struct {
	key                 uint64
	secondary, fem, mal string
}

func onscreens(rows ...onscreen) []byte {
	b := newCR2W()
	var arr []byte
	arr = binary.LittleEndian.AppendUint32(arr, uint32(len(rows)))
	for _, r := range rows {
		ps := []cr2wtest.Prop{prop("primaryKey", "Uint64", binary.LittleEndian.AppendUint64(nil, r.key)), prop("secondaryKey", "String", str(r.secondary)), prop("femaleVariant", "String", str(r.fem))}
		if r.mal != "" {
			ps = append(ps, prop("maleVariant", "String", str(r.mal)))
		}
		arr = append(arr, b.Props(ps...)...)
	}
	b.Export("JsonResource", prop("root", "handle:ISerializable", handle(2)))
	b.Export("localizationPersistenceOnScreenEntries", prop("entries", "array:localizationPersistenceOnScreenEntry", arr))
	return b.Bytes()
}

func writeArchive(t *testing.T, path string, files map[string][]byte) {
	t.Helper()
	writeFile(t, path, archivetest.Build(files))
}

func writeFile(t *testing.T, path string, b []byte) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, b, 0o644); err != nil {
		t.Fatal(err)
	}
}

func baseJournal() []byte {
	b := newCR2W()
	b.Export("gameJournalResource", prop("entry", "handle:gameJournalEntry", handle(2)))
	b.Export("gameJournalRootFolderEntry", entries(3))
	b.Export("gameJournalPrimaryFolderEntry", id("quests"), entries(4))
	b.Export("gameJournalFolderEntry", id("main_quest"), entries(5, 9))
	b.Export("gameJournalQuest", id("made_main"), prop("title", "LocalizationString", locStr("LocKey#7")), entries(6))
	b.Export("gameJournalQuestPhase", id("phase"), entries(7, 8))
	b.Export("gameJournalQuestObjective", id("go"), prop("description", "LocalizationString", locStr("LocKey8")),
		prop("optional", "Bool", []byte{1}), prop("counter", "Uint32", binary.LittleEndian.AppendUint32(nil, 3)))
	b.Export("gameJournalQuestObjective", id("talk"), prop("description", "LocalizationString", locStr("Talk to them")))
	b.Export("gameJournalQuest", id("made_side"), prop("title", "LocalizationString", locStr("Story-base-made_side_title")),
		prop("type", "gameJournalQuestType", b.Enum("ErrandQuest")))
	return b.Bytes()
}

func modJournal() []byte {
	b := newCR2W()
	b.Export("gameJournalResource", prop("entry", "handle:gameJournalEntry", handle(2)))
	b.Export("gameJournalRootFolderEntry", entries(3))
	b.Export("gameJournalPrimaryFolderEntry", id("quests"), entries(4))
	b.Export("gameJournalFolderEntry", id("minor_quest"), entries(5))
	b.Export("gameJournalQuest", id("modded"), prop("title", "LocalizationString", locStr("mod_title")),
		prop("type", "gameJournalQuestType", b.Enum("ChoreQuest")))
	return b.Bytes()
}

const (
	baseJournalPath   = `base\journal\cooked_journal.journal`
	baseOnscreensPath = `base\localization\en-us\onscreens\onscreens.json`
)

func baseOnscreens(title string) []byte {
	return onscreens(
		onscreen{7, "Story-base-made_main_title", title, ""},
		onscreen{8, "", "Find her", "Find him"},
		onscreen{9, "Story-base-made_side_title", "Side job", ""},
	)
}

func TestLoadSyntheticInstall(t *testing.T) {
	t.Setenv("XDG_CACHE_HOME", t.TempDir())
	install := t.TempDir()
	content := filepath.Join(install, "archive", "pc", "content")
	writeArchive(t, filepath.Join(content, "basegame_4_gamedata.archive"), map[string][]byte{baseJournalPath: baseJournal()})
	lang := filepath.Join(content, "lang_en_text.archive")
	writeArchive(t, lang, map[string][]byte{baseOnscreensPath: baseOnscreens("The Long Errand")})

	table := load(t, install)
	want := map[string]Entry{
		"quests":                                 {Kind: "PrimaryFolderEntry"},
		"quests/main_quest":                      {Kind: "FolderEntry", Parent: save.Hash("quests")},
		"quests/main_quest/made_main":            {Kind: Quest, Parent: save.Hash("quests/main_quest"), QuestType: DefaultQuestType, Text: "The Long Errand"},
		"quests/main_quest/made_main/phase":      {Kind: Phase, Parent: save.Hash("quests/main_quest/made_main")},
		"quests/main_quest/made_main/phase/go":   {Kind: Objective, Parent: save.Hash("quests/main_quest/made_main/phase"), Text: "Find her", MaleText: "Find him", Optional: true, Counter: 3},
		"quests/main_quest/made_main/phase/talk": {Kind: Objective, Parent: save.Hash("quests/main_quest/made_main/phase"), Text: "Talk to them"},
		"quests/main_quest/made_side":            {Kind: Quest, Parent: save.Hash("quests/main_quest"), QuestType: "ErrandQuest", Text: "Side job"},
	}
	checkTable(t, table, want)

	// A warm load must come from the cache, not the archives: garble the
	// archive without changing its size or time.
	info, err := os.Stat(lang)
	if err != nil {
		t.Fatal(err)
	}
	writeFile(t, lang, make([]byte, info.Size()))
	if err := os.Chtimes(lang, info.ModTime(), info.ModTime()); err != nil {
		t.Fatal(err)
	}
	checkTable(t, load(t, install), want)

	later := info.ModTime().Add(time.Second)
	if err := os.Chtimes(lang, later, later); err != nil {
		t.Fatal(err)
	}
	if _, err := Load(install, "en-us"); err == nil {
		t.Fatal("Load after the archive changed did not rebuild from the garbled archive")
	}

	writeArchive(t, lang, map[string][]byte{baseOnscreensPath: baseOnscreens("The Long Errand")})
	mod := filepath.Join(install, "archive", "pc", "mod")
	writeArchive(t, filepath.Join(mod, "renamer.archive"), map[string][]byte{baseOnscreensPath: baseOnscreens("The Big Errand")})
	writeArchive(t, filepath.Join(mod, "newquest.archive"), map[string][]byte{
		`mod\quests\newquest.journal`: modJournal(),
		`mod\localization\en-us.json`: onscreens(onscreen{0, "mod_title", "A modded quest", ""}),
	})
	writeFile(t, filepath.Join(mod, "newquest.archive.xl"), []byte(
		"localization:\n  onscreens:\n    en-us: mod\\localization\\en-us.json\njournal:\n  - mod\\quests\\newquest.journal\n"))

	want["quests/main_quest/made_main"] = Entry{Kind: Quest, Parent: save.Hash("quests/main_quest"), QuestType: DefaultQuestType, Text: "The Big Errand"}
	want["quests/minor_quest"] = Entry{Kind: "FolderEntry", Parent: save.Hash("quests")}
	want["quests/minor_quest/modded"] = Entry{Kind: Quest, Parent: save.Hash("quests/minor_quest"), QuestType: "ChoreQuest", Text: "A modded quest"}
	checkTable(t, load(t, install), want)
}

func load(t *testing.T, install string) Table {
	t.Helper()
	table, err := Load(install, "en-us")
	if err != nil {
		t.Fatal(err)
	}
	return table
}

// checkTable ignores Order, which TestLoadReadsDescriptionsAndObjectivesInJournalOrder checks.
func checkTable(t *testing.T, table Table, want map[string]Entry) {
	t.Helper()
	if len(table) != len(want) {
		t.Errorf("table has %d entries, want %d", len(table), len(want))
	}
	for path, w := range want {
		got := table[save.Hash(path)]
		w.Path, w.Order = path, got.Order
		if got != w {
			t.Errorf("%s:\n got %+v\nwant %+v", path, got, w)
		}
	}
}

func TestLoadReadsDescriptionsAndObjectivesInJournalOrder(t *testing.T) {
	t.Setenv("XDG_CACHE_HOME", t.TempDir())
	b := newCR2W()
	b.Export("gameJournalResource", prop("entry", "handle:gameJournalEntry", handle(2)))
	b.Export("gameJournalRootFolderEntry", entries(3))
	b.Export("gameJournalPrimaryFolderEntry", id("quests"), entries(4))
	b.Export("gameJournalQuest", id("q"), prop("title", "LocalizationString", locStr("Quest")), entries(5, 6, 9))
	b.Export("gameJournalQuestDescription", id("first"), prop("description", "LocalizationString", locStr("LocKey#8")))
	b.Export("gameJournalQuestPhase", id("phase"), entries(7))
	b.Export("gameJournalQuestObjective", id("go"), prop("description", "LocalizationString", locStr("Go")), entries(8))
	b.Export("gameJournalQuestDescription", id("second"), prop("description", "LocalizationString", locStr("Then this")))
	b.Export("gameJournalQuestDescription", id("third"), prop("description", "LocalizationString", locStr("And this")))
	install := t.TempDir()
	content := filepath.Join(install, "archive", "pc", "content")
	writeArchive(t, filepath.Join(content, "basegame_4_gamedata.archive"), map[string][]byte{baseJournalPath: b.Bytes()})
	writeArchive(t, filepath.Join(content, "lang_en_text.archive"), map[string][]byte{baseOnscreensPath: baseOnscreens("The Long Errand")})

	table := load(t, install)
	want := []Entry{
		{Path: "quests/q/first", Kind: Description, Text: "Find her", MaleText: "Find him"},
		{Path: "quests/q/phase/go", Kind: Objective, Text: "Go"},
		{Path: "quests/q/phase/go/second", Kind: Description, Text: "Then this"},
		{Path: "quests/q/third", Kind: Description, Text: "And this"},
	}
	previous := -1
	for _, w := range want {
		got := table[save.Hash(w.Path)]
		if got.Kind != w.Kind || got.Text != w.Text || got.MaleText != w.MaleText || got.Order <= previous {
			t.Errorf("%s: %+v, want text %q/%q after order %d", w.Path, got, w.Text, w.MaleText, previous)
		}
		previous = got.Order
	}
}

func TestPathsStartWithTheIDOfTheirJournalsRoot(t *testing.T) {
	t.Setenv("XDG_CACHE_HOME", t.TempDir())
	b := newCR2W()
	b.Export("gameJournalResource", prop("entry", "handle:gameJournalEntry", handle(2)))
	b.Export("gameJournalRootFolderEntry", id("xp"), entries(3))
	b.Export("gameJournalPrimaryFolderEntry", id("quests"), entries(4))
	b.Export("gameJournalFolderEntry", id("main_quest"), entries(5))
	b.Export("gameJournalQuest", id("q900"), prop("title", "LocalizationString", locStr("The Expansion")))
	install := t.TempDir()
	content := filepath.Join(install, "archive", "pc", "content")
	writeArchive(t, filepath.Join(content, "basegame_4_gamedata.archive"), map[string][]byte{baseJournalPath: baseJournal()})
	writeArchive(t, filepath.Join(content, "lang_en_text.archive"), map[string][]byte{baseOnscreensPath: baseOnscreens("The Long Errand")})
	writeArchive(t, filepath.Join(install, "archive", "pc", "ep1", "ep1_2_gamedata.archive"), map[string][]byte{`ep1\journal\cooked_journal.journal`: b.Bytes()})

	table := load(t, install)
	want := map[string]Entry{
		"xp/quests":                         {Kind: "PrimaryFolderEntry"},
		"xp/quests/main_quest":              {Kind: "FolderEntry", Parent: save.Hash("xp/quests")},
		"xp/quests/main_quest/q900":         {Kind: Quest, Parent: save.Hash("xp/quests/main_quest"), QuestType: DefaultQuestType, Text: "The Expansion"},
		"quests/main_quest/made_main":       {Kind: Quest, Parent: save.Hash("quests/main_quest"), QuestType: DefaultQuestType, Text: "The Long Errand"},
		"quests/main_quest/made_main/phase": {Kind: Phase, Parent: save.Hash("quests/main_quest/made_main")},
	}
	for path, w := range want {
		w.Path = path
		if got := table[save.Hash(path)]; got != w {
			t.Errorf("%s:\n got %+v\nwant %+v", path, got, w)
		}
	}
	if e, ok := table[save.Hash("quests/main_quest/q900")]; ok {
		t.Errorf("expansion quest is also under the base journal's path: %+v", e)
	}
}

func TestReadJournalRejectsDeepNesting(t *testing.T) {
	const depth = 20000
	b := newCR2W()
	b.Export("gameJournalResource", prop("entry", "handle:gameJournalEntry", handle(2)))
	b.Export("gameJournalRootFolderEntry", entries(3))
	for i := range depth {
		b.Export("gameJournalFolderEntry", id("x"), entries(int32(i+4)))
	}
	b.Export("gameJournalFolderEntry", id("x"))
	data := b.Bytes()

	var before, after runtime.MemStats
	runtime.GC()
	runtime.ReadMemStats(&before)
	_, err := readJournal(data)
	runtime.ReadMemStats(&after)
	n := after.TotalAlloc - before.TotalAlloc
	t.Logf("%d-byte file, %d MiB allocated", len(data), n>>20)
	if err == nil {
		t.Fatal("no error")
	}
	if n > 16<<20 {
		t.Fatalf("allocated %d MiB for a %d-byte file", n>>20, len(data))
	}
}

func gameInstall(t *testing.T) (install, mod string) {
	t.Helper()
	t.Setenv("XDG_CACHE_HOME", t.TempDir())
	install = t.TempDir()
	content := filepath.Join(install, "archive", "pc", "content")
	writeArchive(t, filepath.Join(content, "basegame_4_gamedata.archive"), map[string][]byte{baseJournalPath: baseJournal()})
	writeArchive(t, filepath.Join(content, "lang_en_text.archive"), map[string][]byte{baseOnscreensPath: baseOnscreens("The Long Errand")})
	return install, filepath.Join(install, "archive", "pc", "mod")
}

func baseWant() map[string]Entry {
	return map[string]Entry{
		"quests":                                 {Kind: "PrimaryFolderEntry"},
		"quests/main_quest":                      {Kind: "FolderEntry", Parent: save.Hash("quests")},
		"quests/main_quest/made_main":            {Kind: Quest, Parent: save.Hash("quests/main_quest"), QuestType: DefaultQuestType, Text: "The Long Errand"},
		"quests/main_quest/made_main/phase":      {Kind: Phase, Parent: save.Hash("quests/main_quest/made_main")},
		"quests/main_quest/made_main/phase/go":   {Kind: Objective, Parent: save.Hash("quests/main_quest/made_main/phase"), Text: "Find her", MaleText: "Find him", Optional: true, Counter: 3},
		"quests/main_quest/made_main/phase/talk": {Kind: Objective, Parent: save.Hash("quests/main_quest/made_main/phase"), Text: "Talk to them"},
		"quests/main_quest/made_side":            {Kind: Quest, Parent: save.Hash("quests/main_quest"), QuestType: "ErrandQuest", Text: "Side job"},
	}
}

func skippedPaths(skipped []Skipped) []string {
	var paths []string
	for _, s := range skipped {
		paths = append(paths, s.Path)
	}
	slices.Sort(paths)
	return paths
}

func TestLoadSkipsBrokenModResources(t *testing.T) {
	install, mod := gameInstall(t)
	writeArchive(t, filepath.Join(mod, "good.archive"), map[string][]byte{
		`mod\quests\good.journal`:     modJournal(),
		`mod\localization\en-us.json`: onscreens(onscreen{0, "mod_title", "A modded quest", ""}),
	})
	writeFile(t, filepath.Join(mod, "good.archive.xl"), []byte(
		"localization:\n  onscreens:\n    en-us: mod\\localization\\en-us.json\njournal:\n  - mod\\quests\\good.journal\n"))
	writeArchive(t, filepath.Join(mod, "bad.archive"), map[string][]byte{
		`bad\garbage.journal`: []byte("not a resource"),
		`bad\garbage.json`:    []byte("not a resource"),
	})
	writeFile(t, filepath.Join(mod, "bad.archive.xl"), []byte(
		"localization:\n  onscreens:\n    en-us: bad\\garbage.json\njournal:\n  - bad\\garbage.journal\n"))

	want := baseWant()
	want["quests/minor_quest"] = Entry{Kind: "FolderEntry", Parent: save.Hash("quests")}
	want["quests/minor_quest/modded"] = Entry{Kind: Quest, Parent: save.Hash("quests/minor_quest"), QuestType: "ChoreQuest", Text: "A modded quest"}

	for range 2 {
		table, skipped, err := LoadWithSkipped(install, "en-us")
		if err != nil {
			t.Fatal(err)
		}
		checkTable(t, table, want)
		if got, want := skippedPaths(skipped), []string{`bad\garbage.journal`, `bad\garbage.json`}; !slices.Equal(got, want) {
			t.Errorf("skipped %v, want %v", got, want)
		}
	}
	checkTable(t, load(t, install), want)
}

func TestLoadFallsBackWhenModOverridesGameResourceWithGarbage(t *testing.T) {
	install, mod := gameInstall(t)
	writeArchive(t, filepath.Join(mod, "broken.archive"), map[string][]byte{
		baseJournalPath:   []byte("not a resource"),
		baseOnscreensPath: []byte("not a resource"),
	})

	table, skipped, err := LoadWithSkipped(install, "en-us")
	if err != nil {
		t.Fatal(err)
	}
	checkTable(t, table, baseWant())
	if got, want := skippedPaths(skipped), []string{baseJournalPath, baseOnscreensPath}; !slices.Equal(got, want) {
		t.Errorf("skipped %v, want %v", got, want)
	}
}

func TestLoadFailsOnBrokenGameJournal(t *testing.T) {
	t.Setenv("XDG_CACHE_HOME", t.TempDir())
	install := t.TempDir()
	content := filepath.Join(install, "archive", "pc", "content")
	writeArchive(t, filepath.Join(content, "basegame_4_gamedata.archive"), map[string][]byte{baseJournalPath: []byte("not a resource")})
	writeArchive(t, filepath.Join(content, "lang_en_text.archive"), map[string][]byte{baseOnscreensPath: baseOnscreens("The Long Errand")})
	if _, _, err := LoadWithSkipped(install, "en-us"); err == nil {
		t.Fatal("no error for a game journal that does not parse")
	}
}

func TestLoadReadsRepeatedXLEntriesOnce(t *testing.T) {
	install, mod := gameInstall(t)
	writeArchive(t, filepath.Join(mod, "dup.archive"), map[string][]byte{`mod\quests\dup.journal`: modJournal()})
	xl := "journal:\n" + strings.Repeat("  - mod\\quests\\dup.journal\n  - MOD\\Quests\\DUP.journal\n  - mod/quests/gone.journal\n", 10000)
	writeFile(t, filepath.Join(mod, "dup.archive.xl"), []byte(xl))

	_, skipped, err := LoadWithSkipped(install, "en-us")
	if err != nil {
		t.Fatal(err)
	}
	if got, want := skippedPaths(skipped), []string{"mod/quests/gone.journal"}; !slices.Equal(got, want) {
		t.Errorf("skipped %v, want %v", got, want)
	}
}

func TestReadXLBoundsWhatItReads(t *testing.T) {
	dir := t.TempDir()
	many := filepath.Join(dir, "many.xl")
	var b strings.Builder
	b.WriteString("journal:\n")
	for i := range maxXLEntries + 10 {
		fmt.Fprintf(&b, "  - mod\\%d.journal\n", i)
	}
	writeFile(t, many, []byte(b.String()))
	huge := filepath.Join(dir, "huge.xl")
	writeFile(t, huge, []byte("journal:\n  - mod\\a.journal\n"+strings.Repeat("# padding\n", maxXLSize/10)))

	journals, _, skipped := readXL([]string{many, huge}, "en-us")
	if len(journals) != maxXLEntries {
		t.Errorf("read %d journals, want %d", len(journals), maxXLEntries)
	}
	if got, want := skippedPaths(skipped), []string{huge, many}; !slices.Equal(got, want) {
		t.Errorf("skipped %v, want %v", got, want)
	}
}

func TestLoadRebuildsCacheWrittenForAnotherEntryLayout(t *testing.T) {
	install, _ := gameInstall(t)
	want := baseWant()
	checkTable(t, load(t, install), want)

	type oldEntry struct {
		Path      string
		Kind      Kind
		Parent    uint32
		QuestType string
	}
	stale := map[uint32]oldEntry{}
	for path, e := range want {
		stale[save.Hash(path)] = oldEntry{path, e.Kind, e.Parent, e.QuestType}
	}
	key, err := cacheKey(install, "en-us", core.ShapeOf(reflect.TypeFor[map[uint32]oldEntry]()))
	if err != nil {
		t.Fatal(err)
	}
	file, err := CacheFile("journal-en-us.gob")
	if err != nil {
		t.Fatal(err)
	}
	var buf bytes.Buffer
	enc := gob.NewEncoder(&buf)
	if err := errors.Join(enc.Encode(key), enc.Encode(stale), enc.Encode([]Skipped(nil))); err != nil {
		t.Fatal(err)
	}
	writeFile(t, file, buf.Bytes())

	checkTable(t, load(t, install), want)
}

func TestReadXLForms(t *testing.T) {
	for name, tc := range map[string]struct {
		xl        string
		journals  []string
		onscreens []string
	}{
		"block list":       {"journal:\n  - a.journal\n  - b.journal\n", []string{"a.journal", "b.journal"}, nil},
		"inline list":      {"journal: [a.journal, \"b.journal\", 'c.journal']\n", []string{"a.journal", "b.journal", "c.journal"}, nil},
		"trailing comment": {"journal:\n  - a.journal # why\n  - 'b #1.journal' # why\n", []string{"a.journal", "b #1.journal"}, nil},
		"comment on key":   {"journal: # mine\n  - a.journal\n", []string{"a.journal"}, nil},
		"scalar":           {"journal: a.journal # why\n", []string{"a.journal"}, nil},
		"tabs":             {"localization:\n\tonscreens:\n\t\ten-us: a.json\n\t\tfr-fr: b.json\n", nil, []string{"a.json"}},
		"crlf and bom":     {"\xef\xbb\xbfjournal:\r\n  - a.journal\r\nlocalization:\r\n  onscreens:\r\n    en-us: a.json\r\n", []string{"a.journal"}, []string{"a.json"}},
		"empty inline":     {"journal: []\n", nil, nil},
	} {
		t.Run(name, func(t *testing.T) {
			file := filepath.Join(t.TempDir(), "a.xl")
			writeFile(t, file, []byte(tc.xl))
			journals, onscreens, skipped := readXL([]string{file}, "en-us")
			if !slices.Equal(journals, tc.journals) || !slices.Equal(onscreens, tc.onscreens) || len(skipped) != 0 {
				t.Errorf("got journals %q onscreens %q skipped %v, want %q %q", journals, onscreens, skipped, tc.journals, tc.onscreens)
			}
		})
	}
}

func TestLoadFindsUpperCaseXLAndReportsUnmatchedPaths(t *testing.T) {
	install, mod := gameInstall(t)
	writeArchive(t, filepath.Join(mod, "good.archive"), map[string][]byte{
		`mod\quests\good.journal`:     modJournal(),
		`mod\localization\en-us.json`: onscreens(onscreen{0, "mod_title", "A modded quest", ""}),
	})
	writeFile(t, filepath.Join(mod, "GOOD.XL"), []byte(
		"localization:\n\tonscreens:\n\t\ten-us: mod\\localization\\en-us.json\njournal: [mod\\quests\\good.journal, mod\\quests\\typo.journal] # two\n"))

	table, skipped, err := LoadWithSkipped(install, "en-us")
	if err != nil {
		t.Fatal(err)
	}
	if got := table[save.Hash("quests/minor_quest/modded")].Text; got != "A modded quest" {
		t.Errorf("modded quest text %q", got)
	}
	if got, want := skippedPaths(skipped), []string{`mod\quests\typo.journal`}; !slices.Equal(got, want) {
		t.Errorf("skipped %v, want %v", got, want)
	}
}

func TestLoadSkipsBrokenModArchiveUntilItIsRemoved(t *testing.T) {
	install, mod := gameInstall(t)
	garbage := filepath.Join(mod, "garbage.archive")
	writeFile(t, garbage, []byte("this is not an archive at all, just text padding it out"))

	table, skipped, err := LoadWithSkipped(install, "en-us")
	if err != nil {
		t.Fatal(err)
	}
	checkTable(t, table, baseWant())
	if got := skippedPaths(skipped); !slices.Equal(got, []string{garbage}) {
		t.Errorf("skipped %v, want [%s]", got, garbage)
	}

	if err := os.Remove(garbage); err != nil {
		t.Fatal(err)
	}
	table, skipped, err = LoadWithSkipped(install, "en-us")
	if err != nil {
		t.Fatal(err)
	}
	checkTable(t, table, baseWant())
	if len(skipped) != 0 {
		t.Errorf("skipped %v after removing the broken archive, want none", skipped)
	}
}
