package animalwell

import (
	"encoding/base64"
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"gbsp/core"
	"gbsp/core/coretest"
	"gbsp/games/animal-well/save/savetest"
)

type fixture struct {
	t       *testing.T
	profile atomic.Pointer[string]
	url     string
}

func newFixture(t *testing.T) *fixture {
	f := &fixture{t: t}
	profile := t.TempDir()
	f.profile.Store(&profile)
	h, err := Game.Handler(func() core.Folders { return core.Folders{Profile: *f.profile.Load()} }, os.DirFS(t.TempDir()))
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)
	f.url = srv.URL
	return f
}

func (f *fixture) write(b []byte, at time.Time) {
	path := filepath.Join(*f.profile.Load(), filepath.FromSlash(savePath))
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		f.t.Fatal(err)
	}
	if err := os.WriteFile(path, b, 0o644); err != nil {
		f.t.Fatal(err)
	}
	if err := os.Chtimes(path, at, at); err != nil {
		f.t.Fatal(err)
	}
}

func (f *fixture) get(path string, v any) int {
	f.t.Helper()
	res, err := coretest.GetTwice(f.url + "/" + path)
	if err != nil {
		f.t.Fatal(err)
	}
	defer res.Body.Close()
	if err := json.NewDecoder(res.Body).Decode(v); err != nil {
		f.t.Fatal(err)
	}
	return res.StatusCode
}

type slotsDoc struct {
	FileTime   time.Time `json:"fileTime"`
	LastPlayed int       `json:"lastPlayed"`
	Slots      []struct {
		Slot         int    `json:"slot"`
		Empty        bool   `json:"empty"`
		SavedAt      string `json:"savedAt"`
		PlayTime     int    `json:"playTime"`
		Steps        int    `json:"steps"`
		Deaths       int    `json:"deaths"`
		Eggs         []bool `json:"eggs"`
		Flames       []bool `json:"flames"`
		Tools        int    `json:"tools"`
		Matches      int    `json:"matches"`
		Bunnies      int    `json:"bunnies"`
		Firecrackers *int   `json:"firecrackers"`
	} `json:"slots"`
	Error string `json:"error"`
}

type mapDoc struct {
	Slot       int    `json:"slot"`
	Width      int    `json:"width"`
	Height     int    `json:"height"`
	RoomWidth  int    `json:"roomWidth"`
	RoomHeight int    `json:"roomHeight"`
	Revealed   string `json:"revealed"`
	Pencil     string `json:"pencil"`
	Stamps     []struct{ X, Y, Kind int }
	SaveRoom   struct{ X, Y int }
	Error      string `json:"error"`
}

var played = savetest.Slot{
	Year: 2030, Month: 12, Day: 31, Hour: 23, Minute: 59, Second: 58, Steps: 99, Eggs: 0b111, Bunnies: 1, Matches: 2,
	InGameFrames: 600, TotalFrames: 900, SaveRoomX: 3, SaveRoomY: 6, Equipment: 0b1010, Deaths: 4,
	Flames: [4]uint8{0, 4, 0, 5}, Revealed: [][2]int{{120, 132}, {121, 132}}, Pencil: [][2]int{{9, 0}},
	Stamps: [][3]uint16{{50, 60, 3}},
}

func TestSlotsSummariseEachSlot(t *testing.T) {
	f := newFixture(t)
	at := time.Date(2030, 1, 2, 3, 4, 5, 0, time.UTC)
	f.write(savetest.File(3, [3]savetest.Slot{{}, {}, played}), at)
	var got slotsDoc
	if status := f.get("slots", &got); status != 200 {
		t.Fatalf("%d %s", status, got.Error)
	}
	if !got.FileTime.Equal(at) || got.LastPlayed != 3 || len(got.Slots) != 3 {
		t.Fatalf("%+v", got)
	}
	empty, s := got.Slots[0], got.Slots[2]
	if empty.Slot != 1 || !empty.Empty || empty.Eggs != nil || empty.Firecrackers != nil {
		t.Errorf("empty slot %+v", empty)
	}
	if s.Slot != 3 || s.Empty || s.SavedAt != "2030-12-31T23:59:58" || s.PlayTime != 10 || s.Steps != 99 || s.Deaths != 4 ||
		len(s.Eggs) != 64 || !s.Eggs[2] || s.Eggs[3] || strings.Trim(boolString(s.Flames), "") != "0101" ||
		s.Tools != 2 || s.Matches != 2 || s.Bunnies != 1 || s.Firecrackers == nil || *s.Firecrackers != 0 {
		t.Errorf("slot 3 %+v", s)
	}
}

func boolString(bs []bool) string {
	var b strings.Builder
	for _, v := range bs {
		b.WriteByte("01"[btoi(v)])
	}
	return b.String()
}

func btoi(b bool) int {
	if b {
		return 1
	}
	return 0
}

