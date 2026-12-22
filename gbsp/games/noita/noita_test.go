package noita

import (
	"bytes"
	"encoding/json"
	"image"
	"image/png"
	"io"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"gbsp/core"
	"gbsp/core/coretest"
	"gbsp/games/noita/wak/waktest"
)

// madeUpIcon is a plain square PNG drawn here, side pixels wide.
func madeUpIcon(side int) []byte {
	var b bytes.Buffer
	if err := png.Encode(&b, image.NewGray(image.Rect(0, 0, side, side))); err != nil {
		panic(err)
	}
	return b.Bytes()
}

const madeUpEnums = `-- made up
ACTION_TYPE_ZAP = 0
ACTION_TYPE_SLOW_THING = 2
ACTION_TYPE_FIZZ = 1
`

const madeUpSpells = `actions =
{
	{
		id = "ZAP_BOLT",
		name = "$action_zap_bolt",
		description = "$actiondesc_zap_bolt",
		sprite = "data/ui_gfx/gun_actions/zap_bolt.png",
		type = ACTION_TYPE_ZAP,
		action = function() if x then c.y = 1 end end,
	},
	{
		id = "SLOW_ORB", name = "$action_slow_orb", description = "$actiondesc_slow_orb",
		sprite = "data/ui_gfx/gun_actions/slow_orb.png", type = ACTION_TYPE_SLOW_THING,
	},
	{
		id = "NAMELESS", name = "$action_nameless", type = ACTION_TYPE_FIZZ,
	},
	{ id = "PLAIN", name = "~?~", type = ACTION_TYPE_FIZZ },
}
`

const madeUpPerks = `perk_list =
{
	{
		id = "IRON_TOES",
		ui_name = "$perk_iron_toes",
		ui_description = "$perkdesc_iron_toes",
		ui_icon = "data/ui_gfx/perk_icons/iron_toes.png",
		stackable = STACKABLE_YES,
	},
	{ id = "SOFT_HAT", ui_name = "$perk_soft_hat", ui_description = "$perkdesc_soft_hat", ui_icon = "data/ui_gfx/perk_icons/soft_hat.png" },
}
`

const madeUpTranslations = `,en,xx,,NOTES
current_language,English,Xish,,
action_zap_bolt,Zap bolt,Zapp,,
actiondesc_zap_bolt,Shoots a zap,,,
action_slow_orb,Slow orb,,,
actiondesc_slow_orb,"An orb, slowly\nmoving",,,
perk_iron_toes,Iron toes,Eisen,,
perkdesc_iron_toes,Kick harder,,,
perk_soft_hat,Soft hat,,,
perkdesc_soft_hat,Fall softly,,,
inventory_actiontype_zap,Zap,,,
inventory_actiontype_fizz,Fizz,,,
inventory_actiontype_slowthing,Slow thing,,,
menu_progress,Headway,Vorlauf,,
progress_actions,Castings,,,
biome_marsh,the marsh,der Sumpf,,
biome_hill,hill,,,
`

type fixture struct {
	t                *testing.T
	install, profile string
	url              string
}

func newFixture(t *testing.T) *fixture {
	t.Helper()
	f := &fixture{t: t, install: t.TempDir(), profile: t.TempDir()}
	f.writeArchive(madeUpSpells)
	f.write(f.install, "data/translations/common.csv", madeUpTranslations)
	h, err := Game.Handler(func() core.Folders { return core.Folders{Install: f.install, Profile: f.profile} }, Game.Client)
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)
	f.url = srv.URL
	return f
}

