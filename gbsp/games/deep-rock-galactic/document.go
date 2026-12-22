package deeprockgalactic

import (
	"cmp"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"gbsp/games/deep-rock-galactic/gamedata"
	"gbsp/games/deep-rock-galactic/save"
)

type progress struct {
	Saved      time.Time `json:"saved"`
	PlayTime   int       `json:"playTime"`
	Credits    int       `json:"credits"`
	PerkPoints int       `json:"perkPoints"`
	Classes    []class   `json:"classes"`
	Season     *season   `json:"season"`
	// SeasonUnavailable says why Season is null while the save takes part in a season.
	SeasonUnavailable string     `json:"seasonUnavailable,omitempty"`
	Resources         []resource `json:"resources"`
	// Unnamed counts what the save holds that the game's data does not name, and is left out.
	Unnamed int `json:"unnamed"`
}

type class struct {
	Name       string `json:"name"`
	Level      int    `json:"level"`
	Promotions int    `json:"promotions"`
	XP         int    `json:"xp"`
	// XPForNext is what the level takes to finish; 0 at the top level.
	XPForNext  int  `json:"xpForNext"`
	LastPlayed bool `json:"lastPlayed"`
}

type season struct {
	Name       string      `json:"name"`
	Number     int         `json:"number"`
	Level      int         `json:"level"`
	Levels     int         `json:"levels"`
	XP         int         `json:"xp"`
	XPForNext  int         `json:"xpForNext"`
	Scrip      int         `json:"scrip"`
	Challenges []challenge `json:"challenges"`
}

type challenge struct {
	Text  string `json:"text"`
	Done  int    `json:"done"`
	Of    int    `json:"of"`
	XP    int    `json:"xp"`
	Scrip int    `json:"scrip"`
}

type resource struct {
	Name     string `json:"name"`
	Amount   int    `json:"amount"`
	Crafting bool   `json:"crafting"`
	Color    string `json:"color,omitempty"`
}

func document(p save.Progress, d gamedata.Data, saved time.Time) progress {
	doc := progress{
		Saved: saved.UTC(), PlayTime: int(p.PlayTime), Credits: p.Credits, PerkPoints: p.PerkPoints,
		Classes: []class{}, Resources: []resource{},
	}
	lastPlayed := p.LastPlayed[strings.LastIndex(p.LastPlayed, ".")+1:]
	for _, c := range d.Classes {
		var xp, promotions int
		for _, s := range p.Classes {
			if s.ID == c.ID {
				xp, promotions = s.XP, s.Promotions
			}
		}
		level, into, next := levelOf(xp, d.LevelXP)
		doc.Classes = append(doc.Classes, class{
			Name: c.Name, Level: level, Promotions: promotions, XP: into, XPForNext: next,
			LastPlayed: lastPlayed != "" && lastPlayed == c.Object,
		})
	}
	for _, s := range p.Classes {
		if !d.Unplayable[s.ID] && !slices.ContainsFunc(d.Classes, func(c gamedata.Class) bool { return c.ID == s.ID }) {
			doc.Unnamed++
		}
	}
	for _, r := range p.Resources {
		named, ok := d.Resources[r.ID]
		if !ok {
			doc.Unnamed++
			continue
		}
		doc.Resources = append(doc.Resources, resource{Name: named.Name, Amount: int(math.Round(r.Amount)), Crafting: named.Crafting, Color: named.Color})
	}
	slices.SortStableFunc(doc.Resources, func(a, b resource) int {
		if a.Crafting != b.Crafting {
			if a.Crafting {
				return -1
			}
			return 1
		}
		return cmp.Compare(a.Name, b.Name)
	})
	doc.Season = seasonOf(p, d, &doc.Unnamed)
	if doc.Season == nil && p.ActiveSeason != 0 {
		doc.SeasonUnavailable = "the season this save takes part in is not in the game's data"
	}
	return doc
}

// levelOf turns a class's XP into its level, the XP into that level and what the level takes.
// Each entry of levelXP is what a level takes to finish; a 0 marks the top level.
func levelOf(xp int, levelXP []int) (level, into, next int) {
	level = 1
	for _, need := range levelXP {
		if need <= 0 || xp < need {
			return level, xp, max(need, 0)
		}
		xp -= need
		level++
	}
	return level, xp, 0
}

// seasonOf is the season the player takes part in, which the save and the game's data name by
// its number.
func seasonOf(p save.Progress, d gamedata.Data, unnamed *int) *season {
	for _, s := range p.Seasons {
		named, ok := d.Seasons[s.ID]
		if !ok || named.Number != p.ActiveSeason || d.SeasonXP <= 0 {
			continue
		}
		out := &season{Name: named.Name, Number: named.Number, Levels: named.Levels, Scrip: s.Scrip, Challenges: []challenge{}}
		out.Level = s.XP/d.SeasonXP + 1
		out.XP, out.XPForNext = s.XP%d.SeasonXP, d.SeasonXP
		if out.Level >= named.Levels {
			out.Level, out.XP, out.XPForNext = named.Levels, 0, 0
		}
		for _, c := range s.Challenges {
			text, ok := challengeText(d.Challenges[c.ID], c)
			if !ok {
				*unnamed++
				continue
			}
			out.Challenges = append(out.Challenges, challenge{Text: text, Done: c.Done, Of: c.Of, XP: c.XP, Scrip: c.Scrip})
		}
		return out
	}
	return nil
}

var placeholder = regexp.MustCompile(`\{[^{}]*\}`)

// challengeText fills a challenge's text: {wins} with the wins it asks for, and {statNname} with
// the name of the N-th stat the save picked. A text with anything else to fill is not served.
func challengeText(c gamedata.Challenge, s save.Challenge) (string, bool) {
	if c.Text == "" {
		return "", false
	}
	ok := true
	text := placeholder.ReplaceAllStringFunc(c.Text, func(m string) string {
		if m == "{wins}" {
			return strconv.Itoa(s.Of)
		}
		n, err := strconv.Atoi(strings.TrimSuffix(strings.TrimPrefix(m, "{stat"), "name}"))
		if err != nil || !strings.HasPrefix(m, "{stat") || !strings.HasSuffix(m, "name}") || n < 1 || n > len(s.Stats) {
			ok = false
			return m
		}
		i := s.Stats[n-1]
		if i < 0 || i >= len(c.Stats) || c.Stats[i] == "" {
			ok = false
			return m
		}
		return c.Stats[i]
	})
	return text, ok
}
