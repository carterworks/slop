package perks

import (
	"encoding/binary"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"sync/atomic"
	"testing"
	"time"

	"gbsp/games/cyberpunk-2077/archive/archivetest"
	"gbsp/games/cyberpunk-2077/cr2w/cr2wtest"
	"gbsp/games/cyberpunk-2077/journal"
	"gbsp/games/cyberpunk-2077/tweakdb"
	"gbsp/games/cyberpunk-2077/tweakdb/tweakdbtest"
)

type fields = map[string]tweakdbtest.Value

var (
	str    = tweakdbtest.String
	cname  = tweakdbtest.CName
	ref    = tweakdbtest.Ref
	refs   = tweakdbtest.Refs
	floats = tweakdbtest.Floats
	ints   = tweakdbtest.Ints
)

func perkRecord(name, enum, category, tier string, requires []string, levels []string, nameKey, descKey, ui string) tweakdbtest.Record {
	return tweakdbtest.Record{Name: name, Type: 1, Fields: fields{
		"enumName": cname(enum), "category": ref(category), "tier": ref(tier), "requiresPerks": refs(requires...),
		"levels": refs(levels...), "loc_name_key": str(nameKey), "loc_desc_key": str(descKey), "uiData": ref(ui),
		"attribute": ref("Made.Tree"),
	}}
}

func level(name, descKey, ui string) tweakdbtest.Record {
	return tweakdbtest.Record{Name: name, Type: 2, Fields: fields{"loc_name_key": str(""), "loc_desc_key": str(descKey), "uiData": ref(ui)}}
}

func uiValues(name string, f []float32, i []int32) tweakdbtest.Record {
	return tweakdbtest.Record{Name: name, Type: 3, Fields: fields{"floatValues": floats(f...), "intValues": ints(i...)}}
}

func skillRecord(name, enum, nameKey string, bonuses, areas []string) tweakdbtest.Record {
	return tweakdbtest.Record{Name: name, Type: 4, Fields: fields{
		"enumName": cname(enum), "loc_name_key": str(nameKey), "curveSetName": cname("Curves"),
		"passiveBonuses": refs(bonuses...), "perkAreas": refs(areas...),
	}}
}

// madeUpRecords is one tree of two tiers: a large perk with two ranks and a small one under it,
// with a bridge to a large perk of the tier above.
func madeUpRecords() []tweakdbtest.Record {
	return []tweakdbtest.Record{
		{Name: "Made.Stat", Type: 5, Fields: fields{
			"enumName": str("Swiftness"), "localizedName": str("LocKey#5"), "localizedDescription": str("LocKey#2"), "max": tweakdbtest.Float(20),
		}},
		{Name: "Made.Tree", Type: 6, Fields: fields{
			"attribute": ref("Made.Stat"), "attrIcon": ref(""), "perks": refs("Made.Big", "Made.Small", "Made.Upper", "Made.Bridge"),
		}},
		{Name: "Made.Low", Type: 7, Fields: fields{"enumName": cname("LowlyStep"), "requiredAttributePoints": tweakdbtest.Int32(4)}},
		{Name: "Made.High", Type: 7, Fields: fields{"enumName": cname("LoftyStep"), "requiredAttributePoints": tweakdbtest.Int32(9)}},
		{Name: "Made.Plain", Type: 8, Fields: fields{"enumName": cname("Plain")}},
		{Name: "Made.Grand", Type: 8, Fields: fields{"enumName": cname("Grand")}},
		perkRecord("Made.Big", "Pi_Big", "Made.Grand", "Made.Low", nil, []string{"Made.Big1", "Made.Big2"}, "LocKey#10", "", ""),
		level("Made.Big1", "LocKey#11", "Made.Big1UI"),
		uiValues("Made.Big1UI", []float32{20}, []int32{3}),
		level("Made.Big2", "LocKey#12", ""),
		perkRecord("Made.Small", "Pi_Small", "Made.Plain", "Made.Low", []string{"Made.Big"}, []string{"Made.Small1"}, "LocKey#13", "LocKey#14", "Made.SmallUI"),
		level("Made.Small1", "", ""),
		uiValues("Made.SmallUI", []float32{1, 2.5}, nil),
		perkRecord("Made.Upper", "Pi_Upper", "Made.Grand", "Made.High", []string{"Made.Big"}, []string{"Made.Upper1"}, "LocKey#15", "", ""),
		level("Made.Upper1", "LocKey#16", ""),
		perkRecord("Made.Bridge", "Pi_Bridge", "Made.Plain", "Made.High", []string{"Made.Small", "Made.Upper"}, []string{"Made.Bridge1"}, "LocKey#17", "LocKey#16", ""),
		level("Made.Bridge1", "", ""),
		// A perk in no tree still counts towards which perk comes first, as do skills of every kind;
		// a template named None does not.
		perkRecord("Made.Lost", "Omega_Lost", "Made.Plain", "Made.Low", nil, []string{"Made.Bridge1"}, "LocKey#17", "", ""),
		perkRecord("Made.Template", "None", "Made.Plain", "Made.Low", nil, nil, "", "", ""),
		skillRecord("Made.Tumbling", "Tumbling", "LocKey#20", []string{"", "Made.Bonus"}, nil),
		skillRecord("Made.Abacus", "Abacus", "LocKey#21", []string{"Made.Bonus"}, []string{"Made.Area"}),
		skillRecord("Made.Level", "Level", "LocKey#22", nil, nil),
	}
}

