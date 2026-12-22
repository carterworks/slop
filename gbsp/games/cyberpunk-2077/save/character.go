package save

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
)

// ErrNoBuild is a sav.dat that opens but holds no build in the layout read here, such as one from
// before the game's perks were remade around the attributes.
var ErrNoBuild = errors.New("save: V's build cannot be read")

// Character is V's development as the save holds it, under the game's own names. An ID is empty
// for its type's first member, which the save never names (see pkg.enum).
type Character struct {
	Level, StreetCred           int
	AttributePoints, PerkPoints int
	Attributes                  map[string]int
	Skills                      []Skill
	Perks                       []Perk
}

// Skill has ExperienceForNext only where the save holds it, which the game does not write.
type Skill struct {
	ID                                   string
	Level, Experience, ExperienceForNext int
}

// Perk is one V owns.
type Perk struct {
	ID   string
	Rank int
}

// ParseCharacter reads V's build out of the bytes of a sav.dat. It returns ErrNoBuild for a save
// that opens but whose build cannot be read, and another error for a save that does not open.
func ParseCharacter(data []byte) (Character, error) {
	a, err := openArchive(data)
	if err != nil {
		return Character{}, err
	}
	node, err := a.node("ScriptableSystemsContainer")
	if err != nil {
		return Character{}, fmt.Errorf("%w: %v", ErrNoBuild, err)
	}
	c, err := readCharacter(readPackage(node))
	if err != nil {
		return Character{}, fmt.Errorf("%w: %v", ErrNoBuild, err)
	}
	return c, nil
}

func (s Save) Character() (Character, error) {
	data, err := os.ReadFile(filepath.Join(s.Dir, "sav.dat"))
	if err != nil {
		return Character{}, err
	}
	return ParseCharacter(data)
}

var errNoPlayer = errors.New("no development data for the player")

// playerEntity is the entity id the game gives V; other entries are characters the player takes
// over for a while.
const playerEntity = 1

func readCharacter(p *pkg) (Character, error) {
	player, err := p.player()
	if err != nil {
		return Character{}, err
	}
	c := Character{Attributes: map[string]int{}}
	skills := p.array(player, "proficiencies", "SProficiency")
	attributes := p.array(player, "attributes", "SAttribute")
	points := p.array(player, "devPoints", "SDevelopmentPoints")
	trees := p.array(player, "attributesData", "SAttributeData")
	if len(skills) == 0 || len(attributes) == 0 || len(points) == 0 || len(trees) == 0 {
		p.fail()
	}
	for _, s := range skills {
		skill := Skill{
			ID:                p.enum(s, "type", "gamedataProficiencyType"),
			Level:             p.int32(s, "currentLevel"),
			Experience:        p.int32(s, "currentExp"),
			ExperienceForNext: p.int32(s, "expToLevel"),
		}
		switch skill.ID {
		case "Level":
			c.Level = skill.Level
		case "StreetCred":
			c.StreetCred = skill.Level
		default:
			c.Skills = append(c.Skills, skill)
		}
	}
	for _, a := range attributes {
		name := p.enum(a, "attributeName", "gamedataStatType")
		if name == "" {
			p.fail()
		}
		c.Attributes[name] = p.int32(a, "value")
	}
	for _, d := range points {
		switch p.enum(d, "type", "gamedataDevelopmentPointType") {
		// The first member, which the save leaves unnamed, is the attribute points.
		case "":
			c.AttributePoints = p.int32(d, "unspent")
		case "Primary":
			c.PerkPoints = p.int32(d, "unspent")
		}
	}
	for _, t := range trees {
		for _, k := range p.array(t, "unlockedPerks", "SNewPerk") {
			if rank := p.int32(k, "currLevel"); rank > 0 {
				c.Perks = append(c.Perks, Perk{p.enum(k, "type", "gamedataNewPerkType"), rank})
			}
		}
	}
	if p.err == nil && c.Level < 1 {
		p.fail()
	}
	if p.err != nil {
		return Character{}, p.err
	}
	return c, nil
}

func (p *pkg) player() (fields, error) {
	var player *fields
	// Opening an object costs its size, so one that handles repeat is refused: otherwise a small
	// file could ask for work without bound.
	opened := map[int]bool{}
	for _, o := range p.objects {
		if o.class != "PlayerDevelopmentSystem" {
			continue
		}
		for _, h := range p.handles(p.open(o.data), "playerData", "PlayerDevelopmentData") {
			if h >= len(p.objects) || p.objects[h].class != "PlayerDevelopmentData" || opened[h] {
				p.fail()
				break
			}
			opened[h] = true
			data := p.open(p.objects[h].data)
			owner := p.value(data, "ownerID", "entEntityID")
			if owner != nil && p.uint64(p.open(owner), "hash") == playerEntity {
				if player != nil {
					p.fail()
				}
				player = &data
			}
		}
	}
	if p.err != nil {
		return fields{}, p.err
	}
	if player == nil {
		return fields{}, errNoPlayer
	}
	return *player, nil
}
