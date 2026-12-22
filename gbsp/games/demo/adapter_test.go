package demo_test

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"
)

func (f *fixture) events() <-chan string {
	f.t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	req, err := http.NewRequestWithContext(ctx, "GET", f.url+"events", nil)
	if err != nil {
		f.t.Fatal(err)
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		f.t.Fatal(err)
	}
	f.t.Cleanup(func() { cancel(); res.Body.Close() })
	names := make(chan string)
	go func() {
		lines := bufio.NewScanner(res.Body)
		for lines.Scan() {
			if name, ok := strings.CutPrefix(lines.Text(), "data: "); ok {
				select {
				case names <- name:
				case <-ctx.Done():
					return
				}
			}
		}
	}()
	return names
}

// awaitEvent waits longer than the documents helper's poll interval, which a test outside core
// cannot shorten.
func (f *fixture) awaitEvent(events <-chan string, want string) {
	f.t.Helper()
	timeout := time.After(3 * time.Second)
	for {
		select {
		case name := <-events:
			if name == want {
				return
			}
		case <-timeout:
			f.t.Fatalf("no %q event", want)
		}
	}
}

type state struct {
	Players []struct {
		Name  string  `json:"name"`
		Local bool    `json:"local"`
		X     float64 `json:"x"`
		Z     float64 `json:"z"`
	} `json:"players"`
	Rendering bool `json:"rendering"`
	Map       *struct {
		Version string `json:"version"`
	} `json:"map"`
}

func TestDefaultsBeforeTheGameWrites(t *testing.T) {
	f := newFixture(t)
	for path, want := range map[string]string{
		"state":  `{"players":[],"vehicles":[],"found":0,"rendering":false,"map":null}`,
		"places": `[]`,
	} {
		if res, body := f.get(path); res.StatusCode != 200 || body != want {
			t.Errorf("%s: %d %q", path, res.StatusCode, body)
		}
	}
}

func TestStateFollowsTheGameAndIsAnnounced(t *testing.T) {
	f := newFixture(t)
	g := f.play(2 * time.Second)
	events := f.events()
	f.awaitEvent(events, "places")

	var before, after state
	f.getJSON("state", &before)
	f.step(g, 3*time.Second)
	f.awaitEvent(events, "state")
	f.getJSON("state", &after)
	if len(after.Players) != 2 || !after.Players[0].Local || after.Players[0] == before.Players[0] {
		t.Fatalf("courier did not move: %+v then %+v", before, after)
	}

	var places []struct{ ID, Name string }
	if f.getJSON("places", &places); len(places) != 8 || places[0].ID != "fishmarket" {
		t.Fatalf("places %+v", places)
	}
}

func TestTornStateIsNeverServed(t *testing.T) {
	f := newFixture(t)
	g := f.play(3 * time.Second)
	_, whole := f.get("state")
	g.TearNextState()
	f.step(g, time.Second)
	if _, body := f.get("state"); body != whole {
		t.Fatalf("served %q, want the last whole state %q", body, whole)
	}
	f.step(g, time.Second)
	if _, body := f.get("state"); body == whole || !json.Valid([]byte(body)) {
		t.Fatalf("after the torn write: %q", body)
	}
}

func TestTilesTheGameRenderedAreServed(t *testing.T) {
	f := newFixture(t)
	g := f.play(2 * time.Second)
	if res, _ := f.get("tiles/r1/0/0/0"); res.StatusCode != http.StatusNotFound {
		t.Fatalf("before the render: %d", res.StatusCode)
	}
	f.step(g, 4*time.Second)
	var s state
	if f.getJSON("state", &s); s.Rendering || s.Map == nil {
		t.Fatalf("no map after the render: %+v", s)
	}
	for _, path := range []string{"0/0/0", "2/3/3", "1/0/1"} {
		res, body := f.get("tiles/" + s.Map.Version + "/" + path)
		if res.StatusCode != 200 || res.Header.Get("Content-Type") != "image/png" ||
			!strings.Contains(res.Header.Get("Cache-Control"), "immutable") || !strings.HasPrefix(body, "\x89PNG") {
			t.Errorf("%s: %d %s %s %.8q", path, res.StatusCode, res.Header.Get("Content-Type"), res.Header.Get("Cache-Control"), body)
		}
	}
}

func TestBadTilePathsAre404(t *testing.T) {
	f := newFixture(t)
	f.play(6 * time.Second)
	for _, path := range []string{
		"tiles/r1/0/0/1",
		"tiles/r1/3/0/0",
		"tiles/r1/00/0/0",
		"tiles/r1/+1/0/0",
		"tiles/r1/1/0/-1",
		"tiles/r1/0/0/0.png",
		"tiles/r1/0/0",
		"tiles/r1/../../state.json",
		"tiles/r1/..%2f..%2fadapter/0/0",
		"tiles/r1/0/0/..%2f..%2f..%2fstate.json",
	} {
		if res, _ := f.get(path); res.StatusCode != http.StatusNotFound {
			t.Errorf("%s: %d", path, res.StatusCode)
		}
	}
}
