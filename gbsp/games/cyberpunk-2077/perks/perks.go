// Package perks reads V's perk trees and the current skills from the game's TweakDB, with their
// names and descriptions in the player's language.
package perks

import (
	"cmp"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"

	"gbsp/core"
	"gbsp/games/cyberpunk-2077/archive"
	"gbsp/games/cyberpunk-2077/journal"
	"gbsp/games/cyberpunk-2077/tweakdb"
)

// cacheVersion changes whenever what Read makes of the same files does.
const cacheVersion = "6"

// cacheShape makes the cache key follow the cached types, because gob would decode tables written
// for other fields without complaint and leave the differing ones zero.
var cacheShape = core.ShapeOf(reflect.TypeFor[Tables]())

// unnamed is the engine's name for an empty name, which the file's template records carry.
const unnamed = "None"

type Tables struct {
	// Trees are in the order of their names' text keys, then of their attributes. The game holds
	// no order of its attributes that its screens follow, but it numbered their names' texts in
	// the order it shows them.
	Trees []Tree
	// Skills are the current ones, in the order of their ids.
	Skills []Skill
	// FirstPerk and FirstSkill are what a save's empty id stands for: the save leaves out a
	// field holding its enum's first member, and the game's enums of perks and skills list the
	// records' names in byte order.
	FirstPerk, FirstSkill string
}

type Tree struct {
	// Attribute is the attribute's stat as the save names it.
	Attribute         string
	Name, Description journal.Text
	Max               int
	// Tiers are in the order of what they require.
	Tiers []Tier
}

type Tier struct {
	Requires int
	// Name is empty when the game's perk screen does not name the tier.
	Name journal.Text
	// Perks are in the order the tree lists them.
	Perks []Perk
}

type Perk struct {
	ID       string
	Name     journal.Text
	Large    bool
	Requires []string
	// Levels holds the description of each rank.
	Levels []journal.Text
}

type Skill struct {
	ID   string
	Name journal.Text
}

// Load reads the tables of the install at install in language lang. The result is cached under
// the user cache directory until the TweakDB file or an archive changes.
func Load(install, lang string, resolve func(install, lang string, keys []string) (map[string]journal.Text, error)) (Tables, error) {
	path := tablesPath(install)
	sources, err := journal.Sources(install)
	if err != nil {
		return Tables{}, err
	}
	files := map[string]string{path: path}
	for _, s := range sources {
		files[s] = s
	}
	key, err := core.Fingerprint(files, cacheVersion, cacheShape, install, lang)
	if err != nil {
		return Tables{}, err
	}
	file, err := journal.CacheFile("perks-" + lang + ".gob")
	if err != nil {
		return Tables{}, err
	}
	var t Tables
	if core.ReadCache(file, key, &t) {
		return t, nil
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return Tables{}, err
	}
	db, err := tweakdb.Parse(data)
	if err != nil {
		return Tables{}, err
	}
	t, err = Read(db, readScreen(install), func(keys []string) (map[string]journal.Text, error) { return resolve(install, lang, keys) })
	if err != nil {
		return Tables{}, err
	}
	// A failed write costs only a read of the tables on the next load.
	_ = core.WriteCache(file, key, t)
	return t, nil
}

// tablesPath is the expansion's TweakDB, the base game's records and the expansion's together,
// when the expansion is installed.
func tablesPath(install string) string {
	cache := filepath.Join(install, "r6", "cache")
	if _, err := os.Stat(filepath.Join(install, "archive", "pc", "ep1")); err == nil {
		ep1 := filepath.Join(cache, "tweakdb_ep1.bin")
		if _, err := os.Stat(ep1); !errors.Is(err, fs.ErrNotExist) {
			return ep1
		}
	}
	return filepath.Join(cache, "tweakdb.bin")
}

var errShape = errors.New("perks: the tables do not hold perk trees in the shape read here")

// readScreen returns the perk screen's widget library, or nil when it cannot be read: the screen
// only names the tiers.
func readScreen(install string) []byte {
	in, err := archive.OpenInstall(install)
	if err != nil {
		return nil
	}
	defer in.Close()
	data, _ := in.Read(perkScreen)
	return data
}

