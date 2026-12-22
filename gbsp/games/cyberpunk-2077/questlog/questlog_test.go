package questlog

import (
	"encoding/json"
	"maps"
	"os"
	"slices"
	"strings"
	"testing"

	"gbsp/games/cyberpunk-2077/journal"
	"gbsp/games/cyberpunk-2077/save"
)

type fixture struct {
	table   journal.Table
	journal save.Journal
}

func (f *fixture) add(e journal.Entry, parent string, state save.State, ts uint32) {
	if parent != "" {
		e.Parent = save.Hash(parent)
	}
	h := save.Hash(e.Path)
	f.table[h] = e
	f.journal.Entries = append(f.journal.Entries, save.Entry{Hash: h, State: state, Timestamp: ts})
}

func newFixture() *fixture { return &fixture{table: journal.Table{}} }

func (f *fixture) quest(path, title, typ string, state save.State, ts uint32) {
	f.add(journal.Entry{Path: path, Kind: journal.Quest, QuestType: typ, Text: title}, "quests", state, ts)
}

// objective puts objectives in the journal in the order they are added.
func (f *fixture) objective(path, parent, text string, state save.State, ts uint32) {
	f.add(journal.Entry{Path: path, Kind: journal.Objective, Text: text, Order: len(f.table)}, parent, state, ts)
}

func (f *fixture) description(path, parent, text string, state save.State, order int) {
	f.add(journal.Entry{Path: path, Kind: journal.Description, Text: text, Order: order}, parent, state, 0)
}

func TestDescriptionIsWhatTheJournalScreenShows(t *testing.T) {
	f := newFixture()
	f.quest("q/a", "Alpha", "Errand", save.Active, 1)
	f.add(journal.Entry{Path: "q/a/p", Kind: journal.Phase}, "q/a", save.Active, 1)
	f.add(journal.Entry{Path: "q/a/p/o", Kind: journal.Objective, Text: "done"}, "q/a/p", save.Succeeded, 1)
	f.add(journal.Entry{Path: "q/a/later", Kind: journal.Phase}, "q/a", save.Inactive, 1)
	f.description("q/a/again", "q/a", "It began.", save.Active, 6)
	f.description("q/a/p/o/then", "q/a/p/o", "It went on.", save.Active, 4)
	f.description("q/a/p/o/closed", "q/a/p/o", "Below a finished objective.", save.Succeeded, 5)
	f.description("q/a/first", "q/a", "It began.", save.Active, 2)
	f.description("q/a/unseen", "q/a", "Not yet.", save.Inactive, 3)
	f.description("q/a/later/d", "q/a/later", "Under an inactive phase.", save.Active, 1)
	f.table[save.Hash("q/a/unrecorded")] = journal.Entry{Path: "q/a/unrecorded", Kind: journal.Description, Parent: save.Hash("q/a"), Text: "Never recorded.", Order: 7}
	f.quest("q/b", "Beta", "Errand", save.Active, 1)
	f.quest("q/c", "Gamma", "Errand", save.Succeeded, 1)
	f.description("q/c/d", "q/c", "Over.", save.Active, 8)

	got := Build(f.journal, f.table, false)
	descriptions := map[string]string{}
	for _, q := range slices.Concat(got.Active, got.Succeeded) {
		descriptions[q.Title] = q.Description
	}
	want := map[string]string{"Alpha": "It began. It went on.", "Beta": "", "Gamma": ""}
	if !maps.Equal(descriptions, want) {
		t.Fatalf("descriptions = %q, want %q", descriptions, want)
	}
}

func TestObjectivesInJournalOrder(t *testing.T) {
	f := newFixture()
	f.quest("q/a", "Alpha", "Errand", save.Active, 10)
	f.add(journal.Entry{Path: "q/a/p", Kind: journal.Phase}, "q/a", save.Active, 10)
	f.add(journal.Entry{Path: "q/a/p/q", Kind: journal.Phase}, "q/a/p", save.Active, 10)
	f.objective("q/a/p/q/z", "q/a/p/q", "first", save.Active, 30)
	f.objective("q/a/p/q/later", "q/a/p/q", "not yet", save.Inactive, 50)
	f.objective("q/a/p/q/o3", "q/a/p/q", "done", save.Succeeded, 40)
	f.objective("q/a/p/q/a", "q/a/p/q", "second", save.Active, 20)
	f.objective("q/a/p/q/m", "q/a/p/q", "third", save.Active, 99)
	o := f.table[save.Hash("q/a/p/q/a")]
	o.Optional, o.Counter = true, 5
	f.table[save.Hash("q/a/p/q/a")] = o

	got := Build(f.journal, f.table, false)
	if len(got.Active) != 1 || len(got.Succeeded) != 0 || len(got.Failed) != 0 {
		t.Fatalf("got %+v", got)
	}
	want := []Objective{{Text: "first"}, {Text: "second", Optional: true, Counter: 5}, {Text: "third"}}
	if !slices.Equal(got.Active[0].Objectives, want) {
		t.Fatalf("objectives = %+v, want %+v", got.Active[0].Objectives, want)
	}
}