var madeUpTexts = map[string]journal.Text{
	"LocKey#5":  {Female: "Swiftness"},
	"LocKey#2":  {Female: "Quick.\\nVery quick."},
	"LocKey#10": {Female: "Big One"},
	"LocKey#11": {Female: `<Rich color="X" style="Bold">-{float_0}% cost</> for {int_0} things.\n\nPress <Input context="C" actionName="Jump" hold="Hide"></> now.`},
	"LocKey#12": {Female: "Unlocks <Rich>herself</>.", Male: "Unlocks <Rich>himself</>."},
	"LocKey#13": {Female: "Small One"},
	"LocKey#14": {Female: "+{float_1} reach, {float_0}x"},
	"LocKey#15": {Female: "Upper One"},
	"LocKey#16": {Female: "Higher."},
	"LocKey#17": {Female: "Bridge"},
	"LocKey#20": {Female: "Tumbler"},
	"LocKey#21": {Female: "Counter"},
	"LocKey#30": {Female: "Lowly"},
	"LocKey#31": {Female: "Lofty"},
}

func madeUpResolve(asked *[][]string) func(keys []string) (map[string]journal.Text, error) {
	return func(keys []string) (map[string]journal.Text, error) {
		if asked != nil {
			*asked = append(*asked, keys)
		}
		out := map[string]journal.Text{}
		for _, k := range keys {
			if tx, ok := madeUpTexts[k]; ok {
				out[k] = tx
			}
		}
		return out, nil
	}
}

func wantTables() Tables {
	return Tables{
		Trees: []Tree{{
			Attribute: "Swiftness", Name: journal.Text{Female: "Swiftness"}, Description: journal.Text{Female: "Quick.\nVery quick."}, Max: 20,
			Tiers: []Tier{
				{Requires: 4, Perks: []Perk{
					{ID: "Pi_Big", Name: journal.Text{Female: "Big One"}, Large: true, Levels: []journal.Text{
						{Female: "-20% cost for 3 things.\n\nPress [Jump] now."},
						{Female: "Unlocks herself.", Male: "Unlocks himself."},
					}},
					{ID: "Pi_Small", Name: journal.Text{Female: "Small One"}, Requires: []string{"Pi_Big"}, Levels: []journal.Text{{Female: "+2.5 reach, 1x"}}},
				}},
				{Requires: 9, Perks: []Perk{
					{ID: "Pi_Upper", Name: journal.Text{Female: "Upper One"}, Large: true, Requires: []string{"Pi_Big"}, Levels: []journal.Text{{Female: "Higher."}}},
					{ID: "Pi_Bridge", Name: journal.Text{Female: "Bridge"}, Requires: []string{"Pi_Small", "Pi_Upper"}, Levels: []journal.Text{{Female: "Higher."}}},
				}},
			},
		}},
		Skills:     []Skill{{ID: "Tumbling", Name: journal.Text{Female: "Tumbler"}}},
		FirstPerk:  "Omega_Lost",
		FirstSkill: "Abacus",
	}
}

func parse(t *testing.T, records ...tweakdbtest.Record) *tweakdb.DB {
	t.Helper()
	db, err := tweakdb.Parse(tweakdbtest.Build(records...))
	if err != nil {
		t.Fatal(err)
	}
	return db
}

