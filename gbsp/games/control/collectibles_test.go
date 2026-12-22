package control

import (
	"bytes"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"
	"unicode/utf16"

	"gbsp/core"
	"gbsp/core/coretest"
)

type madeUpItem struct {
	id                   uint64
	category, group, key string
}

func narrativeTable(items []madeUpItem) []byte {
	b := appendWords(nil, narrativeVersion, 7, uint32(len(items)), 0)
	for _, it := range items {
		b = binary.LittleEndian.AppendUint64(b, it.id)
	}
	b = appendWords(b, 0xd34db33f, 2, 500)
	for i, it := range items {
		b = appendWords(b, 0x11223344, narrativeVersion, uint32(i), 0)
		for _, s := range []string{it.category, it.group, it.key, it.key + "_MORE"} {
			b = appendString(b, s)
		}
		b = appendWords(b, 2, 2, 0x5555, 0, 0, 0)
	}
	return b
}

func stringTable(texts map[string]string) []byte {
	b := appendWords(nil, uint32(len(texts)+1), 0, 0)
	for _, k := range sortedKeys(texts) {
		b = appendString(b, k)
		u := utf16.Encode([]rune(texts[k]))
		b = appendWords(b, uint32(len(u)))
		for _, c := range u {
			b = binary.LittleEndian.AppendUint16(b, c)
		}
	}
	return b
}

func sortedKeys(m map[string]string) []string {
	var keys []string
	for k := range m {
		keys = append(keys, k)
	}
	slices.Sort(keys)
	return keys
}

var (
	madeUpItems = []madeUpItem{
		{0x3000, "CAT_PAPERS", "GROUP_MEMOS", "memo_one"},
		{0x3001, "CAT_PAPERS", "GROUP_MEMOS", "memo_two"},
		{0x3002, "CAT_PAPERS", "GROUP_MAPS", "map_one"},
		{0x5000, "CAT_PAPERS", "GROUP_MEMOS", "memo_three"},
		{0x5001, "CAT_TAPES", "GROUP_REELS", "reel_one"},
		{0x5002, "CAT_TAPES", "GROUP_REELS", "reel_two"},
	}
	madeUpTexts = map[string]string{
		"CAT_PAPERS": "Papers", "CAT_TAPES": "Spools", "GROUP_MEMOS": "Memos", "GROUP_MAPS": "Maps",
		"GROUP_REELS": "Reels", "memo_one": "A First Memo", "memo_two": "Second Memo",
		"map_one": "The Map", "memo_three": "Memo Three", "reel_one": "Reel Ünë", "reel_two": "Reel Two",
		"memo_one_MORE": "more text", "unused": "not a collectible",
	}
)

type collectiblesReply struct {
	Slot       int       `json:"slot"`
	SavedAt    time.Time `json:"savedAt"`
	Found      int       `json:"found"`
	Total      int       `json:"total"`
	Categories []struct {
		Name   string `json:"name"`
		Found  int    `json:"found"`
		Total  int    `json:"total"`
		Groups []struct {
			Name    string   `json:"name"`
			Found   int      `json:"found"`
			Total   int      `json:"total"`
			Missing []string `json:"missing"`
		} `json:"groups"`
	} `json:"categories"`
	Error string `json:"error"`
}

func newCollectiblesFixture(t *testing.T) (*fixture, string) {
	install := t.TempDir()
	f := newFixtureFrom(t, core.Folders{Install: install, Profile: t.TempDir()})
	writePack(t, install, "made-generic", map[string][]byte{narrativeFile: narrativeTable(madeUpItems), "other.bin": []byte("x")})
	writePack(t, install, "made-generic-en", map[string][]byte{stringsFile: stringTable(madeUpTexts)})
	writePack(t, install, "made-generic-xx", map[string][]byte{stringsFile: []byte("another language")})
	return f, install
}

