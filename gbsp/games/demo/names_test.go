package demo_test

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"gbsp/core"
	"gbsp/games/demo/sim"
)

func (f *fixture) quests(url, query string) questLog {
	f.t.Helper()
	res, body := f.getFrom(url, "quests"+query)
	var got questLog
	if err := json.Unmarshal([]byte(body), &got); err != nil || res.StatusCode != 200 {
		f.t.Fatalf("quests%s: %d %v %s", query, res.StatusCode, err, body)
	}
	return got
}

func titles(log questLog) string {
	var all []string
	for _, q := range append(log.Quests.Active, log.Quests.Succeeded...) {
		all = append(all, q.Title)
	}
	return strings.Join(all, "|")
}

func (f *fixture) replaceIn(path, old, new string, mod time.Time) {
	f.t.Helper()
	data, err := os.ReadFile(path)
	if err != nil || !strings.Contains(string(data), old) {
		f.t.Fatalf("%s: %v, or no %q in it", path, err, old)
	}
	if err := os.WriteFile(path, []byte(strings.ReplaceAll(string(data), old, new)), 0o644); err != nil {
		f.t.Fatal(err)
	}
	if !mod.IsZero() {
		if err := os.Chtimes(path, mod, mod); err != nil {
			f.t.Fatal(err)
		}
	}
}

func TestNamesAreInThePlayersLanguage(t *testing.T) {
	f := newFixture(t, func(o *sim.Options) { o.Language = "de-de" })
	f.play(10 * time.Minute)
	got := f.quests(f.url, "")
	if got.Language != "de-de" || !strings.HasPrefix(got.Quests.Active[0].Title, "Paket ") {
		t.Fatalf("%s: %s", got.Language, titles(got))
	}
}

func TestModQuestsAreNamedAndABrokenModIsIgnored(t *testing.T) {
	f := newFixture(t, func(o *sim.Options) { o.BrokenMod = true })
	f.play(10 * time.Minute)
	got := f.quests(f.url, "")
	if len(got.Ignored) != 1 || got.Ignored[0].File != "broken.mod.json" || got.Ignored[0].Reason == "" {
		t.Fatalf("ignored %+v", got.Ignored)
	}
	last := got.Quests.Active[len(got.Quests.Active)-1]
	if last.Path != "lamplighter" || last.Title != "Light the Harbour Lamps" || last.Type != "side" ||
		len(last.Objectives) != 1 || last.Objectives[0].Text != "Light the lamp at the Fishmarket" {
		t.Fatalf("mod quest %+v", last)
	}
}

func TestNamesAreCachedOnDiskUntilTheDataChanges(t *testing.T) {
	f := newFixture(t)
	f.play(10 * time.Minute)
	if got := titles(f.quests(f.url, "")); !strings.Contains(got, "Parcel 1") {
		t.Fatalf("titles %s", got)
	}

	cache := userCacheFile(t)
	f.replaceIn(cache, "Parcel ", "Cached ", time.Time{})
	second := f.serve()
	if got := titles(f.quests(second, "")); strings.Contains(got, "Parcel") || !strings.Contains(got, "Cached 1") {
		t.Fatalf("a second handler did not use the cache: %s", got)
	}

	f.replaceIn(filepath.Join(f.opt.Install, "data", "localization", "en-us.json"), "Parcel ", "Delivery ", start.Add(time.Hour))
	if got := titles(f.quests(second, "")); strings.Contains(got, "Cached") || !strings.Contains(got, "Delivery 1") {
		t.Fatalf("not rebuilt after the data changed: %s", got)
	}
}

// userCacheFile is gob, which writes each string's length before it, so a test that edits it
// replaces text with text of the same length.
func userCacheFile(t *testing.T) string {
	t.Helper()
	dir, err := core.CacheDir("demo")
	if err != nil {
		t.Fatal(err)
	}
	return filepath.Join(dir, "names-en-us.gob")
}

func TestIdenticalFilesInAnotherFolderShareOneCacheEntry(t *testing.T) {
	first := newFixture(t)
	first.play(10 * time.Minute)
	first.quests(first.url, "")
	first.replaceIn(userCacheFile(t), "Parcel ", "Cached ", time.Time{})

	second := newFixture(t)
	second.play(10 * time.Minute)
	redirectUserCache(t, first.root)
	if got := titles(second.quests(second.url, "")); !strings.Contains(got, "Cached 1") {
		t.Fatalf("the cache was not shared: %s", got)
	}

	second.replaceIn(filepath.Join(second.opt.Install, "data", "localization", "en-us.json"), "Parcel ", "Delivery ", start.Add(time.Hour))
	if got := titles(second.quests(second.url, "")); strings.Contains(got, "Cached") || !strings.Contains(got, "Delivery 1") {
		t.Fatalf("not rebuilt after a file changed: %s", got)
	}
}

func TestNamesFromTheCacheAreServedAsBuilt(t *testing.T) {
	f := newFixture(t)
	f.play(10 * time.Minute)
	_, built := f.get("quests")
	_, cached := f.getFrom(f.serve(), "quests")
	if !strings.Contains(built, `"ignored":[]`) || cached != built {
		t.Fatalf("built:\n%s\nfrom the cache:\n%s", built, cached)
	}
}