func TestTreesAreReadWithTheirTiersPerksAndDescriptions(t *testing.T) {
	got, err := Read(parse(t, madeUpRecords()...), nil, madeUpResolve(nil))
	if err != nil {
		t.Fatal(err)
	}
	if want := wantTables(); !reflect.DeepEqual(got, want) {
		t.Fatalf("got  %+v\nwant %+v", got, want)
	}
}

func replaced(records []tweakdbtest.Record, name string, f func(*tweakdbtest.Record)) []tweakdbtest.Record {
	records = slices.Clone(records)
	for i := range records {
		if records[i].Name == name {
			r := records[i]
			r.Fields = map[string]tweakdbtest.Value{}
			for k, v := range records[i].Fields {
				r.Fields[k] = v
			}
			f(&r)
			records[i] = r
		}
	}
	return records
}

func TestTablesThatCannotBeTrustedAreAnError(t *testing.T) {
	for name, records := range map[string][]tweakdbtest.Record{
		"no tree": slices.DeleteFunc(madeUpRecords(), func(r tweakdbtest.Record) bool { return r.Name == "Made.Tree" }),
		"a placeholder without a value": replaced(madeUpRecords(), "Made.Big1UI", func(r *tweakdbtest.Record) {
			r.Fields["floatValues"] = floats()
		}),
		"a tier without its requirement": replaced(madeUpRecords(), "Made.High", func(r *tweakdbtest.Record) {
			delete(r.Fields, "requiredAttributePoints")
		}),
		"a perk without levels": replaced(madeUpRecords(), "Made.Upper", func(r *tweakdbtest.Record) {
			r.Fields["levels"] = refs()
		}),
		"a perk requiring one outside its tree": replaced(madeUpRecords(), "Made.Small", func(r *tweakdbtest.Record) {
			r.Fields["requiresPerks"] = refs("Made.Lost")
		}),
		"a tree listing a perk twice": replaced(madeUpRecords(), "Made.Tree", func(r *tweakdbtest.Record) {
			r.Fields["perks"] = refs("Made.Big", "Made.Small", "Made.Upper", "Made.Bridge", "Made.Small")
		}),
		"a stat without a maximum": replaced(madeUpRecords(), "Made.Stat", func(r *tweakdbtest.Record) {
			delete(r.Fields, "max")
		}),
	} {
		if _, err := Read(parse(t, records...), nil, madeUpResolve(nil)); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
	failing := func([]string) (map[string]journal.Text, error) { return nil, errors.New("archives unreadable") }
	if _, err := Read(parse(t, madeUpRecords()...), nil, failing); err == nil {
		t.Error("texts unreadable: no error")
	}
}

func writeTweakDB(t *testing.T, install, name string, records ...tweakdbtest.Record) string {
	t.Helper()
	path := filepath.Join(install, "r6", "cache", name)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, tweakdbtest.Build(records...), 0o644); err != nil {
		t.Fatal(err)
	}
	return path
}

func countingResolve(calls *atomic.Int32) func(install, lang string, keys []string) (map[string]journal.Text, error) {
	return func(install, lang string, keys []string) (map[string]journal.Text, error) {
		calls.Add(1)
		return madeUpResolve(nil)(keys)
	}
}

func TestLoadReadsTheTablesOnceForEachVersionOfTheFile(t *testing.T) {
	t.Setenv("XDG_CACHE_HOME", t.TempDir())
	install := t.TempDir()
	path := writeTweakDB(t, install, "tweakdb.bin", madeUpRecords()...)
	var calls atomic.Int32
	got, err := Load(install, "en-us", countingResolve(&calls))
	if err != nil || !reflect.DeepEqual(got, wantTables()) {
		t.Fatalf("got %+v, %v", got, err)
	}

	// Garbage of the same size and time is the same file to the cache key.
	info, _ := os.Stat(path)
	if err := os.WriteFile(path, make([]byte, info.Size()), 0o644); err != nil {
		t.Fatal(err)
	}
	os.Chtimes(path, info.ModTime(), info.ModTime())
	if again, err := Load(install, "en-us", countingResolve(&calls)); err != nil || !reflect.DeepEqual(again, got) || calls.Load() != 1 {
		t.Fatalf("second load: %v, %d reads of the texts: the tables were read again", err, calls.Load())
	}

	later := info.ModTime().Add(time.Hour)
	os.Chtimes(path, later, later)
	if _, err := Load(install, "en-us", countingResolve(&calls)); err == nil {
		t.Fatal("a changed file was not read again")
	}
}

