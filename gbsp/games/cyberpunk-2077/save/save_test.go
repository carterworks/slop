package save

import (
	"bytes"
	"encoding/binary"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"testing"
	"time"

	"gbsp/games/cyberpunk-2077/save/savetest"
)

const (
	trackedPath = "quests/made_main/act_one/errand/harbour/wait_a_day"
	otherPath   = "quests/made_minor/made_errand/made_errand/04_chapel"
)

func buildSav(t *testing.T) []byte {
	t.Helper()
	return savetest.Sav([]savetest.Record{
		{Hash: Hash(trackedPath), State: 2, Timestamp: 100},
		{Hash: Hash(otherPath), State: 3, Timestamp: 200},
		{Hash: 0xdeadbeef, State: 4, Timestamp: 300},
	}, Hash(trackedPath))
}

func sidecar(name, ts, playthrough string) string {
	return savetest.Sidecar(name, ts, playthrough, trackedPath)
}

func TestListAndJournal(t *testing.T) {
	root := t.TempDir()
	sav := buildSav(t)
	savetest.Write(t, root, "AutoSave-1", sidecar("AutoSave-1", "07:12:39, 6.11.2023", "aaaa"), sav, time.Date(2023, 11, 6, 7, 12, 39, 0, time.UTC))
	savetest.Write(t, root, "AutoSave-2", sidecar("AutoSave-2", "08:00:00, 6.11.2023", "aaaa"), sav, time.Date(2023, 11, 6, 8, 0, 0, 0, time.UTC))
	savetest.Write(t, root, "Other-1", sidecar("Other-1", "09:00:00, 1.1.2024", "bbbb"), sav, time.Date(2024, 1, 1, 9, 0, 0, 0, time.UTC))
	if err := os.MkdirAll(filepath.Join(root, "no-sidecar"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "user.gls"), nil, 0o644); err != nil {
		t.Fatal(err)
	}

	saves, _, err := List(root)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, s := range saves {
		names = append(names, s.Name)
	}
	if want := []string{"Other-1", "AutoSave-2", "AutoSave-1"}; fmt.Sprint(names) != fmt.Sprint(want) {
		t.Fatalf("order = %v, want %v", names, want)
	}

	s := saves[1]
	if s.PlayerPosition != (Position{1.5, -2.5, 3}) || s.PlaythroughID != "aaaa" || s.SaveVersion != 269 ||
		s.TrackedQuestEntry != trackedPath || s.Level != 11 || s.LifePath != "MadeUpPath" || s.Time.IsZero() {
		t.Fatalf("sidecar not parsed: %+v", s)
	}

	groups := Playthroughs(saves)
	if len(groups) != 2 || groups[0].ID != "bbbb" || len(groups[1].Saves) != 2 || groups[1].Saves[0].Name != "AutoSave-2" {
		t.Fatalf("groups = %+v", groups)
	}

	j, err := s.Journal()
	if err != nil {
		t.Fatal(err)
	}
	if len(j.Entries) != 3 || j.Tracked != Hash(s.TrackedQuestEntry) {
		t.Fatalf("journal = %+v", j)
	}
	if want := (Entry{Hash(trackedPath), Active, 100}); j.Entries[0] != want {
		t.Fatalf("entry 0 = %+v, want %+v", j.Entries[0], want)
	}
	if j.Entries[1].State != Succeeded || j.Entries[2].State != Failed || j.Entries[2].Timestamp != 300 {
		t.Fatalf("entries = %+v", j.Entries)
	}

	a, err := openArchive(sav)
	if err != nil {
		t.Fatal(err)
	}
	if got, err := a.node("Filler"); err != nil || string(got[4:]) != "ababababababx" {
		t.Fatalf("filler = %q, %v", got, err)
	}
}

func TestParseJournalRejectsTruncationAndSurvivesBitFlips(t *testing.T) {
	sav := buildSav(t)
	assertDamageHandled(t, sav, 1)
}

func assertDamageHandled(t *testing.T, sav []byte, step int) {
	t.Helper()
	for n := 0; n < len(sav); n += step {
		if _, err := ParseJournal(sav[:n]); err == nil {
			t.Fatalf("truncated to %d bytes: no error", n)
		}
	}
	for i := 0; i < len(sav); i += step {
		flipped := bytes.Clone(sav)
		flipped[i] ^= 0xff
		ParseJournal(flipped)
	}
}

func TestRealSaves(t *testing.T) {
	root := os.Getenv("GBSP_CYBERPUNK_SAVES")
	if root == "" {
		t.Skip("set GBSP_CYBERPUNK_SAVES to the Cyberpunk 2077 saves folder to run this test")
	}
	saves, skipped, err := List(root)
	if err != nil {
		t.Fatal(err)
	}
	if len(skipped) > 0 {
		t.Fatalf("unreadable saves: %v", skipped)
	}
	if len(saves) == 0 {
		t.Fatalf("no saves under %s", root)
	}
	for _, s := range saves {
		t.Run(s.Name, func(t *testing.T) {
			data, err := os.ReadFile(filepath.Join(s.Dir, "sav.dat"))
			if err != nil {
				t.Fatal(err)
			}
			a, err := openArchive(data)
			if err != nil {
				t.Fatal(err)
			}
			node, err := a.node("JournalManager")
			if err != nil {
				t.Fatal(err)
			}
			t.Logf("save version %d", s.SaveVersion)
			count := int(binary.LittleEndian.Uint32(node[4:]))
			if len(node) < 12+15*count {
				t.Errorf("node size %d too small for %d records", len(node), count)
			}
			j, err := s.Journal()
			if err != nil {
				t.Fatal(err)
			}
			if len(j.Entries) != count {
				t.Errorf("%d entries, header says %d", len(j.Entries), count)
			}
			if s.Time.IsZero() {
				t.Errorf("no modification time for %s", s.Dir)
			}
			if s.TrackedQuestEntry == "[nothing]" {
				if j.Tracked != 0 {
					t.Errorf("sidecar tracks nothing, sav.dat tracks %#x", j.Tracked)
				}
			} else if s.TrackedQuestEntry != "" && Hash(s.TrackedQuestEntry) != j.Tracked {
				t.Errorf("hash of %q = %#x, sav.dat tracks %#x", s.TrackedQuestEntry, Hash(s.TrackedQuestEntry), j.Tracked)
			}
			if s.Name == saves[0].Name {
				assertDamageHandled(t, data, 1+len(data)/40)
			}
		})
	}
}