func TestTrackedObjectiveFlagsItsQuest(t *testing.T) {
	f := newFixture()
	f.quest("q/a", "Alpha", listGroups[0][0], save.Active, 10)
	f.quest("q/b", "Beta", listGroups[1][0], save.Active, 99)
	f.objective("q/a/o", "q/a", "go", save.Active, 10)
	f.objective("q/b/o", "q/b", "wait", save.Active, 99)
	f.journal.Tracked = save.Hash("q/b/o")

	got := Build(f.journal, f.table, false)
	if got.Active[1].Title != "Beta" || !got.Active[1].Tracked || !got.Active[1].Objectives[0].Tracked {
		t.Fatalf("tracked quest not flagged in its place: %+v", got.Active)
	}
	if got.Active[0].Tracked || got.Active[0].Objectives[0].Tracked {
		t.Fatalf("other quest flagged: %+v", got.Active[0])
	}
}

func TestSkipsWhatItCannotName(t *testing.T) {
	f := newFixture()
	f.quest("q/untitled", "", "Errand", save.Active, 1)
	f.objective("q/untitled/o", "q/untitled", "orphan", save.Active, 1)
	f.quest("q/ok", "Ok", "Errand", save.Active, 1)
	f.journal.Entries = append(f.journal.Entries, save.Entry{Hash: 12345, State: save.Active, Timestamp: 1})
	f.add(journal.Entry{Path: "lost/o", Kind: journal.Objective, Text: "lost"}, "missing", save.Active, 1)

	got := Build(f.journal, f.table, false)
	if len(got.Active) != 1 || got.Active[0].Title != "Ok" || len(got.Active[0].Objectives) != 0 {
		t.Fatalf("got %+v", got)
	}
}

func TestParentCycleTerminates(t *testing.T) {
	f := newFixture()
	f.add(journal.Entry{Path: "x", Kind: journal.Phase, Parent: save.Hash("y")}, "", save.Active, 1)
	f.add(journal.Entry{Path: "y", Kind: journal.Phase, Parent: save.Hash("x")}, "", save.Active, 1)
	f.add(journal.Entry{Path: "x/o", Kind: journal.Objective, Text: "loop", Parent: save.Hash("x")}, "", save.Active, 1)
	f.journal.Tracked = save.Hash("x/o")

	got := Build(f.journal, f.table, false)
	if len(got.Active) != 0 {
		t.Fatalf("got %+v", got)
	}
}

func titles(quests []Quest) []string {
	var out []string
	for _, q := range quests {
		out = append(out, q.Title)
	}
	return out
}

// The types come from listGroups, so that the test names none of the game's; Unlisted is in no group.
func TestActiveQuestsInTheOrderOfTheGamesList(t *testing.T) {
	f := newFixture()
	f.quest("q/courier", "Courier", listGroups[6][0], save.Active, 90)
	f.quest("q/ncpd", "NCPD", listGroups[4][0], save.Active, 80)
	f.quest("q/apartment", "Apartment", listGroups[5][0], save.Active, 85)
	f.quest("q/psycho", "Psycho", listGroups[3][0], save.Active, 70)
	f.quest("q/street", "Street", listGroups[2][0], save.Active, 60)
	f.quest("q/vehicle", "Vehicle", "Unlisted", save.Active, 1)
	f.quest("q/main-old", "MainOld", listGroups[0][0], save.Active, 1)
	f.quest("q/main-new", "MainNew", listGroups[0][0], save.Active, 2)
	f.objective("q/main-old/o", "q/main-old", "o", save.Active, 40)
	f.objective("q/main-new/o", "q/main-new", "o", save.Active, 30)

	f.quest("q/side", "Side", listGroups[1][0], save.Active, 100)
	f.objective("q/side/o", "q/side", "o", save.Active, 10)
	f.quest("q/minor", "Minor", listGroups[1][1], save.Active, 5)
	f.add(journal.Entry{Path: "q/minor/p", Kind: journal.Phase}, "q/minor", save.Active, 5)
	f.objective("q/minor/p/o", "q/minor/p", "o", save.Active, 20)
	f.quest("q/courier-side", "CourierSide", listGroups[1][2], save.Active, 15)
	f.objective("q/courier-side/o", "q/courier-side", "o", save.Active, 15)
	f.objective("q/courier-side/done", "q/courier-side", "done", save.Succeeded, 500)
	f.add(journal.Entry{Path: "q/courier-side/later", Kind: journal.Phase}, "q/courier-side", save.Inactive, 600)
	f.add(journal.Entry{Path: "q/courier-side/pin", Kind: "QuestMapPin"}, "q/courier-side", save.Inactive, 16)
	f.journal.Tracked = save.Hash("q/side/o")

	got := Build(f.journal, f.table, false).Active
	want := []string{"Vehicle", "MainOld", "MainNew", "Minor", "CourierSide", "Side", "Street", "Psycho", "NCPD", "Apartment", "Courier"}
	if !slices.Equal(titles(got), want) {
		t.Fatalf("order = %v, want %v", titles(got), want)
	}
}

