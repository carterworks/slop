package journal

import (
	"os"
	"path/filepath"
	"reflect"
	"testing"
	"time"
)

func resolve(t *testing.T, install string, keys ...string) map[string]Text {
	t.Helper()
	got, err := Resolve(install, "en-us", keys)
	if err != nil {
		t.Fatal(err)
	}
	return got
}

func TestResolveNamesKnownKeysOnly(t *testing.T) {
	install, mod := gameInstall(t)
	writeArchive(t, filepath.Join(mod, "places.archive"), map[string][]byte{
		`mod\localization\en-us.json`: onscreens(onscreen{40, "", "Lantern Quay", ""}),
	})
	writeFile(t, filepath.Join(mod, "places.archive.xl"), []byte("localization:\n  onscreens:\n    en-us: mod\\localization\\en-us.json\n"))

	// The game's tables sometimes spell the prefix "Lockey", which the game reads all the same.
	got := resolve(t, install, "LocKey#7", "Lockey#7", "LocKey#8", "LocKey#40", "LocKey#99", "Story-base-made_side_title", "")
	want := map[string]Text{
		"LocKey#7":  {Female: "The Long Errand"},
		"Lockey#7":  {Female: "The Long Errand"},
		"LocKey#8":  {Female: "Find her", Male: "Find him"},
		"LocKey#40": {Female: "Lantern Quay"},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}

func TestResolveReadsTheArchivesOnlyForKeysNotAskedBefore(t *testing.T) {
	install, _ := gameInstall(t)
	resolve(t, install, "LocKey#7", "LocKey#99")

	// Garble the archive without changing its size or time, so that only a read of it fails.
	lang := filepath.Join(install, "archive", "pc", "content", "lang_en_text.archive")
	info, err := os.Stat(lang)
	if err != nil {
		t.Fatal(err)
	}
	writeFile(t, lang, make([]byte, info.Size()))
	if err := os.Chtimes(lang, info.ModTime(), info.ModTime()); err != nil {
		t.Fatal(err)
	}
	if got := resolve(t, install, "LocKey#7", "LocKey#99"); got["LocKey#7"].Female != "The Long Errand" || len(got) != 1 {
		t.Fatalf("from the cache: %v", got)
	}
	if _, err := Resolve(install, "en-us", []string{"LocKey#8"}); err == nil {
		t.Fatal("a key not asked before was answered without reading the archives")
	}

	later := info.ModTime().Add(time.Second)
	writeArchive(t, lang, map[string][]byte{baseOnscreensPath: baseOnscreens("The Big Errand")})
	if err := os.Chtimes(lang, later, later); err != nil {
		t.Fatal(err)
	}
	if got := resolve(t, install, "LocKey#7"); got["LocKey#7"].Female != "The Big Errand" {
		t.Fatalf("after the archive changed: %v", got)
	}
}
