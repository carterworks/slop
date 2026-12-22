package core_test

import (
	"bufio"
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"testing/fstest"
	"time"

	"gbsp/core"
)

type documents struct {
	t       *testing.T
	url     string
	install *atomic.Pointer[string]
}

// serveDocuments finds the game at once but its state files folder does not exist yet, as before
// the adapter first writes.
func serveDocuments(t *testing.T) documents {
	t.Helper()
	install := &atomic.Pointer[string]{}
	install.Store(new(t.TempDir()))
	g := core.Game{ID: "documents", Client: fstest.MapFS{}, StateFiles: core.StateFiles{
		Dir: "adapter",
		Documents: map[string]core.Document{
			"a": {File: "a.json", Default: `{"default":true}`},
			"b": {File: "b.json", Default: `[]`},
		},
	}}
	h, err := g.Handler(func() core.Folders { return core.Folders{Install: *install.Load()} }, g.Client)
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(h)
	t.Cleanup(srv.Close)
	return documents{t, srv.URL + "/", install}
}

func (d documents) dir() string {
	return filepath.Join(*d.install.Load(), "adapter")
}

func (d documents) write(name, content string) {
	d.t.Helper()
	path := filepath.Join(d.dir(), name)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		d.t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		d.t.Fatal(err)
	}
}

func (d documents) get(path string) (*http.Response, string) {
	d.t.Helper()
	res, err := http.Get(d.url + path)
	if err != nil {
		d.t.Fatal(err)
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	return res, string(body)
}

func (d documents) events() *bufio.Scanner {
	d.t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	d.t.Cleanup(cancel)
	req, _ := http.NewRequestWithContext(ctx, "GET", d.url+"events", nil)
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		d.t.Fatal(err)
	}
	d.t.Cleanup(func() { res.Body.Close() })
	if ct := res.Header.Get("Content-Type"); ct != "text/event-stream" {
		d.t.Fatalf("Content-Type %q", ct)
	}
	return bufio.NewScanner(res.Body)
}

func nextData(t *testing.T, lines *bufio.Scanner) string {
	t.Helper()
	for lines.Scan() {
		if text := lines.Text(); len(text) > 6 && text[:6] == "data: " && text != "data: keepalive" {
			return text
		}
	}
	t.Fatalf("stream ended: %v", lines.Err())
	return ""
}

func TestDocumentDefaultBeforeTheFileExists(t *testing.T) {
	d := serveDocuments(t)
	res, body := d.get("a")
	if res.StatusCode != 200 || body != `{"default":true}` || res.Header.Get("Content-Type") != "application/json" {
		t.Fatalf("%d %s %q", res.StatusCode, res.Header.Get("Content-Type"), body)
	}
	if res.Header.Get("Cache-Control") != "no-store" || res.Header.Get("Last-Modified") != "" {
		t.Fatalf("Cache-Control %q, Last-Modified %q", res.Header.Get("Cache-Control"), res.Header.Get("Last-Modified"))
	}
}

func TestDocumentIsTheWrittenFileWithItsAge(t *testing.T) {
	d := serveDocuments(t)
	d.write("a.json", `{"written":true}`)
	old := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	if err := os.Chtimes(filepath.Join(d.dir(), "a.json"), old, old); err != nil {
		t.Fatal(err)
	}
	res, body := d.get("a")
	if body != `{"written":true}` {
		t.Fatalf("got %q", body)
	}
	if got := res.Header.Get("Last-Modified"); got != old.Format(http.TimeFormat) {
		t.Fatalf("Last-Modified %q", got)
	}
}

func TestHalfWrittenDocumentKeepsTheLastGoodCopy(t *testing.T) {
	d := serveDocuments(t)
	d.write("a.json", `{"good":1}`)
	d.get("a")
	d.write("a.json", `{"go`)
	if _, body := d.get("a"); body != `{"good":1}` {
		t.Fatalf("got %q", body)
	}
	d.write("a.json", `{"good":true}`)
	if _, body := d.get("a"); body != `{"good":true}` {
		t.Fatalf("did not recover: %q", body)
	}
}

func TestDocumentFolderFoundLaterIsServed(t *testing.T) {
	d := serveDocuments(t)
	d.install.Store(new(""))
	if res, body := d.get("a"); res.StatusCode != 200 || body != `{"default":true}` {
		t.Fatalf("before the folder is found: %d %q", res.StatusCode, body)
	}
	d.install.Store(new(t.TempDir()))
	d.write("a.json", `{"found":true}`)
	if _, body := d.get("a"); body != `{"found":true}` {
		t.Fatalf("after the folder is found: %q", body)
	}
}

func TestEventsAnnounceExistingDocumentsThenChanges(t *testing.T) {
	core.SetDocumentIntervals(t, 10*time.Millisecond, 5*time.Second)
	d := serveDocuments(t)
	d.write("a.json", `{}`)
	lines := d.events()
	if got := nextData(t, lines); got != "data: a" {
		t.Fatalf("on connect: %q", got)
	}
	d.write("b.json", `[]`)
	if got := nextData(t, lines); got != "data: b" {
		t.Fatalf("after a write: %q", got)
	}
}

func TestEventsKeepaliveWhenNothingChanges(t *testing.T) {
	core.SetDocumentIntervals(t, 10*time.Millisecond, 50*time.Millisecond)
	lines := serveDocuments(t).events()
	for lines.Scan() {
		if lines.Text() == "event: ping" {
			return
		}
	}
	t.Fatalf("no keepalive: %v", lines.Err())
}