// Read builds the tables from db and the perk screen's widget library, resolving their texts with
// resolve. It fails rather than return a tree it cannot read whole; a screen it cannot read only
// leaves the tiers unnamed.
func Read(db *tweakdb.DB, screen []byte, resolve func(keys []string) (map[string]journal.Text, error)) (Tables, error) {
	r := reader{db: db, seen: map[string]bool{}}
	var trees, perks, skills []tweakdb.ID
	for _, id := range db.Records() {
		switch {
		case r.has(id, "attrIcon") && r.has(id, "perks") && r.has(id, "attribute"):
			trees = append(trees, id)
		case r.has(id, "levels") && r.has(id, "requiresPerks") && r.has(id, "tier") && r.has(id, "category"):
			perks = append(perks, id)
		case r.has(id, "curveSetName") && r.has(id, "passiveBonuses") && r.has(id, "perkAreas"):
			skills = append(skills, id)
		}
	}
	t := Tables{FirstPerk: r.first(perks), FirstSkill: r.first(skills)}
	var raw []rawTree
	for _, id := range trees {
		raw = append(raw, r.tree(id))
	}
	var skillKeys []string
	for _, s := range skills {
		bonuses, _ := db.Refs(s, "passiveBonuses")
		areas, _ := db.Refs(s, "perkAreas")
		// A skill from before the game's 2.0 rework has perk areas, the perks of its time; a
		// current one rewards its levels with bonuses instead.
		if len(bonuses) > 0 && len(areas) == 0 {
			t.Skills = append(t.Skills, Skill{ID: r.name(s)})
			skillKeys = append(skillKeys, r.text(s, "loc_name_key"))
		}
	}
	if r.err == nil && (len(raw) == 0 || t.FirstPerk == "" || t.FirstSkill == "") {
		r.err = errShape
	}
	if r.err != nil {
		return Tables{}, r.err
	}
	tierKeys := r.tierKeys(screen, raw)
	texts, err := resolve(r.keys)
	if err != nil {
		return Tables{}, err
	}
	for i := range t.Skills {
		t.Skills[i].Name = texts[skillKeys[i]]
	}
	slices.SortFunc(t.Skills, func(a, b Skill) int { return strings.Compare(a.ID, b.ID) })
	slices.SortFunc(raw, byNameKey)
	for _, rt := range raw {
		tree, err := rt.fill(texts, tierKeys)
		if err != nil {
			return Tables{}, err
		}
		t.Trees = append(t.Trees, tree)
	}
	return t, nil
}

// byNameKey puts a tree whose name is a text key before one whose name is not.
func byNameKey(a, b rawTree) int {
	ka, aIsKey := journal.LocKey(a.nameKey)
	kb, bIsKey := journal.LocKey(b.nameKey)
	if aIsKey != bIsKey {
		if aIsKey {
			return -1
		}
		return 1
	}
	return cmp.Or(cmp.Compare(ka, kb), strings.Compare(a.tree.Attribute, b.tree.Attribute))
}

// tierKeys returns the text key of each tier's name that the screen gives, remembering the keys
// for resolving.
func (r *reader) tierKeys(screen []byte, trees []rawTree) map[string]string {
	var tiers []string
	for _, t := range trees {
		for _, p := range t.perks {
			if p.tierName != "" && !slices.Contains(tiers, p.tierName) {
				tiers = append(tiers, p.tierName)
			}
		}
	}
	if screen == nil {
		return nil
	}
	keys, err := tierNameKeys(screen, tiers)
	if err != nil {
		log.Printf("cyberpunk-2077: the perk screen names no tier: %v", err)
		return nil
	}
	for _, k := range keys {
		if !r.seen[k] {
			r.seen[k] = true
			r.keys = append(r.keys, k)
		}
	}
	return keys
}

// reader reads records, remembering the first fault and every text key it meets.
type reader struct {
	db   *tweakdb.DB
	keys []string
	seen map[string]bool
	err  error
}

func (r *reader) fail(format string, args ...any) {
	if r.err == nil {
		r.err = fmt.Errorf("perks: "+format, args...)
	}
}

func (r *reader) has(id tweakdb.ID, field string) bool {
	_, isRef := r.db.Ref(id, field)
	_, isRefs := r.db.Refs(id, field)
	_, isText := r.db.Text(id, field)
	return isRef || isRefs || isText
}

func (r *reader) name(id tweakdb.ID) string {
	s, _ := r.db.Text(id, "enumName")
	if s == unnamed {
		return ""
	}
	return s
}

func (r *reader) first(ids []tweakdb.ID) string {
	var names []string
	for _, id := range ids {
		if n := r.name(id); n != "" {
			names = append(names, n)
		}
	}
	if len(names) == 0 {
		return ""
	}
	return slices.Min(names)
}

// text reads a field holding a text's key, which it remembers for resolving.
func (r *reader) text(id tweakdb.ID, field string) string {
	key, ok := r.db.Text(id, field)
	if !ok {
		r.fail("%x has no %s", id, field)
	}
	if key != "" && !r.seen[key] {
		r.seen[key] = true
		r.keys = append(r.keys, key)
	}
	return key
}

func (r *reader) ref(id tweakdb.ID, field string) tweakdb.ID {
	got, ok := r.db.Ref(id, field)
	if !ok {
		r.fail("%x has no %s", id, field)
	}
	return got
}

func (r *reader) refs(id tweakdb.ID, field string) []tweakdb.ID {
	got, ok := r.db.Refs(id, field)
	if !ok {
		r.fail("%x has no %s", id, field)
	}
	return got
}

type values struct {
	floats []float32
	ints   []int32
}