func TestFinishedQuestsNewestFirst(t *testing.T) {
	f := newFixture()
	f.quest("q/main-old", "MainOld", "Errand", save.Succeeded, 10)
	f.quest("q/side-new", "SideNew", "Errand", save.Succeeded, 30)
	f.objective("q/side-new/o", "q/side-new", "o", save.Succeeded, 30)
	f.quest("q/main-new", "MainNew", "Errand", save.Succeeded, 20)
	f.quest("q/lost-old", "LostOld", "Errand", save.Failed, 1)
	f.quest("q/lost-new", "LostNew", "Errand", save.Failed, 2)

	got := Build(f.journal, f.table, false)
	if want := []string{"SideNew", "MainNew", "MainOld"}; !slices.Equal(titles(got.Succeeded), want) {
		t.Errorf("succeeded = %v, want %v", titles(got.Succeeded), want)
	}
	if want := []string{"LostNew", "LostOld"}; !slices.Equal(titles(got.Failed), want) {
		t.Errorf("failed = %v, want %v", titles(got.Failed), want)
	}
}

func TestMaleText(t *testing.T) {
	f := newFixture()
	f.add(journal.Entry{Path: "q/a", Kind: journal.Quest, QuestType: "Errand", Text: "Her", MaleText: "Him"}, "quests", save.Active, 1)
	f.add(journal.Entry{Path: "q/a/o", Kind: journal.Objective, Text: "She", MaleText: "He"}, "q/a", save.Active, 1)
	f.add(journal.Entry{Path: "q/a/d", Kind: journal.Description, Text: "Hers.", MaleText: "His."}, "q/a", save.Active, 1)
	f.quest("q/b", "Same", "Errand", save.Active, 0)

	for _, male := range []bool{false, true} {
		got := Build(f.journal, f.table, male)
		title, text, description := "Her", "She", "Hers."
		if male {
			title, text, description = "Him", "He", "His."
		}
		var a Quest
		for _, q := range got.Active {
			if q.Path == "q/a" {
				a = q
			}
		}
		if a.Title != title || a.Objectives[0].Text != text || a.Description != description {
			t.Fatalf("male=%v: %+v", male, a)
		}
	}
}

func TestJSON(t *testing.T) {
	f := newFixture()
	f.quest("q/a", "Alpha", listGroups[0][0], save.Active, 1)
	f.objective("q/a/o", "q/a", "Go", save.Active, 1)
	f.objective("q/a/n", "q/a", "Collect", save.Active, 0)
	n := f.table[save.Hash("q/a/n")]
	n.Optional, n.Counter = true, 3
	f.table[save.Hash("q/a/n")] = n
	f.description("q/a/d", "q/a", "About.", save.Active, 1)
	f.quest("q/b", "Beta", "Errand", save.Succeeded, 2)
	f.journal.Tracked = save.Hash("q/a/o")

	raw, err := json.Marshal(Build(f.journal, f.table, false))
	if err != nil {
		t.Fatal(err)
	}
	const want = `{"active":[{"title":"Alpha","kind":"main-job","path":"q/a","tracked":true,"description":"About.","objectives":[` +
		`{"text":"Go","tracked":true},{"text":"Collect","optional":true,"counter":3}]}],` +
		`"succeeded":[{"title":"Beta","path":"q/b"}],"failed":[]}`
	if string(raw) != want {
		t.Fatalf("got  %s\nwant %s", raw, want)
	}
}

func TestRealSaves(t *testing.T) {
	install, root := os.Getenv("GBSP_CYBERPUNK_DIR"), os.Getenv("GBSP_CYBERPUNK_SAVES")
	if install == "" || root == "" {
		t.Skip("set GBSP_CYBERPUNK_DIR to the Cyberpunk 2077 install and GBSP_CYBERPUNK_SAVES to its saves folder to run this test")
	}
	table, err := journal.Load(install, journal.DefaultLanguage)
	if err != nil {
		t.Fatal(err)
	}
	saves, _, err := save.List(root)
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range saves {
		j, err := s.Journal()
		if err != nil {
			t.Fatalf("%s: %v", s.Dir, err)
		}
		log := Build(j, table, true)

		seen := map[string]bool{}
		tracked := 0
		var trackedPath string
		for _, group := range [][]Quest{log.Active, log.Succeeded, log.Failed} {
			for _, q := range group {
				if seen[q.Path] {
					t.Errorf("%s: %s listed twice", s.Dir, q.Path)
				}
				seen[q.Path] = true
				if q.Title == "" {
					t.Errorf("%s: %s has no title", s.Dir, q.Path)
				}
			}
		}
		for _, q := range log.Active {
			if q.Tracked {
				tracked++
				trackedPath = q.Path
			}
		}
		if _, real := table[save.Hash(s.TrackedQuestEntry)]; real && s.TrackedQuestEntry != "" {
			if tracked != 1 || !strings.HasPrefix(s.TrackedQuestEntry, trackedPath) {
				t.Errorf("%s: sidecar tracks %q, log tracks %d quests (%q)", s.Dir, s.TrackedQuestEntry, tracked, trackedPath)
			}
		}
	}
}
