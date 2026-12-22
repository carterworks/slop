// Package savetest makes up Deep Rock Galactic saves, laid out as the game writes them, with
// made-up identifiers and amounts.
package savetest

import "gbsp/games/deep-rock-galactic/gvas"

type Class struct {
	ID             gvas.Guid
	XP, Promotions int
}

type Amount struct {
	ID     gvas.Guid
	Amount float32
}

type Season struct {
	ID         gvas.Guid
	XP, Scrip  int
	Challenges []Challenge
}

type Challenge struct {
	ID        gvas.Guid
	Stats     []int
	Done, Of  int
	XP, Scrip int
}

// Save is what a made-up save holds. A zero field is left out, as the game leaves out what is at
// its default.
type Save struct {
	Classes             []Class
	Credits, PerkPoints int
	Resources           []Amount
	Seasons             []Season
	ActiveSeason        int
	// LastPlayed is the object path of the class last played.
	LastPlayed string
	PlayTime   float32
	// Extra are more properties at the top, such as ones this reader does not know.
	Extra gvas.Properties
}

func guid(g gvas.Guid) gvas.Struct { return gvas.Struct{Struct: "Guid", Value: g} }

func record(name string, ps gvas.Properties) gvas.Struct { return gvas.Struct{Struct: name, Value: ps} }

func structs(name, structName string, items []gvas.Value) gvas.Array {
	return gvas.Array{Inner: "StructProperty", ElementTag: &gvas.ElementTag{Name: name, Struct: structName}, Items: items}
}

func (s Save) File() gvas.File {
	ps := gvas.Properties{{Name: "VersionNumber", Value: gvas.Int(2)}}
	add := func(name string, v gvas.Value) { ps = append(ps, gvas.Property{Name: name, Value: v}) }
	if s.PerkPoints != 0 {
		add("PerkPoints", gvas.Int(s.PerkPoints))
	}
	if s.Seasons != nil {
		m := gvas.Map{Key: "StructProperty", Value: "StructProperty", Removed: []gvas.Value{}}
		for _, x := range s.Seasons {
			var challenges []gvas.Value
			for _, c := range x.Challenges {
				stats := gvas.Array{Inner: "IntProperty"}
				for _, i := range c.Stats {
					stats.Items = append(stats.Items, gvas.Int(i))
				}
				challenges = append(challenges, record("ChallengeSaveInfo", gvas.Properties{
					{Name: "StatIndices", Value: stats}, {Name: "ChallengeGuid", Value: guid(c.ID)},
					{Name: "CurrentWins", Value: gvas.Int(c.Done)}, {Name: "NumberOfWins", Value: gvas.Int(c.Of)},
					{Name: "XPCompleteGain", Value: gvas.Int(c.XP)}, {Name: "TokenGain", Value: gvas.Int(c.Scrip)},
				}))
			}
			m.Entries = append(m.Entries, gvas.Entry{Key: guid(x.ID), Value: gvas.Struct{Value: gvas.Properties{
				{Name: "XP", Value: gvas.Int(x.XP)}, {Name: "Tokens", Value: gvas.Int(x.Scrip)},
				{Name: "ActiveChallenges", Value: structs("ActiveChallenges", "ChallengeSaveInfo", challenges)},
			}}})
		}
		add("SeasonSave", record("SeasonSave", gvas.Properties{{Name: "Seasons", Value: m}, {Name: "ActiveSeason", Value: gvas.Int(s.ActiveSeason)}}))
	}
	if s.Classes != nil {
		var items []gvas.Value
		for _, c := range s.Classes {
			fields := gvas.Properties{{Name: "SavegameID", Value: guid(c.ID)}}
			if c.XP != 0 {
				fields = append(fields, gvas.Property{Name: "XP", Value: gvas.Int(c.XP)})
			}
			if c.Promotions != 0 {
				fields = append(fields, gvas.Property{Name: "TimesRetired", Value: gvas.Int(c.Promotions)})
			}
			fields = append(fields, gvas.Property{Name: "CharacterClass", Value: gvas.Object("")})
			items = append(items, record("CharacterSave", fields))
		}
		add("CharacterSaves", structs("CharacterSaves", "CharacterSave", items))
	}
	if s.Credits != 0 {
		add("Credits", gvas.Int(s.Credits))
	}
	if s.Resources != nil {
		m := gvas.Map{Key: "StructProperty", Value: "FloatProperty", Removed: []gvas.Value{}}
		for _, r := range s.Resources {
			m.Entries = append(m.Entries, gvas.Entry{Key: guid(r.ID), Value: gvas.Float(r.Amount)})
		}
		add("Resources", record("ResourcesSave", gvas.Properties{{Name: "OwnedResources", Value: m}}))
	}
	if s.LastPlayed != "" {
		add("LastPlayedCharacter", gvas.Object(s.LastPlayed))
	}
	if s.PlayTime != 0 {
		add("TotalPlayTimeSeconds", gvas.Float(s.PlayTime))
	}
	ps = append(ps, s.Extra...)
	return gvas.File{
		SaveGameVersion: 2, PackageVersion: 522, Engine: gvas.EngineVersion{Major: 4, Minor: 27, Patch: 2, Branch: "made-up"},
		CustomVersionFormat: 3, Class: "/Script/FSD.FSDSaveGame", Properties: ps, Trailer: []byte{0, 0, 0, 0},
	}
}

// Bytes is the save as the game writes it to disk.
func (s Save) Bytes() []byte {
	b, err := gvas.Encode(s.File())
	if err != nil {
		panic(err)
	}
	return b
}