func (f *fixture) writeArchive(spells string) {
	f.t.Helper()
	files := []waktest.File{
		{Name: spellTypesScript, Data: []byte(madeUpEnums)},
		{Name: spellsScript, Data: []byte(spells)},
		{Name: perksScript, Data: []byte(madeUpPerks)},
		{Name: "data/ui_gfx/gun_actions/zap_bolt.png", Data: madeUpIcon(16)},
		{Name: "data/ui_gfx/gun_actions/slow_orb.png", Data: []byte("not a png")},
		{Name: "data/ui_gfx/perk_icons/iron_toes.png", Data: madeUpIcon(16)},
		{Name: "data/ui_gfx/perk_icons/soft_hat.png", Data: madeUpIcon(maxIconSide + 1)},
		{Name: "data/ui_gfx/inventory/item_bg_zap.png", Data: madeUpIcon(20)},
	}
	f.write(f.install, archivePath, string(waktest.Build(files...)))
}

func (f *fixture) write(root, name, content string) {
	f.t.Helper()
	path := filepath.Join(root, filepath.FromSlash(name))
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		f.t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		f.t.Fatal(err)
	}
}

func (f *fixture) save(name, content string) {
	f.write(f.profile, savesPath+"/save00/"+name, content)
}

func (f *fixture) get(name string, into any) int {
	f.t.Helper()
	res, err := coretest.GetTwice(f.url + "/" + name)
	if err != nil {
		f.t.Fatal(err)
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	if err := json.Unmarshal(body, into); err != nil {
		f.t.Fatalf("%s: %v: %s", name, err, body)
	}
	return res.StatusCode
}

func TestProgressJoinsTheSaveWithTheGamesLists(t *testing.T) {
	f := newFixture(t)
	f.save("persistent/flags/action_zap_bolt", "x")
	f.save("persistent/flags/perk_picked_soft_hat", "x")
	f.save("persistent/flags/action_from_a_mod", "x")
	f.save("persistent/flags/action_nameless", "x")
	f.save("persistent/flags/intro_has_played", "x")

	var p progressDoc
	if status := f.get("progress", &p); status != 200 {
		t.Fatalf("status %d", status)
	}
	if got := len(p.Spells); got != 3 {
		t.Fatalf("%d spells, want 3 (the nameless one left out)", got)
	}
	zap, orb, plain := p.Spells[0], p.Spells[1], p.Spells[2]
	if plain.Name != "~?~" || plain.Type != 1 {
		t.Errorf("a spell named in plain text = %+v", plain)
	}
	if zap.ID != "ZAP_BOLT" || zap.Name != "Zap bolt" || zap.Description != "Shoots a zap" || !zap.Discovered || zap.Type != 0 || !strings.HasPrefix(zap.Icon, "data:image/png;base64,") {
		t.Errorf("first spell = %+v", zap)
	}
	if orb.Description != "An orb, slowly\nmoving" || orb.Discovered || orb.Type != 2 || orb.Icon != "" {
		t.Errorf("second spell = %+v", orb)
	}
	if len(p.SpellTypes) != 3 || p.SpellTypes[0].Name != "Zap" || p.SpellTypes[0].Frame == "" || p.SpellTypes[1].Name != "Fizz" || p.SpellTypes[2].Name != "Slow thing" || p.SpellTypes[2].Frame != "" {
		t.Errorf("spell types = %+v", p.SpellTypes)
	}
	if len(p.Perks) != 2 || p.Perks[0].Discovered || !p.Perks[1].Discovered || p.Perks[0].Name != "Iron toes" || p.Perks[0].ID != "IRON_TOES" || p.Perks[0].Icon == "" || p.Perks[1].Icon != "" {
		t.Errorf("perks = %+v", p.Perks)
	}
	if p.Unlisted != (unlisted{Spells: 1}) || p.Unnamed != 1 {
		t.Errorf("unlisted %+v, unnamed %d; want 1 spell unlisted (from a mod) and 1 unnamed", p.Unlisted, p.Unnamed)
	}
	if p.Titles["progress"] != "Headway" || p.Titles["spells"] != "Castings" || p.Updated.IsZero() {
		t.Errorf("titles %v, updated %v", p.Titles, p.Updated)
	}
}

func TestProgressIsInTheGamesLanguageFallingBackToEnglish(t *testing.T) {
	f := newFixture(t)
	f.write(f.profile, savesPath+"/save_shared/config.xml", "<!-- made up -->\n<Config language=\"xx\" other=\"1\" >\n</Config>\n")
	var p progressDoc
	f.get("progress", &p)
	if p.Spells[0].Name != "Zapp" || p.Spells[1].Name != "Slow orb" || p.Titles["progress"] != "Vorlauf" || p.Titles["spells"] != "Castings" {
		t.Errorf("spells %q, %q; titles %v", p.Spells[0].Name, p.Spells[1].Name, p.Titles)
	}
}

func TestNothingIsDiscoveredBeforeTheFirstGame(t *testing.T) {
	f := newFixture(t)
	var p progressDoc
	if status := f.get("progress", &p); status != 200 {
		t.Fatalf("status %d", status)
	}
	for _, s := range p.Spells {
		if s.Discovered {
			t.Errorf("%s discovered", s.Name)
		}
	}
}

func TestGameDataThatDoesNotFitIsRefused(t *testing.T) {
	for name, spells := range map[string]string{
		"a spell of no known type": `actions = { { id = "ODD", name = "$action_zap_bolt", type = ACTION_TYPE_UNHEARD } }`,
		"a spell with no id":       `actions = { { name = "$action_zap_bolt", type = ACTION_TYPE_ZAP } }`,
		"not a table":              `actions = build_actions()`,
		"not closed":               `actions = { { id = "A", type = ACTION_TYPE_ZAP }`,
	} {
		f := newFixture(t)
		f.writeArchive(spells)
		var body map[string]any
		if status := f.get("progress", &body); status != 503 {
			t.Errorf("%s: status %d, %v", name, status, body)
		}
		if msg, _ := body["error"].(string); strings.Contains(msg, f.install) || strings.Contains(msg, "lua") {
			t.Errorf("%s: message %q names a file", name, msg)
		}
	}
}

func TestAKeyGivenTwiceTakesTheLaterRow(t *testing.T) {
	f := newFixture(t)
	f.write(f.install, translationsPath, madeUpTranslations+"perkdesc_iron_toes,Kick much harder,,,\n")
	var p progressDoc
	f.get("progress", &p)
	if got := p.Perks[0].Description; got != "Kick much harder" {
		t.Errorf("description %q", got)
	}
}

func TestTranslationsWithARowThatDoesNotFitAreRefused(t *testing.T) {
	f := newFixture(t)
	f.write(f.install, translationsPath, madeUpTranslations+"stray,one,two,three,four,five\n")
	var body map[string]any
	if status := f.get("progress", &body); status != 503 {
		t.Errorf("status %d, %v", status, body)
	}
}

func TestMissingFoldersAreUnavailable(t *testing.T) {
	for name, folders := range map[string]core.Folders{
		"no install":    {Profile: t.TempDir()},
		"no profile":    {Install: t.TempDir()},
		"empty install": {Install: t.TempDir(), Profile: t.TempDir()},
	} {
		h, err := Game.Handler(func() core.Folders { return folders }, Game.Client)
		if err != nil {
			t.Fatal(err)
		}
		for _, doc := range []string{"/progress"} {
			rec := httptest.NewRecorder()
			h.ServeHTTP(rec, httptest.NewRequest("GET", doc, nil))
			if rec.Code != 503 {
				t.Errorf("%s %s: status %d", name, doc, rec.Code)
			}
		}
	}
}

func TestGameDataIsReadAgainWhenTheArchiveChanges(t *testing.T) {
	f := newFixture(t)
	var p progressDoc
	f.get("progress", &p)
	f.writeArchive(strings.Replace(madeUpSpells, `"$action_nameless"`, `"$action_slow_orb"`, 1))
	later := time.Now().Add(time.Minute)
	os.Chtimes(filepath.Join(f.install, archivePath), later, later)
	f.get("progress", &p)
	if len(p.Spells) != 4 {
		t.Errorf("%d spells after the archive changed, want 4", len(p.Spells))
	}
}
