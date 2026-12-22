package core

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"sync"
	"time"
)

// Document is one JSON file an adapter rewrites, and the body served until it first exists.
type Document struct {
	File    string
	Default string
}

// documents serves each document at the handler under its name, and an event stream that sends
// "data: <name>" when a document's file changes, and each existing one once on connect.
//
// dir is called on every use, since the game may be installed after the hub starts; "" means not
// found yet. The adapter may be caught mid-write, so a file is only taken when it parses, and the
// last good copy is served until the next one.
func documents(dir func() string, docs map[string]Document) (map[string]http.Handler, http.Handler) {
	files := map[string]*file{}
	handlers := map[string]http.Handler{}
	for name, doc := range docs {
		f := &file{dir: dir, name: doc.File, body: []byte(doc.Default)}
		files[name] = f
		handlers[name] = http.HandlerFunc(f.serve)
	}
	return handlers, http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { events(w, r, files) })
}

type file struct {
	dir  func() string
	name string
	mu   sync.Mutex
	body []byte
	mod  time.Time
}

func (f *file) read() ([]byte, time.Time) {
	f.mu.Lock()
	defer f.mu.Unlock()
	dir := f.dir()
	if dir == "" {
		return f.body, f.mod
	}
	path := filepath.Join(dir, filepath.FromSlash(f.name))
	info, err := os.Stat(path)
	// Linux stamps mtimes from a coarse clock, so two writes a few milliseconds apart can share
	// one; the size usually still tells them apart.
	if err == nil && (!info.ModTime().Equal(f.mod) || info.Size() != int64(len(f.body))) {
		if body, err := os.ReadFile(path); err == nil && json.Valid(body) {
			f.body, f.mod = body, info.ModTime()
		}
	}
	return f.body, f.mod
}

// serve sends Last-Modified because the files outlive the game: it is how a client tells live
// state from state last seen hours ago.
func (f *file) serve(w http.ResponseWriter, r *http.Request) {
	body, mod := f.read()
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	if !mod.IsZero() {
		w.Header().Set("Last-Modified", mod.UTC().Format(http.TimeFormat))
	}
	w.Write(body)
}

var pollInterval = 250 * time.Millisecond

// keepaliveInterval is how often an idle stream says so. A connection that dies without a reset
// looks open to the browser; EventSource hides comment lines, so a client listens for this named
// "ping" event and reconnects when it stops.
var keepaliveInterval = 5 * time.Second

func events(w http.ResponseWriter, r *http.Request, files map[string]*file) {
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-store")
	flush := http.NewResponseController(w).Flush
	flush()
	sent := map[string]time.Time{}
	lastWrite := time.Now()
	tick := time.NewTicker(pollInterval)
	defer tick.Stop()
	for {
		for name, f := range files {
			if _, mod := f.read(); !mod.Equal(sent[name]) {
				sent[name] = mod
				fmt.Fprintf(w, "data: %s\n\n", name)
				lastWrite = time.Now()
			}
		}
		if time.Since(lastWrite) >= keepaliveInterval {
			fmt.Fprint(w, "event: ping\ndata: keepalive\n\n")
			lastWrite = time.Now()
		}
		if err := flush(); err != nil {
			return
		}
		select {
		case <-r.Context().Done():
			return
		case <-tick.C:
		}
	}
}