// values reads the numbers a description's placeholders take, from the record a uiData field
// names; ok is false when it names none.
func (r *reader) values(id tweakdb.ID) (v values, ok bool) {
	ui, _ := r.db.Ref(id, "uiData")
	if ui == 0 {
		return values{}, false
	}
	v.floats, _ = r.db.Floats(ui, "floatValues")
	v.ints, _ = r.db.Ints(ui, "intValues")
	return v, true
}

type rawTree struct {
	tree             Tree
	nameKey, descKey string
	perks            []rawPerk
}

type rawPerk struct {
	perk             Perk
	tier             int
	tierName         string
	nameKey, descKey string
	values           values
	levels           []rawLevel
}

type rawLevel struct {
	descKey   string
	values    values
	hasValues bool
}

func (r *reader) tree(id tweakdb.ID) rawTree {
	stat := r.ref(id, "attribute")
	t := rawTree{tree: Tree{Attribute: r.name(stat)}}
	t.nameKey = r.text(stat, "localizedName")
	t.descKey = r.text(stat, "localizedDescription")
	limit, ok := r.db.Float(stat, "max")
	if !ok || t.tree.Attribute == "" {
		r.fail("tree %x has no attribute", id)
	}
	t.tree.Max = int(limit)
	ids := r.refs(id, "perks")
	names := map[tweakdb.ID]string{}
	for _, p := range ids {
		names[p] = r.name(p)
	}
	if len(names) != len(ids) {
		r.fail("tree %x lists a perk twice", id)
	}
	tiers := map[string]int{}
	for _, p := range ids {
		perk := r.perk(p, names)
		tiers[perk.perk.ID] = perk.tier
		t.perks = append(t.perks, perk)
	}
	// The tables name no size, but their shape gives it: a small perk hangs off a perk of its own
	// tier, while a large one stands alone or follows a perk of the tier below.
	for i := range t.perks {
		p := &t.perks[i]
		p.perk.Large = !slices.ContainsFunc(p.perk.Requires, func(name string) bool { return tiers[name] == p.tier })
	}
	return t
}

func (r *reader) perk(id tweakdb.ID, inTree map[tweakdb.ID]string) rawPerk {
	p := rawPerk{perk: Perk{ID: inTree[id]}}
	tierID := r.ref(id, "tier")
	tier, ok := r.db.Int(tierID, "requiredAttributePoints")
	if !ok || p.perk.ID == "" {
		r.fail("perk %x has no tier or no name", id)
	}
	p.tier, p.tierName = tier, r.name(tierID)
	for _, q := range r.refs(id, "requiresPerks") {
		name, ok := inTree[q]
		if !ok {
			r.fail("perk %x requires one outside its tree", id)
		}
		p.perk.Requires = append(p.perk.Requires, name)
	}
	p.nameKey = r.text(id, "loc_name_key")
	p.descKey = r.text(id, "loc_desc_key")
	p.values, _ = r.values(id)
	levels := r.refs(id, "levels")
	if len(levels) == 0 {
		r.fail("perk %x has no levels", id)
	}
	for _, l := range levels {
		v, ok := r.values(l)
		p.levels = append(p.levels, rawLevel{descKey: r.text(l, "loc_desc_key"), values: v, hasValues: ok})
	}
	return p
}

func (t rawTree) fill(texts map[string]journal.Text, tierKeys map[string]string) (Tree, error) {
	tree := t.tree
	tree.Name = texts[t.nameKey]
	// A name that is no text key is the text itself, as the game reads it.
	if _, isKey := journal.LocKey(t.nameKey); !isKey {
		tree.Name = journal.Text{Female: t.nameKey}
	}
	var err error
	if tree.Description, err = describe(texts[t.descKey], values{}); err != nil {
		return Tree{}, err
	}
	for _, p := range t.perks {
		perk := p.perk
		perk.Name = texts[p.nameKey]
		for _, l := range p.levels {
			// A rank leaves out its description, its numbers or both when they are the perk's.
			text, v := texts[l.descKey], l.values
			if text.Female == "" {
				text = texts[p.descKey]
			}
			if !l.hasValues {
				v = p.values
			}
			d, err := describe(text, v)
			if err != nil {
				return Tree{}, fmt.Errorf("perk %s: %w", perk.ID, err)
			}
			perk.Levels = append(perk.Levels, d)
		}
		i := slices.IndexFunc(tree.Tiers, func(tier Tier) bool { return tier.Requires == p.tier })
		if i < 0 {
			tree.Tiers = append(tree.Tiers, Tier{Requires: p.tier, Name: texts[tierKeys[p.tierName]]})
			i = len(tree.Tiers) - 1
		}
		tree.Tiers[i].Perks = append(tree.Tiers[i].Perks, perk)
	}
	slices.SortStableFunc(tree.Tiers, func(a, b Tier) int { return a.Requires - b.Requires })
	return tree, nil
}
