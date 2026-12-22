package journal

import (
	"bytes"
	"os"
	"slices"
	"testing"
	"time"

	"gbsp/games/cyberpunk-2077/archive"
	"gbsp/games/cyberpunk-2077/save"
)

// realDirs returns the install and saves folders named by GBSP_CYBERPUNK_DIR
// and GBSP_CYBERPUNK_SAVES, or skips the test unless both are set.
func realDirs(t *testing.T) (install, saves string) {
	t.Helper()
	install, saves = os.Getenv("GBSP_CYBERPUNK_DIR"), os.Getenv("GBSP_CYBERPUNK_SAVES")
	if install == "" || saves == "" {
		t.Skip("set GBSP_CYBERPUNK_DIR to the Cyberpunk 2077 install and GBSP_CYBERPUNK_SAVES to its saves folder to run this test")
	}
	return install, saves
}

func TestRealSavesResolve(t *testing.T) {
	install, root := realDirs(t)
	cache := t.TempDir()
	t.Setenv("XDG_CACHE_HOME", cache)

	start := time.Now()
	table, err := Load(install, DefaultLanguage)
	if err != nil {
		t.Fatal(err)
	}
	cold := time.Since(start)
	start = time.Now()
	if _, err := Load(install, DefaultLanguage); err != nil {
		t.Fatal(err)
	}
	warm := time.Since(start)
	file, err := CacheFile("journal-" + DefaultLanguage + ".gob")
	if err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(file)
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("%d entries; cold build %v, warm load %v, cache %d bytes", len(table), cold, warm, info.Size())

	saves, skipped, err := save.List(root)
	if err != nil {
		t.Fatal(err)
	}
	if len(skipped) > 0 {
		t.Fatalf("unreadable saves: %v", skipped)
	}
	if len(saves) == 0 {
		t.Fatalf("no saves under %s", root)
	}
	var rates []float64
	for _, s := range saves {
		j, err := s.Journal()
		if err != nil {
			t.Errorf("%s: %v", s.Name, err)
			continue
		}
		resolved := 0
		for _, e := range j.Entries {
			entry, ok := table[e.Hash]
			if ok {
				resolved++
			}
			if ok && entry.Kind == Quest && e.State == save.Active && entry.Text == "" {
				t.Errorf("%s: active quest %s has no text", s.Name, entry.Path)
			}
		}
		rate := float64(resolved) / float64(len(j.Entries))
		rates = append(rates, rate)
		if rate < 0.98 {
			t.Errorf("%s: %d of %d journal records resolve (%.2f%%), want at least 98%%", s.Name, resolved, len(j.Entries), 100*rate)
		}
		if s.TrackedQuestEntry != "" && s.TrackedQuestEntry != "[nothing]" {
			if got := table[j.Tracked].Path; got != s.TrackedQuestEntry {
				t.Errorf("%s: tracked hash %#x resolves to %q, sidecar says %q", s.Name, j.Tracked, got, s.TrackedQuestEntry)
			}
		}
	}
	slices.Sort(rates)
	t.Logf("%d saves; resolution min %.2f%%, median %.2f%%, max %.2f%%", len(rates), 100*rates[0], 100*rates[len(rates)/2], 100*rates[len(rates)-1])
}

func TestRealResourcesRejectTruncationAndSurviveBitFlips(t *testing.T) {
	install, _ := realDirs(t)
	paths, err := archive.Paths(install)
	if err != nil {
		t.Fatal(err)
	}
	set, err := archive.OpenSet(paths)
	if err != nil {
		t.Fatal(err)
	}
	defer set.Close()
	for _, r := range []struct {
		path  string
		parse func([]byte) error
	}{
		{`ep1\journal\cooked_journal.journal`, func(b []byte) error { _, err := readJournal(b); return err }},
		{`ep1\localization\en-us\onscreens\onscreens.json`, func(b []byte) error { return newTexts().read(b) }},
	} {
		data, err := set.Read(r.path)
		if err != nil {
			t.Fatal(err)
		}
		if err := r.parse(data); err != nil {
			t.Fatalf("%s: %v", r.path, err)
		}
		step := 1 + len(data)/500
		for n := 0; n < len(data); n += step {
			if err := r.parse(data[:n]); err == nil {
				t.Errorf("%s truncated to %d bytes: no error", r.path, n)
			}
		}
		for i := 0; i < len(data); i += step {
			flipped := bytes.Clone(data)
			flipped[i] ^= 0xff
			r.parse(flipped)
		}
	}
}