func TestMapIsTheRevealedBitmap(t *testing.T) {
	f := newFixture(t)
	f.write(savetest.File(1, [3]savetest.Slot{played}), time.Now())
	var got mapDoc
	if status := f.get("map?slot=1", &got); status != 200 {
		t.Fatalf("%d %s", status, got.Error)
	}
	bitmap, err := base64.StdEncoding.DecodeString(got.Revealed)
	if err != nil {
		t.Fatal(err)
	}
	if got.Slot != 1 || got.Width != 800 || got.Height != 528 || got.RoomWidth != 40 || got.RoomHeight != 22 ||
		len(bitmap) != 800*528/8 || got.SaveRoom.X != 3 || got.SaveRoom.Y != 6 {
		t.Fatalf("%+v, %d bytes", got, len(bitmap))
	}
	i := 132*800 + 120
	if bitmap[i/8] != 0b11 {
		t.Errorf("byte %d is %08b", i/8, bitmap[i/8])
	}
	pencil, err := base64.StdEncoding.DecodeString(got.Pencil)
	if err != nil || len(pencil) != len(bitmap) || pencil[1] != 0b10 {
		t.Errorf("pencil %d bytes, %v", len(pencil), err)
	}
	if len(got.Stamps) != 1 || got.Stamps[0].X != 50 || got.Stamps[0].Y != 60 || got.Stamps[0].Kind != 3 {
		t.Errorf("stamps %+v", got.Stamps)
	}
	for _, q := range []string{"map?slot=2", "map?slot=4", "map?slot=0", "map?slot=x", "map"} {
		if status := f.get(q, &got); status != 404 || got.Error == "" {
			t.Errorf("%s: %d %q", q, status, got.Error)
		}
	}
}

func TestAMissingOrUnknownSaveIsUnavailable(t *testing.T) {
	f := newFixture(t)
	var got slotsDoc
	if status := f.get("slots", &got); status != 503 || got.Error == "" {
		t.Errorf("no save yet: %d %q", status, got.Error)
	}
	unknown := savetest.File(1, [3]savetest.Slot{played})
	unknown[0] = 8
	savetest.Seal(unknown)
	f.write(unknown, time.Now().Add(-time.Minute))
	if status := f.get("slots", &got); status != 503 || !strings.Contains(got.Error, "version") {
		t.Errorf("another version: %d %q", status, got.Error)
	}
	none := ""
	f.profile.Store(&none)
	if status := f.get("slots", &got); status != 503 || !strings.Contains(got.Error, "profile") {
		t.Errorf("no profile folder: %d %q", status, got.Error)
	}
}

// The game keeps all three slots in one file, so a request can meet it half-written: the last good
// copy is served until the file is whole again.
func TestAHalfWrittenSaveKeepsTheLastGoodCopy(t *testing.T) {
	f := newFixture(t)
	f.write(savetest.File(1, [3]savetest.Slot{played}), time.Now().Add(-time.Minute))
	var got slotsDoc
	if status := f.get("slots", &got); status != 200 {
		t.Fatalf("%d %s", status, got.Error)
	}
	next := played
	next.Steps = 500
	half := savetest.File(1, [3]savetest.Slot{next})
	half[1000] ^= 0xff
	f.write(half, time.Now())
	if status := f.get("slots", &got); status != 200 || got.Slots[0].Steps != 99 {
		t.Fatalf("half-written: %d %+v", status, got)
	}
	f.write(savetest.File(1, [3]savetest.Slot{next}), time.Now().Add(time.Second))
	if status := f.get("slots", &got); status != 200 || got.Slots[0].Steps != 500 {
		t.Fatalf("whole again: %d %+v", status, got)
	}
}

func TestAHalfWrittenFirstSaveIsUnavailable(t *testing.T) {
	f := newFixture(t)
	half := savetest.File(1, [3]savetest.Slot{played})
	f.write(half[:len(half)/2], time.Now())
	var got slotsDoc
	if status := f.get("slots", &got); status != 503 || got.Error == "" {
		t.Fatalf("%d %+v", status, got)
	}
}

// A file that stays unreadable is not being written: after a game update, say, the old copy would
// otherwise be served until the hub restarts.
func TestAnUnreadableSaveThatSettlesIsNoLongerCoveredByTheLastGoodCopy(t *testing.T) {
	f := newFixture(t)
	f.write(savetest.File(1, [3]savetest.Slot{played}), time.Now().Add(-2*time.Minute))
	var got slotsDoc
	if status := f.get("slots", &got); status != 200 {
		t.Fatalf("%d %s", status, got.Error)
	}
	unknown := savetest.File(1, [3]savetest.Slot{played})
	unknown[0] = 10
	savetest.Seal(unknown)
	f.write(unknown, time.Now().Add(-time.Minute))
	if status := f.get("slots", &got); status != 503 || !strings.Contains(got.Error, "version") {
		t.Fatalf("%d %+v", status, got)
	}
}
