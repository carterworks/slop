package save_test

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"gbsp/games/big-walk/save"
)

const secret = "made-up-password"

func madeUp(name string, keys ...string) string {
	entries := []string{`{"key":"76500000000000001","value":3}`}
	for _, k := range keys {
		entries = append(entries, fmt.Sprintf(`{"key":%q,"value":1}`, k))
	}
	return fmt.Sprintf(`{"slotName":%q,"password":%q,"filenameUid":"0123456789abcdef","totalPlaytime":12.5,`+
		`"entries":[%s],"stringEntries":[{"key":"k","value":"v"}],"inventory":[]}`, name, secret, strings.Join(entries, ","))
}

func wanted(k string) bool { return strings.HasPrefix(k, "want") }

func TestASaveGivesItsNameAndTheKeysAskedFor(t *testing.T) {
	s, err := save.Parse(strings.NewReader(madeUp("Slot", "wantOne", "other", "wantTwo")), wanted)
	if err != nil {
		t.Fatal(err)
	}
	if s.Name != "Slot" || len(s.Keys) != 2 || !s.Keys["wantOne"] || !s.Keys["wantTwo"] {
		t.Fatalf("save %+v", s)
	}
	if strings.Contains(fmt.Sprintf("%#v", s), secret) || strings.Contains(fmt.Sprintf("%#v", s), "765") {
		t.Fatal("the password or a platform id was kept")
	}
}

func TestWhatIsNotASaveIsRefused(t *testing.T) {
	for name, text := range map[string]string{
		"empty":            "",
		"half written":     madeUp("Slot")[:40],
		"no name":          `{"entries":[]}`,
		"no entries":       `{"slotName":"x"}`,
		"a nameless entry": `{"slotName":"x","entries":[{"value":1}]}`,
		"a list":           `[]`,
		"too large":        `{"slotName":"` + strings.Repeat("x", 17<<20) + `","entries":[]}`,
	} {
		if _, err := save.Parse(strings.NewReader(text), wanted); !errors.Is(err, save.ErrUnreadable) {
			t.Errorf("%s: err = %v, want ErrUnreadable", name, err)
		}
	}
}

func write(t *testing.T, dir, file, content string, at time.Time) {
	t.Helper()
	path := filepath.Join(dir, file)
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(path, at, at); err != nil {
		t.Fatal(err)
	}
}

func TestSavesAreListedNewestFirst(t *testing.T) {
	dir := t.TempDir()
	now := time.Now().Truncate(time.Second)
	write(t, dir, "save_Old_0000000000000001.sav", madeUp("Old", "wantA"), now.Add(-time.Hour))
	write(t, dir, "save_New_0000000000000002.sav", madeUp("New", "wantB"), now.Add(-time.Minute))
	write(t, dir, "save_Torn_0000000000000003.sav", madeUp("Torn")[:30], now)
	write(t, dir, "save_Torn_0000000000000003.sav.bak", madeUp("Torn", "wantC"), now.Add(-2*time.Minute))
	write(t, dir, "save_Lost_0000000000000004.sav", "{", now)
	write(t, dir, "save_Dup_0000000000000005.sav", madeUp("New", "wantOlder"), now.Add(-3*time.Hour))
	write(t, dir, "notes.txt", "not a save", now)

	saves, skipped, err := save.List(dir, wanted)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, s := range saves {
		names = append(names, s.Name)
	}
	if strings.Join(names, ",") != "New,Torn,Old" || skipped != 1 {
		t.Fatalf("saves %v, skipped %d", names, skipped)
	}
	if !saves[1].Keys["wantC"] || !saves[1].Time.Equal(now.Add(-2*time.Minute)) {
		t.Errorf("a torn save was not read from its copy: %+v", saves[1])
	}
	if s, ok := save.Newest(saves, ""); !ok || s.Name != "New" || !s.Keys["wantB"] {
		t.Errorf("newest %+v", s)
	}
	if s, ok := save.Newest(saves, "Old"); !ok || !s.Keys["wantA"] {
		t.Errorf("named %+v", s)
	}
	if _, ok := save.Newest(saves, "Missing"); ok {
		t.Error("a missing save was found")
	}
}

func TestAMissingFolderHasNoSaves(t *testing.T) {
	saves, skipped, err := save.List(filepath.Join(t.TempDir(), "absent"), wanted)
	if err != nil || len(saves) != 0 || skipped != 0 {
		t.Fatalf("%v %d %v", saves, skipped, err)
	}
}

func FuzzParse(f *testing.F) {
	f.Add([]byte(madeUp("Slot", "wantOne")))
	f.Fuzz(func(t *testing.T, data []byte) {
		save.Parse(bytes.NewReader(data), wanted)
	})
}

func TestSavesInAFolderWithBracketsInItsPathAreListed(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "Users [old]")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	write(t, dir, "save_Slot_0000000000000001.sav", madeUp("Slot"), time.Now())
	if saves, _, err := save.List(dir, wanted); err != nil || len(saves) != 1 {
		t.Fatalf("%v %v", saves, err)
	}
}
