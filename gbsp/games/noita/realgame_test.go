package noita

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"

	"gbsp/core"
)

func TestRealGame(t *testing.T) {
	install, profile := os.Getenv("GBSP_NOITA_DIR"), os.Getenv("GBSP_NOITA_PROFILE")
	if install == "" || profile == "" {
		t.Skip("set GBSP_NOITA_DIR to the Noita install and GBSP_NOITA_PROFILE to its profile folder to run this test, and GBSP_NOITA_PROGRESS to the counts its Progress screen shows")
	}
	h, err := Game.Handler(func() core.Folders { return core.Folders{Install: install, Profile: profile} }, Game.Client)
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(h)
	defer srv.Close()
	get := func(name string, into any) {
		res, err := http.Get(srv.URL + "/" + name)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		if res.StatusCode != 200 {
			t.Fatalf("%s: status %d", name, res.StatusCode)
		}
		if err := json.NewDecoder(res.Body).Decode(into); err != nil {
			t.Fatal(err)
		}
	}

	var p progressDoc
	get("progress", &p)
	discovered := func(n int, ok func(int) bool) (c int) {
		for i := range n {
			if ok(i) {
				c++
			}
		}
		return c
	}
	t.Logf("spells %d (%d discovered), perks %d (%d); unlisted %+v, unnamed %d, titles %v",
		len(p.Spells), discovered(len(p.Spells), func(i int) bool { return p.Spells[i].Discovered }),
		len(p.Perks), discovered(len(p.Perks), func(i int) bool { return p.Perks[i].Discovered }),
		p.Unlisted, p.Unnamed, p.Titles)
	// GBSP_NOITA_PROGRESS is what the game's Progress screen shows for the same save, perks then
	// spells, such as "4/10 25/40".
	got := fmt.Sprintf("%d/%d %d/%d",
		discovered(len(p.Perks), func(i int) bool { return p.Perks[i].Discovered }), len(p.Perks),
		discovered(len(p.Spells), func(i int) bool { return p.Spells[i].Discovered }), len(p.Spells))
	if want := os.Getenv("GBSP_NOITA_PROGRESS"); want != "" && got != want {
		t.Errorf("progress %s, the game shows %s", got, want)
	}
	if len(p.Spells) < 100 || len(p.Perks) < 50 {
		t.Errorf("the game's lists look cut short: %d spells, %d perks", len(p.Spells), len(p.Perks))
	}
	total := len(p.Spells) + len(p.Perks)
	if p.Unnamed*50 > total {
		t.Errorf("%d of %d entries have no name in the game's translations", p.Unnamed, total+p.Unnamed)
	}
	if p.Unlisted.Spells+p.Unlisted.Perks > 0 {
		t.Errorf("the save records discoveries the game's lists do not hold: %+v", p.Unlisted)
	}
	noIcon := 0
	for _, s := range p.Spells {
		if s.Icon == "" || s.Description == "" {
			noIcon++
		}
	}
	for _, k := range p.Perks {
		if k.Icon == "" || k.Description == "" {
			noIcon++
		}
	}
	if noIcon*50 > total {
		t.Errorf("%d of %d entries have no icon or description", noIcon, total)
	}
	for i, st := range p.SpellTypes {
		if st.Name == "" || st.Frame == "" {
			t.Errorf("spell type %d has no name or frame: %+v", i, st.Name)
		}
	}
}
