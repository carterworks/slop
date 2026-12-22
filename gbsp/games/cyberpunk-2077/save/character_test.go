package save

import (
	"bytes"
	"encoding/binary"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"testing"

	"gbsp/games/cyberpunk-2077/save/savetest"
)

func madeUpBuild() savetest.Build {
	return savetest.Build{
		Skills: []savetest.Skill{
			{Level: 1},
			{Type: "Tumbling", Level: 7, Exp: 12},
			{Type: "Level", Level: 9, Exp: 300},
			{Type: "Whistling", Level: 3, Exp: 5, ExpToLevel: 400},
			{Type: "StreetCred", Level: 4, Exp: 20},
			{Type: "Knitting"},
		},
		Attributes: []savetest.Attribute{{Name: "Brawn", Value: 4}, {Name: "Daring"}, {Name: "Grit", Value: 11}, {Name: "Swiftness", Value: 14}},
		Points:     []savetest.Points{{Spent: 9, Unspent: 2}, {Type: "Spare"}, {Type: "Primary", Spent: 5, Unspent: 3}},
		Trees: []savetest.Tree{
			{Perks: []savetest.Perk{{Level: 1}, {Type: "Tree_A_Small"}}},
			{Type: "TreeB", Perks: []savetest.Perk{{Type: "Tree_B_Big", Level: 2}, {Type: "Tree_B_Small"}, {Type: "Tree_B_Other", Level: 1}}},
			{Type: "TreeC"},
		},
	}
}

func TestCharacterIsReadFromTheSystemsNode(t *testing.T) {
	sav := savetest.SavWith(nil, 0, madeUpBuild().Node())
	got, err := ParseCharacter(sav)
	if err != nil {
		t.Fatal(err)
	}
	want := Character{
		Level: 9, StreetCred: 4, AttributePoints: 2, PerkPoints: 3,
		Attributes: map[string]int{"Brawn": 4, "Daring": 0, "Grit": 11, "Swiftness": 14},
		Skills: []Skill{
			{Level: 1}, {ID: "Tumbling", Level: 7, Experience: 12},
			{ID: "Whistling", Level: 3, Experience: 5, ExperienceForNext: 400}, {ID: "Knitting"},
		},
		Perks: []Perk{{Rank: 1}, {ID: "Tree_B_Big", Rank: 2}, {ID: "Tree_B_Other", Rank: 1}},
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got  %+v\nwant %+v", got, want)
	}
}

func TestCharacterOfASaveWithoutABuildIsAnError(t *testing.T) {
	for name, sav := range map[string][]byte{
		"no systems node": savetest.Sav(nil, 0),
		"no build in it":  savetest.SavWith(nil, 0, savetest.Build{Skills: []savetest.Skill{{Type: "Level", Level: 2}}}.Node()[:20]),
		"old perks":       savetest.SavWith(nil, 0, savetest.Build{Skills: []savetest.Skill{{Type: "Level", Level: 2}}, Attributes: madeUpBuild().Attributes}.Node()),
	} {
		if _, err := ParseCharacter(sav); !errors.Is(err, ErrNoBuild) {
			t.Errorf("%s: err = %v, want ErrNoBuild", name, err)
		}
	}
	if _, err := ParseCharacter([]byte("garbage")); err == nil || errors.Is(err, ErrNoBuild) {
		t.Errorf("unreadable sav.dat: err = %v, want an error other than ErrNoBuild", err)
	}
}

func TestCharacterSurvivesDamage(t *testing.T) {
	node := madeUpBuild().Node()
	for n := 0; n < len(node); n++ {
		if _, err := ParseCharacter(savetest.SavWith(nil, 0, node[:n])); err == nil {
			t.Fatalf("node cut to %d bytes: no error", n)
		}
	}
	for i := range node {
		for _, flip := range []byte{0xff, 0x80, 0x01} {
			damaged := bytes.Clone(node)
			damaged[i] ^= flip
			ParseCharacter(savetest.SavWith(nil, 0, damaged))
		}
	}
}

// Each handle opens its object again, so handles that repeat would let a small file ask for
// work without bound.
func TestCharacterRejectsABuildListedTwice(t *testing.T) {
	build := madeUpBuild()
	build.Handles = []uint32{2, 2, 3}
	if _, err := ParseCharacter(savetest.SavWith(nil, 0, build.Node())); err == nil || errors.Is(err, errNoPlayer) {
		t.Fatalf("got %v, want the save refused as damaged", err)
	}
}

func TestCharacterRejectsHostileCounts(t *testing.T) {
	node := madeUpBuild().Node()
	// Every u32 in the node in turn becomes huge: counts, sizes and offsets alike.
	for i := 0; i+4 <= len(node); i++ {
		damaged := bytes.Clone(node)
		binary.LittleEndian.PutUint32(damaged[i:], 0xfffffff0)
		var err error
		if n := allocated(func() { _, err = ParseCharacter(savetest.SavWith(nil, 0, damaged)) }); n > 4<<20 {
			t.Fatalf("u32 at %d made huge: %d bytes allocated, err %v", i, n, err)
		}
	}
}

func TestRealCharacters(t *testing.T) {
	root := os.Getenv("GBSP_CYBERPUNK_SAVES")
	if root == "" {
		t.Skip("set GBSP_CYBERPUNK_SAVES to the Cyberpunk 2077 saves folder to run this test")
	}
	saves, _, err := List(root)
	if err != nil {
		t.Fatal(err)
	}
	for _, g := range Playthroughs(saves) {
		var later *Character
		for _, s := range g.Saves {
			c, err := s.Character()
			if errors.Is(err, ErrNoBuild) {
				t.Logf("%s (%s): %v", filepath.Base(s.Dir), s.BuildPatch, err)
				continue
			}
			if err != nil {
				t.Errorf("%s: %v", filepath.Base(s.Dir), err)
				continue
			}
			t.Logf("%s: level %d, street cred %d, %d skills, %d perks, points %d/%d",
				filepath.Base(s.Dir), c.Level, c.StreetCred, len(c.Skills), len(c.Perks), c.AttributePoints, c.PerkPoints)
			if c.Level != int(s.Level) || c.StreetCred != int(s.StreetCred) {
				t.Errorf("%s: level %d and street cred %d, the sidecar says %v and %v", s.Dir, c.Level, c.StreetCred, s.Level, s.StreetCred)
			}
			if later != nil && !grewInto(c, *later) {
				t.Errorf("%s: a later save of the playthrough has less", filepath.Base(s.Dir))
			}
			later = &c
		}
	}
}

// grewInto leaves perks out: the game lets V take them back.
func grewInto(before, after Character) bool {
	for _, s := range before.Skills {
		i := slices.IndexFunc(after.Skills, func(a Skill) bool { return a.ID == s.ID })
		if i < 0 || after.Skills[i].Level < s.Level {
			return false
		}
	}
	return before.Level <= after.Level
}
