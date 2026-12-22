package save

import (
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"gbsp/games/deep-rock-galactic/gvas"
	"gbsp/games/deep-rock-galactic/save/savetest"
)

var a, b, c = gvas.Guid{1}, gvas.Guid{2}, gvas.Guid{3}

func madeUp() savetest.Save {
	return savetest.Save{
		Classes:    []savetest.Class{{ID: a, XP: 1200, Promotions: 2}, {ID: b}},
		Credits:    350,
		PerkPoints: 4,
		Resources:  []savetest.Amount{{ID: c, Amount: 12.5}},
		Seasons: []savetest.Season{{ID: a, XP: 7000, Scrip: 3, Challenges: []savetest.Challenge{
			{ID: c, Stats: []int{1, 3}, Done: 2, Of: 5, XP: 900},
			{ID: b, Stats: []int{0}, Of: 1, Scrip: 2},
		}}},
		ActiveSeason: 4,
		LastPlayed:   "/Game/Made/ClassB.ClassB",
		PlayTime:     3600,
		Extra:        gvas.Properties{{Name: "SomethingNew", Value: gvas.Str("ignored")}},
	}
}

func TestProgressIsReadFromTheSave(t *testing.T) {
	got, err := Parse(madeUp().Bytes())
	if err != nil {
		t.Fatal(err)
	}
	want := Progress{
		Classes:    []Class{{ID: a, XP: 1200, Promotions: 2}, {ID: b}},
		Credits:    350,
		PerkPoints: 4,
		Resources:  []Resource{{ID: c, Amount: 12.5}},
		Seasons: []Season{{ID: a, XP: 7000, Scrip: 3, Challenges: []Challenge{
			{ID: c, Stats: []int{1, 3}, Done: 2, Of: 5, XP: 900},
			{ID: b, Stats: []int{0}, Of: 1, Scrip: 2},
		}}},
		ActiveSeason: 4,
		LastPlayed:   "/Game/Made/ClassB.ClassB",
		PlayTime:     3600,
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got  %+v\nwant %+v", got, want)
	}
}

func TestWhatASaveLeavesOutIsZero(t *testing.T) {
	got, err := Parse(savetest.Save{}.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got, Progress{}) {
		t.Fatalf("got %+v", got)
	}
}

func TestASaveLaidOutOtherwiseIsRefused(t *testing.T) {
	s := savetest.Save{Extra: gvas.Properties{{Name: "Credits", Value: gvas.Float(3)}}}
	if _, err := Parse(s.Bytes()); err == nil || !strings.Contains(err.Error(), "Credits") {
		t.Fatalf("credits as a float: got %v", err)
	}
	f := madeUp().File()
	f.Class = "/Script/Other.SaveGame"
	b, _ := gvas.Encode(f)
	if _, err := Parse(b); !errors.Is(err, ErrNotASave) {
		t.Fatalf("another class: got %v", err)
	}
	if _, err := Parse(madeUp().Bytes()[:200]); err == nil {
		t.Fatal("cut short: no error")
	}
}

func FuzzParse(f *testing.F) {
	f.Add(madeUp().Bytes())
	f.Fuzz(func(t *testing.T, b []byte) { Parse(b) })
}

// GBSP_DEEP_ROCK_GALACTIC_SAVES names the game's SaveGames folder. Every save there, backups
// included, must be read.
func TestRealSaves(t *testing.T) {
	dir := os.Getenv("GBSP_DEEP_ROCK_GALACTIC_SAVES")
	if dir == "" {
		t.Skip("set GBSP_DEEP_ROCK_GALACTIC_SAVES to the game's SaveGames folder")
	}
	paths, _ := filepath.Glob(filepath.Join(dir, "*.sav"))
	if len(paths) == 0 {
		t.Fatal("no saves there")
	}
	for i, path := range paths {
		b, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		// A save is named by its place in the list: the file names hold an account's id.
		p, err := Parse(b)
		if err != nil {
			t.Fatalf("save %d: %v", i, err)
		}
		if len(p.Classes) < 4 {
			t.Fatalf("save %d has %d classes", i, len(p.Classes))
		}
	}
}