func (f *fixture) collectibles(query string) (int, collectiblesReply) {
	f.t.Helper()
	resp, err := coretest.GetTwice(f.server.URL + "/collectibles" + query)
	if err != nil {
		f.t.Fatal(err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	var got collectiblesReply
	if err := json.Unmarshal(body, &got); err != nil {
		f.t.Fatalf("%d %s", resp.StatusCode, body)
	}
	return resp.StatusCode, got
}

func TestCollectiblesSayWhatIsLeftInEachCategory(t *testing.T) {
	f, _ := newCollectiblesFixture(t)
	f.write("savegame-slot-00_persistent", madeUpPersistent(3), monday)

	status, got := f.collectibles("")
	if status != 200 || got.Slot != 0 || !got.SavedAt.Equal(monday) || got.Found != 3 || got.Total != 6 || len(got.Categories) != 2 {
		t.Fatalf("%d %+v", status, got)
	}
	papers, tapes := got.Categories[0], got.Categories[1]
	if papers.Name != "Papers" || papers.Found != 3 || papers.Total != 4 || len(papers.Groups) != 2 {
		t.Fatalf("%+v", papers)
	}
	maps, memos := papers.Groups[0], papers.Groups[1]
	if maps.Name != "Maps" || maps.Found != 1 || maps.Total != 1 || maps.Missing == nil || len(maps.Missing) != 0 {
		t.Errorf("%+v", maps)
	}
	if memos.Name != "Memos" || memos.Found != 2 || memos.Total != 3 || !slices.Equal(memos.Missing, []string{"Memo Three"}) {
		t.Errorf("%+v", memos)
	}
	if tapes.Name != "Spools" || tapes.Found != 0 || tapes.Total != 2 || !slices.Equal(tapes.Groups[0].Missing, []string{"Reel Two", "Reel Ünë"}) {
		t.Errorf("%+v", tapes)
	}
}

func TestCollectiblesOfAMissionSelectCheckpoint(t *testing.T) {
	f, _ := newCollectiblesFixture(t)
	f.write("savegame-slot-00_persistent", madeUpPersistent(3), tuesday)
	f.write("savegame-slot-01_persistent", madeUpPersistent(1), monday)
	if status, got := f.collectibles("?slot=1"); status != 200 || got.Slot != 1 || got.Found != 1 || !got.SavedAt.Equal(monday) {
		t.Fatalf("%d %+v", status, got)
	}
	for _, q := range []string{"?slot=7", "?slot=x", "?slot=-1"} {
		if status, _ := f.collectibles(q); status != 404 {
			t.Errorf("%s: %d", q, status)
		}
	}
}

func TestCollectiblesRefuseASaveThatDoesNotFitTheTable(t *testing.T) {
	f, _ := newCollectiblesFixture(t)
	f.write("savegame-slot-00_persistent", madeUpPersistent(4), monday)
	if status, got := f.collectibles(""); status != 503 || got.Error == "" || len(got.Categories) != 0 {
		t.Fatalf("%d %+v", status, got)
	}
}

func TestCollectiblesRefuseATableTheTextsDoNotFit(t *testing.T) {
	f, install := newCollectiblesFixture(t)
	f.write("savegame-slot-00_persistent", madeUpPersistent(3), monday)
	texts := map[string]string{}
	for k, v := range madeUpTexts {
		if k != "reel_two" {
			texts[k] = v
		}
	}
	writePack(t, install, "made-generic-en", map[string][]byte{stringsFile: stringTable(texts), "pad.bin": []byte("pad")})
	if status, got := f.collectibles(""); status != 503 || !strings.Contains(got.Error, "table") {
		t.Fatalf("%d %+v", status, got)
	}
}

func TestCollectiblesSayWhenASaveCannotBeRead(t *testing.T) {
	f, _ := newCollectiblesFixture(t)
	f.write("savegame-slot-00_persistent", []byte("a layout from another version"), monday)
	if status, got := f.collectibles(""); status != 503 || got.Error == "" {
		t.Fatalf("%d %+v", status, got)
	}
}

func TestCollectiblesKeepTheLastGoodSaveOnlyWhileItIsBeingWritten(t *testing.T) {
	f, _ := newCollectiblesFixture(t)
	good := madeUpPersistent(3)
	f.write("savegame-slot-00_persistent", good, monday)
	if status, got := f.collectibles(""); status != 200 || got.Found != 3 {
		t.Fatalf("a good file: %d %+v", status, got)
	}
	now := time.Now()
	f.write("savegame-slot-00_persistent", good[:len(good)/2], now)
	if status, got := f.collectibles(""); status != 200 || got.Found != 3 || !got.SavedAt.Equal(now.UTC()) {
		t.Fatalf("while writing: %d %+v", status, got)
	}
	newer := progressPayload(3)
	binary.LittleEndian.PutUint32(newer, progressVersion+1)
	f.write("savegame-slot-00_persistent", persistentFile("persistent", madeUpComponent{id: progressComponent, payload: newer}), now.Add(-time.Hour))
	for range 2 {
		if status, got := f.collectibles(""); status != 503 {
			t.Fatalf("a finished file in another layout: %d %+v", status, got)
		}
	}
}

func TestCollectiblesWaitForTheInstallFolder(t *testing.T) {
	f := newFixtureFrom(t, core.Folders{Profile: t.TempDir()})
	if status, got := f.collectibles(""); status != 503 || got.Error == "" {
		t.Fatalf("%d %+v", status, got)
	}
}

func TestParseNarrativeAndStringsSurviveDamage(t *testing.T) {
	for name, good := range map[string][]byte{"narrative": narrativeTable(madeUpItems), "strings": stringTable(madeUpTexts)} {
		parse := func(b []byte) error {
			if name == "narrative" {
				_, err := parseNarrative(b)
				return err
			}
			_, err := parseStrings(b, map[string]bool{"memo_one": true})
			return err
		}
		if err := parse(good); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		for cut := range len(good) - 1 {
			parse(good[:cut])
		}
		for at := 0; at+4 <= len(good); at++ {
			damaged := append([]byte(nil), good...)
			binary.LittleEndian.PutUint32(damaged[at:], 0xffffffff)
			parse(damaged)
		}
	}
	if _, err := parseNarrative(narrativeTable(madeUpItems)[:200]); err == nil {
		t.Error("a cut table was read")
	}
	if _, err := parseStrings(stringTable(madeUpTexts)[:50], nil); err == nil {
		t.Error("a cut string table was read")
	}
}

// A table claiming as many ids as its bytes could hold must not make the reader allocate more than
// a few times its own size.
func TestParseNarrativeAllocatesInProportion(t *testing.T) {
	b := appendWords(nil, narrativeVersion, 0, 1<<20, 0)
	b = append(b, make([]byte, 8<<20)...)
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	parseNarrative(b)
	runtime.ReadMemStats(&after)
	if allocated := after.TotalAlloc - before.TotalAlloc; allocated > 3*uint64(len(b)) {
		t.Fatalf("%d bytes allocated for a %d-byte table", allocated, len(b))
	}
}

func TestCollectiblesRefuseASaveListingOneTwice(t *testing.T) {
	f, _ := newCollectiblesFixture(t)
	file := madeUpPersistent(3)
	at := bytes.Index(file, binary.LittleEndian.AppendUint64(nil, 0x3001))
	binary.LittleEndian.PutUint64(file[at:], 0x3000)
	f.write("savegame-slot-00_persistent", file, monday)
	if status, got := f.collectibles(""); status != 503 || got.Error == "" {
		t.Fatalf("%d %+v", status, got)
	}
}

func TestCollectiblesBeforeTheFirstSave(t *testing.T) {
	f, _ := newCollectiblesFixture(t)
	if err := os.MkdirAll(filepath.Join(f.profile, filepath.FromSlash(savesPath)), 0o755); err != nil {
		t.Fatal(err)
	}
	if status, got := f.collectibles(""); status != 503 || !strings.Contains(got.Error, "no save") {
		t.Fatalf("%d %+v", status, got)
	}
}

func FuzzParseNarrative(f *testing.F) {
	f.Add(narrativeTable(madeUpItems))
	f.Fuzz(func(t *testing.T, b []byte) { parseNarrative(b) })
}

func FuzzParseStrings(f *testing.F) {
	f.Add(stringTable(madeUpTexts))
	f.Fuzz(func(t *testing.T, b []byte) { parseStrings(b, map[string]bool{"memo_one": true}) })
}

// GBSP_CONTROL_INSTALL and GBSP_CONTROL_PROFILE name a real copy of the game. Every slot's
// collectibles must fit the game's table, every category have at least one, and the mission
// checkpoints, made one after another, never lose any. With GBSP_CONTROL_COLLECTED, the counts the
// game's collectibles screen shows for the save it continues from, in the order of the categories'
// names, such as "3,1,4,1,5", slot 0 must match them.
func TestRealCollectibles(t *testing.T) {
	install, profile := os.Getenv("GBSP_CONTROL_INSTALL"), os.Getenv("GBSP_CONTROL_PROFILE")
	if install == "" || profile == "" {
		t.Skip("set GBSP_CONTROL_INSTALL and GBSP_CONTROL_PROFILE to a real copy of the game")
	}
	f := newFixtureFrom(t, core.Folders{Install: install, Profile: profile})
	_, saves := f.saves()
	if len(saves.Saves) == 0 {
		t.Fatal("no saves")
	}
	last := -1
	for _, s := range saves.Saves {
		status, got := f.collectibles("?slot=" + strconv.Itoa(s.Slot))
		if status != 200 || got.Found == 0 || got.Total < got.Found {
			t.Fatalf("slot %d: %d %s found %d of %d", s.Slot, status, got.Error, got.Found, got.Total)
		}
		if s.Kind == "mission" {
			if got.Found < last {
				t.Errorf("slot %d has found fewer than the checkpoint before it", s.Slot)
			}
			last = got.Found
		}
		var counts []int
		for _, c := range got.Categories {
			if c.Total == 0 {
				t.Errorf("slot %d: an empty category", s.Slot)
			}
			counts = append(counts, c.Found)
		}
		t.Logf("slot %d: %d of %d, by category %v", s.Slot, got.Found, got.Total, counts)
		if want := os.Getenv("GBSP_CONTROL_COLLECTED"); s.Slot == 0 && want != "" && fmt.Sprint(counts) != "["+strings.ReplaceAll(want, ",", " ")+"]" {
			t.Errorf("slot 0: by category %v, the game shows %s", counts, want)
		}
	}
}