func allocated(f func()) uint64 {
	var before, after runtime.MemStats
	runtime.GC()
	runtime.ReadMemStats(&before)
	f()
	runtime.ReadMemStats(&after)
	return after.TotalAlloc - before.TotalAlloc
}

func TestRejectsChunkTableThatExpandsBeyondTheFile(t *testing.T) {
	const entries = 2000
	// One 1 KB chunk that LZ4 expands about 255:1, listed over and over.
	block := append([]byte{0x1f, 'a', 1, 0}, bytes.Repeat([]byte{255}, 1000)...)
	block = append(block, 0)
	size := 1 + 4 + 15 + 255*1000
	chunk := savetest.Chunk4ZLX(block, size)

	data := append([]byte("VASC"), make([]byte, 21)...)
	data = append(data, "FZLC"...)
	data = savetest.Put32(data, entries)
	chunkAt := 33 + 12*entries
	for range entries {
		data = savetest.Put32(savetest.Put32(savetest.Put32(data, uint32(chunkAt)), uint32(len(chunk))), uint32(size))
	}
	data = append(data, chunk...)

	var err error
	bytesAllocated := allocated(func() { _, err = ParseJournal(data) })
	t.Logf("%d-byte file, %d MiB allocated", len(data), bytesAllocated>>20)
	if err == nil {
		t.Fatal("no error")
	}
	if bytesAllocated > 32<<20 {
		t.Fatalf("allocated %d MiB for a %d-byte file", bytesAllocated>>20, len(data))
	}
}

func TestSaveTimeIsWhenSavDatWasWritten(t *testing.T) {
	root := t.TempDir()
	saved := time.Date(2023, 11, 6, 7, 12, 39, 0, time.UTC)
	dir := savetest.Write(t, root, "AutoSave-1", sidecar("AutoSave-1", "not a time", "aaaa"), buildSav(t), saved)
	s, err := ReadSave(dir)
	if err != nil {
		t.Fatal(err)
	}
	if !s.Time.Equal(saved) || s.TimestampString != "not a time" {
		t.Fatalf("Time = %v, TimestampString = %q; want %v and the sidecar's text", s.Time, s.TimestampString, saved)
	}
}

func TestListReportsUnreadableSavesAndIgnoresAbsentOnes(t *testing.T) {
	root := t.TempDir()
	saved := time.Now()
	savetest.Write(t, root, "good", sidecar("good", "", "aaaa"), buildSav(t), saved)
	half := savetest.Write(t, root, "half-written", `{"Data":{"metadata":{"name":"half`, buildSav(t), saved)
	wrongType := savetest.Write(t, root, "wrong-type", `{"Data":{"metadata":{"level":"eleven"}}}`, buildSav(t), saved)
	noSav := savetest.Write(t, root, "no-sav", sidecar("no-sav", "", "aaaa"), nil, saved)
	if err := os.Remove(filepath.Join(noSav, "sav.dat")); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(root, "no-sidecar"), 0o755); err != nil {
		t.Fatal(err)
	}

	saves, skipped, err := List(root)
	if err != nil {
		t.Fatal(err)
	}
	if len(saves) != 1 || saves[0].Name != "good" {
		t.Fatalf("saves = %+v, want only good", saves)
	}
	var dirs []string
	for _, s := range skipped {
		dirs = append(dirs, s.Dir)
		if s.Err == nil {
			t.Errorf("%s skipped without a reason", s.Dir)
		}
	}
	slices.Sort(dirs)
	if want := []string{half, wrongType}; !slices.Equal(dirs, want) {
		t.Fatalf("skipped = %v, want %v", dirs, want)
	}
}

func TestStateString(t *testing.T) {
	for state, want := range map[State]string{Inactive: "Inactive", Active: "Active", Succeeded: "Succeeded", Failed: "Failed", 0: "State(0)", 9: "State(9)"} {
		if got := state.String(); got != want {
			t.Errorf("State(%d) = %q, want %q", uint32(state), got, want)
		}
	}
}

func TestPlaythroughsAreNewestFirstWhateverTheInputOrder(t *testing.T) {
	at := func(h int) time.Time { return time.Date(2024, 1, 1, h, 0, 0, 0, time.UTC) }
	mk := func(name, playthrough string, h int) Save {
		return Save{Metadata: Metadata{Name: name, PlaythroughID: playthrough}, Time: at(h)}
	}
	oldestFirst := []Save{mk("a1", "a", 1), mk("old1", "", 2), mk("b1", "b", 3), mk("a2", "a", 4), mk("old2", "", 0)}

	var got []string
	for _, g := range Playthroughs(oldestFirst) {
		for _, s := range g.Saves {
			got = append(got, g.ID+":"+s.Name)
		}
	}
	want := []string{"a:a2", "a:a1", "b:b1", ":old1", ":old2"}
	if !slices.Equal(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}
