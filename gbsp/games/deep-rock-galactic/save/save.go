// Package save reads a player's progression from Deep Rock Galactic's save, a GVAS file. Most of
// what it holds is keyed by the game's identifiers, which only the game's packages name.
//
// The game leaves out of the save every property still at its default, as Unreal does, so a
// property that is missing counts as zero or empty: saves from early in a player's progress hold
// fewer properties than later ones.
package save

import (
	"errors"
	"fmt"

	"gbsp/games/deep-rock-galactic/gvas"
)

const class = "/Script/FSD.FSDSaveGame"

type Progress struct {
	Classes    []Class
	Credits    int
	PerkPoints int
	Resources  []Resource
	Seasons    []Season
	// ActiveSeason is the number of the season the player takes part in.
	ActiveSeason int
	// LastPlayed is the object path of the class the player last played as.
	LastPlayed string
	// PlayTime is in seconds.
	PlayTime float64
}

type Class struct {
	ID gvas.Guid
	XP int
	// Promotions is how many times the class has been promoted: the save calls it retiring.
	Promotions int
}

type Resource struct {
	ID     gvas.Guid
	Amount float64
}

type Season struct {
	ID gvas.Guid
	XP int
	// Scrip is the season's currency, which the save calls tokens.
	Scrip      int
	Challenges []Challenge
}

// Challenge is one of a season's active challenges: the challenge's identifier and, by their place
// in its list, the stats it asks for, with the player's progress and its rewards.
type Challenge struct {
	ID        gvas.Guid
	Stats     []int
	Done, Of  int
	XP, Scrip int
}

var structs = gvas.Options{Structs: map[string]string{
	"Resources.OwnedResources.Key": "Guid",
	"SeasonSave.Seasons.Key":       "Guid",
}}

// ErrNotASave is a GVAS file of another class.
var ErrNotASave = errors.New("not a Deep Rock Galactic player save")

func Parse(b []byte) (Progress, error) {
	f, err := gvas.Decode(b, structs)
	if err != nil {
		return Progress{}, err
	}
	if f.Class != class {
		return Progress{}, ErrNotASave
	}
	r := &reader{}
	top := f.Properties
	p := Progress{
		Credits:      r.int(top, "Credits"),
		PerkPoints:   r.int(top, "PerkPoints"),
		PlayTime:     r.float(top, "TotalPlayTimeSeconds"),
		ActiveSeason: r.int(r.fields(top, "SeasonSave"), "ActiveSeason"),
		LastPlayed:   r.object(top, "LastPlayedCharacter"),
	}
	for _, c := range r.structs(top, "CharacterSaves") {
		p.Classes = append(p.Classes, Class{ID: r.guid(c, "SavegameID"), XP: r.int(c, "XP"), Promotions: r.int(c, "TimesRetired")})
	}
	for _, e := range r.entries(r.fields(top, "Resources"), "OwnedResources") {
		p.Resources = append(p.Resources, Resource{ID: r.guidOf(e.Key), Amount: r.floatOf(e.Value)})
	}
	for _, e := range r.entries(r.fields(top, "SeasonSave"), "Seasons") {
		s := r.fieldsOf(e.Value)
		season := Season{ID: r.guidOf(e.Key), XP: r.int(s, "XP"), Scrip: r.int(s, "Tokens")}
		for _, c := range r.structs(s, "ActiveChallenges") {
			season.Challenges = append(season.Challenges, Challenge{
				ID: r.guid(c, "ChallengeGuid"), Stats: r.ints(c, "StatIndices"),
				Done: r.int(c, "CurrentWins"), Of: r.int(c, "NumberOfWins"),
				XP: r.int(c, "XPCompleteGain"), Scrip: r.int(c, "TokenGain"),
			})
		}
		p.Seasons = append(p.Seasons, season)
	}
	if r.err != nil {
		return Progress{}, r.err
	}
	return p, nil
}

// reader keeps the first property it finds of a type it does not expect, so that a save laid out
// otherwise than this package knows is refused rather than half read.
type reader struct{ err error }

func (r *reader) wrong(name string, v gvas.Value) {
	if r.err == nil {
		r.err = fmt.Errorf("%s is a %s, not the type this reader knows", name, v.Type())
	}
}

func (r *reader) int(ps gvas.Properties, name string) int {
	v, ok := ps.Get(name)
	if !ok {
		return 0
	}
	n, ok := v.(gvas.Int)
	if !ok {
		r.wrong(name, v)
	}
	return int(n)
}

func (r *reader) float(ps gvas.Properties, name string) float64 {
	v, ok := ps.Get(name)
	if !ok {
		return 0
	}
	return r.floatOf(v)
}

func (r *reader) floatOf(v gvas.Value) float64 {
	f, ok := v.(gvas.Float)
	if !ok {
		r.wrong("an amount", v)
	}
	return float64(f)
}

func (r *reader) guid(ps gvas.Properties, name string) gvas.Guid {
	v, ok := ps.Get(name)
	if !ok {
		r.wrong(name, gvas.Raw{PropertyType: "missing value"})
		return gvas.Guid{}
	}
	return r.guidOf(v)
}

func (r *reader) guidOf(v gvas.Value) gvas.Guid {
	if s, ok := v.(gvas.Struct); ok {
		if g, ok := s.Value.(gvas.Guid); ok {
			return g
		}
	}
	r.wrong("an identifier", v)
	return gvas.Guid{}
}

func (r *reader) fieldsOf(v gvas.Value) gvas.Properties {
	if s, ok := v.(gvas.Struct); ok {
		if ps, ok := s.Value.(gvas.Properties); ok {
			return ps
		}
	}
	r.wrong("a struct", v)
	return nil
}

func (r *reader) fields(ps gvas.Properties, name string) gvas.Properties {
	v, ok := ps.Get(name)
	if !ok {
		return nil
	}
	return r.fieldsOf(v)
}

func (r *reader) structs(ps gvas.Properties, name string) []gvas.Properties {
	v, ok := ps.Get(name)
	if !ok {
		return nil
	}
	a, ok := v.(gvas.Array)
	if !ok || a.Inner != "StructProperty" {
		r.wrong(name, v)
		return nil
	}
	var out []gvas.Properties
	for _, it := range a.Items {
		out = append(out, r.fieldsOf(it))
	}
	return out
}

func (r *reader) entries(ps gvas.Properties, name string) []gvas.Entry {
	v, ok := ps.Get(name)
	if !ok {
		return nil
	}
	m, ok := v.(gvas.Map)
	if !ok {
		r.wrong(name, v)
		return nil
	}
	return m.Entries
}

func (r *reader) ints(ps gvas.Properties, name string) []int {
	v, ok := ps.Get(name)
	if !ok {
		return nil
	}
	a, ok := v.(gvas.Array)
	if !ok || a.Inner != "IntProperty" {
		r.wrong(name, v)
		return nil
	}
	out := make([]int, len(a.Items))
	for i, it := range a.Items {
		out[i] = int(it.(gvas.Int))
	}
	return out
}

func (r *reader) object(ps gvas.Properties, name string) string {
	v, ok := ps.Get(name)
	if !ok {
		return ""
	}
	o, ok := v.(gvas.Object)
	if !ok {
		r.wrong(name, v)
	}
	return string(o)
}