func TestLoadPrefersTheExpansionsTablesWhenItIsInstalled(t *testing.T) {
	t.Setenv("XDG_CACHE_HOME", t.TempDir())
	install := t.TempDir()
	writeTweakDB(t, install, "tweakdb.bin", madeUpRecords()...)
	writeTweakDB(t, install, "tweakdb_ep1.bin", replaced(madeUpRecords(), "Made.Stat", func(r *tweakdbtest.Record) {
		r.Fields["max"] = tweakdbtest.Float(30)
	})...)
	var calls atomic.Int32
	maxOf := func() int {
		got, err := Load(install, "en-us", countingResolve(&calls))
		if err != nil {
			t.Fatal(err)
		}
		return got.Trees[0].Max
	}
	if m := maxOf(); m != 20 {
		t.Errorf("without the expansion: max %d, want the base game's", m)
	}
	if err := os.MkdirAll(filepath.Join(install, "archive", "pc", "ep1"), 0o755); err != nil {
		t.Fatal(err)
	}
	if m := maxOf(); m != 30 {
		t.Errorf("with the expansion: max %d, want the expansion's", m)
	}
}

func TestLoadOfMissingOrDamagedTablesIsAnError(t *testing.T) {
	t.Setenv("XDG_CACHE_HOME", t.TempDir())
	install := t.TempDir()
	var calls atomic.Int32
	if _, err := Load(install, "en-us", countingResolve(&calls)); err == nil {
		t.Error("no file: no error")
	}
	path := writeTweakDB(t, install, "tweakdb.bin", madeUpRecords()...)
	data, _ := os.ReadFile(path)
	os.WriteFile(path, data[:len(data)/2], 0o644)
	if _, err := Load(install, "en-us", countingResolve(&calls)); err == nil {
		t.Error("half a file: no error")
	}
}

// A tree whose name is no text key, which the game shows as written, comes after the rest.
func TestTreesAreInTheOrderOfTheirNamesKeys(t *testing.T) {
	records := append(madeUpRecords(),
		tweakdbtest.Record{Name: "Made.Earlier", Type: 5, Fields: fields{
			"enumName": str("Agility"), "localizedName": str("LocKey#3"), "localizedDescription": str(""), "max": tweakdbtest.Float(20),
		}},
		tweakdbtest.Record{Name: "Made.EarlierTree", Type: 6, Fields: fields{"attribute": ref("Made.Earlier"), "attrIcon": ref(""), "perks": refs()}},
		tweakdbtest.Record{Name: "Made.Later", Type: 5, Fields: fields{
			"enumName": str("Bravery"), "localizedName": str("Courage"), "localizedDescription": str(""), "max": tweakdbtest.Float(20),
		}},
		tweakdbtest.Record{Name: "Made.LaterTree", Type: 6, Fields: fields{"attribute": ref("Made.Later"), "attrIcon": ref(""), "perks": refs()}},
	)
	got, err := Read(parse(t, records...), nil, madeUpResolve(nil))
	if err != nil {
		t.Fatal(err)
	}
	var order []string
	for _, tree := range got.Trees {
		order = append(order, tree.Attribute)
	}
	if want := []string{"Agility", "Swiftness", "Bravery"}; !slices.Equal(order, want) {
		t.Errorf("trees %v, want %v", order, want)
	}
	if got := got.Trees[2].Name; got != (journal.Text{Female: "Courage"}) {
		t.Errorf("a name that is no key: %+v, want the text itself", got)
	}
}

type madeUpWidget struct {
	class, name, text string
	parent            int32
}

// widgetLibrary is a widget library with one item per list of widgets, each widget's parent a
// handle within its item.
func widgetLibrary(items ...[]madeUpWidget) []byte {
	b := cr2wtest.New()
	array := binary.LittleEndian.AppendUint32(nil, uint32(len(items)))
	for i, widgets := range items {
		item := cr2wtest.New()
		for _, w := range widgets {
			ps := []cr2wtest.Prop{cr2wtest.P("name", "CName", item.Enum(w.name))}
			if w.parent != 0 {
				ps = append(ps, cr2wtest.P("parentWidget", "whandle:inkWidget", cr2wtest.Handle(w.parent)))
			}
			if w.text != "" {
				ps = append(ps, cr2wtest.P("localizationString", "LocalizationString", cr2wtest.LocalizationString(w.text)))
			}
			item.Export(w.class, ps...)
		}
		data := item.Bytes()
		array = append(array, b.Props(
			cr2wtest.P("name", "CName", b.Enum(fmt.Sprint("Item", i))),
			cr2wtest.P("package", "SharedDataBuffer", append(binary.LittleEndian.AppendUint32(nil, uint32(len(data))), data...)),
		)...)
	}
	b.Export("inkWidgetLibraryResource", cr2wtest.P("libraryItems", "array:inkWidgetLibraryItem", array))
	return b.Bytes()
}

