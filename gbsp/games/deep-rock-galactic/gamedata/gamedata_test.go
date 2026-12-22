package gamedata_test

import (
	"bytes"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"strings"
	"testing"

	"gbsp/games/deep-rock-galactic/gamedata"
	"gbsp/games/deep-rock-galactic/gamedata/gamedatatest"
	"gbsp/games/deep-rock-galactic/gvas"
	"gbsp/games/deep-rock-galactic/pak/paktest"
	"gbsp/games/deep-rock-galactic/uasset/uassettest"
)

func madeUp() gamedata.Data {
	return gamedata.Data{
		Classes: []gamedata.Class{
			{ID: gvas.Guid{1}, Name: "Digger", Object: "DiggerID"},
			{ID: gvas.Guid{2}, Name: "Builder", Object: "BuilderID"},
		},
		Unplayable: map[gvas.Guid]bool{{3}: true},
		LevelXP:    []int{100, 200, 0},
		Resources: map[gvas.Guid]gamedata.Resource{
			{4}: {Name: "Blue Rock", Crafting: true, Color: "#1020F0"},
			{5}: {Name: "Plain Rock"},
		},
		Seasons:  map[gvas.Guid]gamedata.Season{{6}: {Name: "Season of Rocks", Number: 2, Levels: 3}},
		SeasonXP: 1000,
		Challenges: map[gvas.Guid]gamedata.Challenge{
			{7}: {Text: "Finish {wins} tasks as {stat1name} or {stat2name}", Stats: []string{"Digger", "Builder"}},
		},
	}
}

func load(t *testing.T, d gamedata.Data) (gamedata.Data, error) {
	t.Helper()
	dir := t.TempDir()
	if err := gamedatatest.Install(dir, d); err != nil {
		t.Fatal(err)
	}
	paks, err := gamedata.Paks(dir)
	if err != nil {
		t.Fatal(err)
	}
	return gamedata.Load(paks, nil)
}

func TestTheGamesDataIsReadFromItsPackages(t *testing.T) {
	want := madeUp()
	got, err := load(t, want)
	if err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got  %+v\nwant %+v", got, want)
	}
}

func TestDataThatDoesNotHoldTogetherIsRefused(t *testing.T) {
	noLevels := madeUp()
	noLevels.LevelXP = nil
	if _, err := load(t, noLevels); err == nil {
		t.Error("no class levels: no error")
	}
	if _, err := gamedata.Paks(t.TempDir()); err == nil {
		t.Error("no packages: no error")
	}
}

// A class the settings list without its asset, or two class assets of one name, would leave the
// classes unnamed or out of order.
func TestClassesThatDoNotMatchTheirAssetsAreRefused(t *testing.T) {
	missing := madeUp()
	missing.Classes[1] = gamedata.Class{ID: gvas.Guid{2}, Object: "MissingID"}
	if _, err := load(t, missing); err == nil || !strings.Contains(err.Error(), "MissingID") {
		t.Errorf("a class without its asset: got %v", err)
	}
	twice := madeUp()
	twice.Unplayable = nil
	twice.Classes = append(twice.Classes, gamedata.Class{ID: gvas.Guid{9}, Name: "Ghost", Object: "BuilderID"})
	if _, err := load(t, twice); err == nil || !strings.Contains(err.Error(), "two classes") {
		t.Errorf("two class assets of one name: got %v", err)
	}
}

// GBSP_DEEP_ROCK_GALACTIC_INSTALL names the game's install folder. Every challenge text must ask
// only for what the reader can fill, a rule worked out from these texts.
func TestRealGameData(t *testing.T) {
	install := os.Getenv("GBSP_DEEP_ROCK_GALACTIC_INSTALL")
	if install == "" {
		t.Skip("set GBSP_DEEP_ROCK_GALACTIC_INSTALL to the game's install folder")
	}
	paks, err := gamedata.Paks(install)
	if err != nil {
		t.Fatal(err)
	}
	d, err := gamedata.Load(paks, nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(d.Classes) < 4 || len(d.LevelXP) < 10 || d.SeasonXP <= 0 || len(d.Seasons) == 0 || len(d.Challenges) == 0 || len(d.Resources) < 10 {
		t.Fatalf("%d classes, %d levels, season XP %d, %d seasons, %d challenges, %d resources",
			len(d.Classes), len(d.LevelXP), d.SeasonXP, len(d.Seasons), len(d.Challenges), len(d.Resources))
	}
	for _, c := range d.Classes {
		if c.Name == "" {
			t.Errorf("class %s has no name", c.Object)
		}
	}
	if d.LevelXP[len(d.LevelXP)-1] != 0 {
		t.Error("the last class level takes XP: the top level is not marked")
	}
	known := regexp.MustCompile(`^\{(wins|stat[1-9]name)\}$`)
	for _, c := range d.Challenges {
		for _, m := range regexp.MustCompile(`\{[^{}]*\}`).FindAllString(c.Text, -1) {
			if !known.MatchString(m) {
				t.Errorf("a challenge text asks for %s", m)
			}
		}
	}
	t.Logf("%d classes, %d resources, %d seasons, %d challenges", len(d.Classes), len(d.Resources), len(d.Seasons), len(d.Challenges))
}

func TestDamagedPackagesNeverPanic(t *testing.T) {
	dir := t.TempDir()
	if err := gamedatatest.Install(dir, madeUp()); err != nil {
		t.Fatal(err)
	}
	paks, _ := gamedata.Paks(dir)
	good, err := os.ReadFile(paks[0])
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < len(good); i += 7 {
		damaged := bytes.Clone(good)
		damaged[i] ^= 0xff
		paktest.Rehash(damaged)
		if err := os.WriteFile(paks[0], damaged, 0o644); err != nil {
			t.Fatal(err)
		}
		gamedata.Load(paks, nil)
	}
}

// installWith writes an install whose one package holds export, importing objects.
func installWith(t *testing.T, objects []string, export uassettest.Export) []string {
	t.Helper()
	dir := t.TempDir()
	a, e := uassettest.WithImports(objects, export)
	pak := paktest.Build("../../../", paktest.File{Name: "Made/Content/A.uasset", Data: a}, paktest.File{Name: "Made/Content/A.uexp", Data: e})
	paks := filepath.Join(dir, "Made", "Content", "Paks")
	if err := os.MkdirAll(paks, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(paks, "Made.pak"), pak, 0o644); err != nil {
		t.Fatal(err)
	}
	found, err := gamedata.Paks(dir)
	if err != nil {
		t.Fatal(err)
	}
	return found
}

func TestAClassThatIsNoImportIsRefused(t *testing.T) {
	for _, i := range []int32{math.MinInt32, -2, 0, 1} {
		paks := installWith(t, []string{"OneID"}, uassettest.Export{Class: "ClassSettings", Name: "ClassSettings", Properties: gvas.Properties{
			{Name: "CharacterXPLevels", Value: gvas.Array{Inner: "IntProperty", Items: []gvas.Value{gvas.Int(1), gvas.Int(0)}}},
			{Name: "PlayerCharacterIDs", Value: gvas.Array{Inner: "ObjectProperty", Items: []gvas.Value{gvas.PackageIndex(i)}}},
		}})
		if _, err := gamedata.Load(paks, nil); err == nil {
			t.Errorf("class %d: no error", i)
		}
	}
}
