// Package gamedatatest makes up a Deep Rock Galactic install's packages, laid out as the game's
// are, holding made-up classes, resources, seasons and challenges.
package gamedatatest

import (
	"fmt"
	"os"
	"path/filepath"

	"gbsp/games/deep-rock-galactic/gamedata"
	"gbsp/games/deep-rock-galactic/gvas"
	"gbsp/games/deep-rock-galactic/pak/paktest"
	"gbsp/games/deep-rock-galactic/uasset/uassettest"
)

// Project is the made-up project folder under the install folder.
const Project = "Made"

func guid(g gvas.Guid) gvas.Struct { return gvas.Struct{Struct: "Guid", Value: g} }

func source(s string) gvas.Text { return gvas.Text{History: 0, Key: "k", Source: s} }

const table = "/Game/Text/Words.Words"

func entry(key string) gvas.Text { return gvas.Text{History: 11, Table: table, Key: key} }

// Install writes d as the packages of an install at dir. Resource names go into a string table, as
// the game's do; the rest are source texts. Unplayable characters become class assets that the
// class settings do not list, and a class with no name gets no asset, as for a class the packages
// lack.
func Install(dir string, d gamedata.Data) error {
	var files []paktest.File
	add := func(name string, exports ...uassettest.Export) {
		a, e := uassettest.Unversioned(exports...)
		files = append(files, paktest.File{Name: Project + "/Content/" + name + ".uasset", Data: a}, paktest.File{Name: Project + "/Content/" + name + ".uexp", Data: e})
	}
	addWith := func(name string, imports []string, exports ...uassettest.Export) {
		a, e := uassettest.WithImports(imports, exports...)
		files = append(files, paktest.File{Name: Project + "/Content/" + name + ".uasset", Data: a}, paktest.File{Name: Project + "/Content/" + name + ".uexp", Data: e})
	}

	var objects []string
	var ids []gvas.Value
	for i, c := range d.Classes {
		objects = append(objects, c.Object)
		ids = append(ids, gvas.PackageIndex(-(i + 1)))
		if c.Name != "" {
			add(fmt.Sprintf("Characters/%d/%s", i, c.Object), character(c))
		}
	}
	n := 0
	for id := range d.Unplayable {
		n++
		add(fmt.Sprintf("Characters/Other%d", n), character(gamedata.Class{ID: id, Name: fmt.Sprintf("Other%d", n), Object: fmt.Sprintf("Other%d", n)}))
	}
	levels := gvas.Array{Inner: "IntProperty"}
	for _, xp := range d.LevelXP {
		levels.Items = append(levels.Items, gvas.Int(xp))
	}
	addWith("Data/ClassSettings", objects, uassettest.Export{Class: "ClassSettings", Name: "ClassSettings", Properties: gvas.Properties{
		{Name: "CharacterXPLevels", Value: levels},
		{Name: "PlayerCharacterIDs", Value: gvas.Array{Inner: "ObjectProperty", Items: ids}},
	}})
	add("Data/SeasonSettings", uassettest.Export{Class: "SeasonSettings", Name: "SeasonSettings", Properties: gvas.Properties{
		{Name: "CurrentSeasonIndex", Value: gvas.Int(1)}, {Name: "XPPerLevel", Value: gvas.Int(d.SeasonXP)},
	}})

	var keys, values []string
	n = 0
	for id, r := range d.Resources {
		n++
		key := fmt.Sprintf("Resource%d", n)
		keys, values = append(keys, key), append(values, r.Name)
		ps := gvas.Properties{{Name: "Title", Value: entry(key)}}
		if r.Crafting {
			ps = append(ps, gvas.Property{Name: "IsCraftingMaterial", Value: gvas.Bool(true)})
		}
		if r.Color != "" {
			var c gvas.Color
			fmt.Sscanf(r.Color, "#%02X%02X%02X", &c.R, &c.G, &c.B)
			c.A = 255
			ps = append(ps, gvas.Property{Name: "Color", Value: gvas.Struct{Struct: "Color", Value: c}})
		}
		ps = append(ps, gvas.Property{Name: "SavegameID", Value: guid(id)})
		add(fmt.Sprintf("Resources/%s", key), uassettest.Export{Class: "ResourceData", Name: key, Properties: ps})
	}
	add("Text/Words", uassettest.Export{Class: "StringTable", Name: "Words", Extra: uassettest.StringTable("Words", keys, values)})

	n = 0
	for id, s := range d.Seasons {
		n++
		var levels []gvas.Value
		for range s.Levels {
			levels = append(levels, gvas.Struct{Struct: "SeasonLevel", Value: gvas.Properties{{Name: "Reward", Value: gvas.Int(0)}}})
		}
		add(fmt.Sprintf("Seasons/Season%d", n), uassettest.Export{Class: "Season", Name: fmt.Sprintf("Season%d", n), Properties: gvas.Properties{
			{Name: "SeasonName", Value: source(s.Name)},
			{Name: "SeasonNumber", Value: gvas.Int(s.Number)},
			{Name: "Levels", Value: gvas.Array{Inner: "StructProperty", ElementTag: &gvas.ElementTag{Name: "Levels", Struct: "SeasonLevel"}, Items: levels}},
			{Name: "SaveGameID", Value: guid(id)},
		}})
	}
	n = 0
	for id, c := range d.Challenges {
		n++
		stats := gvas.Array{Inner: "StructProperty", ElementTag: &gvas.ElementTag{Name: "TrackedStats", Struct: "TrackedStatInfo"}}
		for _, s := range c.Stats {
			stats.Items = append(stats.Items, gvas.Struct{Struct: "TrackedStatInfo", Value: gvas.Properties{{Name: "Name", Value: source(s)}}})
		}
		add(fmt.Sprintf("Seasons/Challenge%d", n), uassettest.Export{Class: "SeasonChallenge", Name: fmt.Sprintf("Challenge%d", n), Properties: gvas.Properties{
			{Name: "ChallengeText", Value: source(c.Text)},
			{Name: "TrackedStats", Value: stats},
			{Name: "SaveGameID", Value: guid(id)},
		}})
	}

	paks := filepath.Join(dir, Project, "Content", "Paks")
	if err := os.MkdirAll(paks, 0o755); err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(paks, Project+"-Windows.pak"), paktest.Build("../../../", files...), 0o644)
}

func character(c gamedata.Class) uassettest.Export {
	return uassettest.Export{Class: "PlayerCharacterID", Name: c.Object, Properties: gvas.Properties{
		{Name: "AssetName", Value: gvas.Name(c.Name)},
		{Name: "SaveGameID", Value: guid(c.ID)},
	}}
}