func panel(name string, parent int32) madeUpWidget {
	return madeUpWidget{class: "inkVerticalPanelWidget", name: name, parent: parent}
}

func tierName(key string, parent int32) madeUpWidget {
	return madeUpWidget{class: "inkTextWidget", name: "tier_name", text: key, parent: parent}
}

// madeUpScreen names each tier under a panel named after it, one through a panel between, and
// holds names that belong to no tier.
func madeUpScreen() []byte {
	return widgetLibrary(
		[]madeUpWidget{{class: "inkCanvasWidget", name: "Root"}},
		[]madeUpWidget{
			panel("screen", 0), panel("tier_lofty", 1), panel("inkVerticalPanelWidget3", 2), tierName("LocKey#31", 3),
			panel("tier_lowly", 1), tierName("LocKey#30", 5),
			panel("tier_other", 1), tierName("LocKey#21", 7),
			tierName("LocKey#20", 1),
			{class: "inkTextWidget", name: "tier_req", text: "LocKey#17", parent: 5},
		},
	)
}

func TestTiersAreNamedAsThePerkScreenNamesThem(t *testing.T) {
	got, err := Read(parse(t, madeUpRecords()...), madeUpScreen(), madeUpResolve(nil))
	if err != nil {
		t.Fatal(err)
	}
	want := wantTables()
	want.Trees[0].Tiers[0].Name = journal.Text{Female: "Lowly"}
	want.Trees[0].Tiers[1].Name = journal.Text{Female: "Lofty"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got  %+v\nwant %+v", got, want)
	}
}

func TestATierTheScreenNamesTwiceOrCannotGiveIsUnnamed(t *testing.T) {
	twice := widgetLibrary([]madeUpWidget{
		panel("tier_lowly", 0), tierName("LocKey#30", 1), tierName("LocKey#31", 1),
		panel("tier_lofty", 0), tierName("LocKey#31", 4),
	})
	outside := widgetLibrary([]madeUpWidget{tierName("LocKey#30", 3)}, []madeUpWidget{panel("tier_lofty", 0), panel("tier_lowly", 0)})
	for name, screen := range map[string][]byte{"twice": twice, "a parent outside its item": outside, "garbage": []byte("not a widget library"), "none": nil} {
		got, err := Read(parse(t, madeUpRecords()...), screen, madeUpResolve(nil))
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		lofty := journal.Text{}
		if name == "twice" {
			lofty = journal.Text{Female: "Lofty"}
		}
		if tiers := got.Trees[0].Tiers; tiers[0].Name != (journal.Text{}) || tiers[1].Name != lofty {
			t.Errorf("%s: tiers named %+v and %+v", name, tiers[0].Name, tiers[1].Name)
		}
	}
}

func TestLoadNamesTheTiersFromTheInstallsPerkScreen(t *testing.T) {
	t.Setenv("XDG_CACHE_HOME", t.TempDir())
	install := t.TempDir()
	writeTweakDB(t, install, "tweakdb.bin", madeUpRecords()...)
	content := filepath.Join(install, "archive", "pc", "content")
	if err := os.MkdirAll(content, 0o755); err != nil {
		t.Fatal(err)
	}
	archive := archivetest.Build(map[string][]byte{perkScreen: madeUpScreen()})
	if err := os.WriteFile(filepath.Join(content, "basegame_1_engine.archive"), archive, 0o644); err != nil {
		t.Fatal(err)
	}
	var calls atomic.Int32
	got, err := Load(install, "en-us", countingResolve(&calls))
	if err != nil {
		t.Fatal(err)
	}
	if name := got.Trees[0].Tiers[1].Name; name != (journal.Text{Female: "Lofty"}) {
		t.Errorf("tier named %+v", name)
	}
}
