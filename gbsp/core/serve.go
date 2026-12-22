package core

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"runtime/debug"
	"strconv"
	"strings"
)

// StateFiles are the files an adapter writes, served at /<name>, each change announced on
// /events.
type StateFiles struct {
	// InProfile puts Dir under Folders.Profile instead of Folders.Install.
	InProfile bool
	// Dir is the folder holding the files: slash-separated, relative, without "." or "..".
	Dir string
	// Documents are the files by the name each is served under.
	Documents map[string]Document
	// Tiles is a folder under Dir holding a tile pyramid, laid out {z}/{x}/{y}.avif or .png, that
	// core serves at /tiles/{version}/{z}/{x}/{y}; "" means there is none. Core ignores the version:
	// browsers keep tiles forever, so the adapter puts a version in its state for the client to ask
	// with, and a new map gets new URLs.
	Tiles string
}

// A Reader turns a game's files into documents. It has no routes: core serves what it returns.
type Reader struct {
	// Documents are served as JSON at /<name>.
	Documents map[string]Read
	// Tiles returns the folder holding that version of a tile pyramid, laid out as in StateFiles,
	// for core to serve at /tiles/{version}/{z}/{x}/{y}; "" means there is no such version. version
	// comes from a browser: core passes on only letters, digits, ".", "_" and "-".
	Tiles func(f Folders, version string) string
}

// Read returns the document to serve, which core encodes as JSON. query is the request's query
// string, for a document with variants such as one per save.
//
// An error made by NotFound, Unavailable or Building, wrapped or not, chooses the reply. Any other
// error is logged and the browser is told only that the game plugin failed, so an error may name a
// local path.
type Read func(f Folders, query url.Values) (any, error)

type replyError struct {
	status  int
	message string
	body    any
}

func (e *replyError) Error() string { return e.message }

// NotFound is a Read's error for a document that does not exist, such as an unknown save. Its
// message goes to the browser, so it never names a local path.
func NotFound(message string) error {
	return &replyError{http.StatusNotFound, message, map[string]string{"error": message}}
}

// Unavailable is a Read's error for what a retry may fix: a folder not found yet, a file being
// written. Its message goes to the browser, so it never names a local path.
func Unavailable(message string) error {
	return &replyError{http.StatusServiceUnavailable, message, map[string]string{"error": message}}
}

// Building is a Read's error while the document is being made, progress from 0 to 1.
func Building(progress float64) error {
	return &replyError{http.StatusAccepted, fmt.Sprintf("building: %.0f%%", progress*100), map[string]any{"building": true, "progress": progress}}
}

// Handler builds what the hub serves under the game's prefix, which is stripped, from StateFiles
// and NewReader. client is Client, or the folder that replaces it. It calls NewReader, and fails
// when NewReader panics or the state files or the reader's documents are declared wrongly; it does
// not check the adapter or the tiers, which Hub.Handler does.
func (g Game) Handler(folders func() Folders, client fs.FS) (http.Handler, error) {
	return g.handler(folders, client, false)
}

// handler keeps a game to the saves tier by never finding its state files, so each answers as
// it would before its adapter first wrote. Every reply then says GBSP-Tier: saves, since that
// default alone cannot tell a client the player's choice from an adapter not installed yet.
func (g Game) handler(folders func() Folders, client fs.FS, savesOnly bool) (http.Handler, error) {
	var reader Reader
	if g.NewReader != nil {
		if err := guard(func() error { reader = g.NewReader(); return nil }); err != nil {
			return nil, fmt.Errorf("game %q: NewReader: %w", g.ID, err)
		}
	}
	if err := g.validateServing(reader); err != nil {
		return nil, err
	}

	mux := http.NewServeMux()
	mux.Handle("GET /", http.FileServerFS(client))
	state := g.StateFiles
	stateDir := func() string {
		if savesOnly {
			return ""
		}
		f := folders()
		root := f.Install
		if state.InProfile {
			root = f.Profile
		}
		if root == "" {
			return ""
		}
		return filepath.Join(root, filepath.FromSlash(state.Dir))
	}
	if len(state.Documents) > 0 {
		docs, events := documents(stateDir, state.Documents)
		for name, h := range docs {
			mux.Handle("GET /"+name, h)
		}
		mux.Handle("GET /events", events)
	}
	for name, read := range reader.Documents {
		mux.HandleFunc("GET /"+name, func(w http.ResponseWriter, r *http.Request) {
			var body []byte
			err := guard(func() error {
				v, err := read(folders(), r.URL.Query())
				if err == nil {
					body, err = json.Marshal(v)
				}
				return err
			})
			if err != nil {
				g.fail(w, name, err)
				return
			}
			writeJSON(w, http.StatusOK, append(body, '\n'))
		})
	}

	var pyramid func(version string) string
	switch {
	case state.Tiles != "":
		pyramid = func(string) string {
			if dir := stateDir(); dir != "" {
				return filepath.Join(dir, filepath.FromSlash(state.Tiles))
			}
			return ""
		}
	case reader.Tiles != nil:
		pyramid = func(version string) string { return reader.Tiles(folders(), version) }
	}
	if pyramid != nil {
		mux.HandleFunc("GET /tiles/{version}/{z}/{x}/{y}", func(w http.ResponseWriter, r *http.Request) {
			tile, ok := tilePath(r)
			if !ok || !plainVersion(r.PathValue("version")) {
				http.NotFound(w, r)
				return
			}
			var dir string
			if err := guard(func() error { dir = pyramid(r.PathValue("version")); return nil }); err != nil {
				g.fail(w, "tiles", err)
				return
			}
			serveTile(w, r, dir, tile)
		})
	}
	if !savesOnly {
		return mux, nil
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("GBSP-Tier", SavesTier)
		mux.ServeHTTP(w, r)
	}), nil
}

// maxZoom keeps x and y, which are below 2^z, in 32 bits.
const maxZoom = 30

// tilePath accepts only the one spelling of a tile, so that no two paths name the same one.
func tilePath(r *http.Request) (string, bool) {
	var n [3]uint64
	for i, name := range []string{"z", "x", "y"} {
		s := r.PathValue(name)
		v, err := strconv.ParseUint(s, 10, 32)
		if err != nil || s != strconv.FormatUint(v, 10) {
			return "", false
		}
		n[i] = v
	}
	z, x, y := n[0], n[1], n[2]
	if z > maxZoom || x >= 1<<z || y >= 1<<z {
		return "", false
	}
	return filepath.Join(r.PathValue("z"), r.PathValue("x"), r.PathValue("y")), true
}

// plainVersion keeps a version that could name another folder, such as "..", from ever reaching a
// reader, which is likely to join it to a path.
func plainVersion(version string) bool {
	const plain = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-"
	return version != "" && version != "." && version != ".." && strings.Trim(version, plain) == ""
}

func serveTile(w http.ResponseWriter, r *http.Request, dir, tile string) {
	if dir == "" {
		http.NotFound(w, r)
		return
	}
	for _, ext := range []string{".avif", ".png"} {
		if f, info, ok := openRegular(filepath.Join(dir, tile+ext)); ok {
			defer f.Close()
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			http.ServeContent(w, r, info.Name(), info.ModTime(), f)
			return
		}
	}
	http.NotFound(w, r)
}

func openRegular(path string) (*os.File, fs.FileInfo, bool) {
	f, err := os.Open(path)
	if err != nil {
		return nil, nil, false
	}
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() {
		f.Close()
		return nil, nil, false
	}
	return f, info, true
}

// guard turns a panic in the game plugin's code into an error, so that one plugin's fault never
// takes down the hub or another game.
func guard(run func() error) (err error) {
	defer func() {
		if p := recover(); p != nil {
			err = fmt.Errorf("panic: %v\n%s", p, debug.Stack())
		}
	}()
	return run()
}

func (g Game) fail(w http.ResponseWriter, what string, err error) {
	if re, ok := errors.AsType[*replyError](err); ok {
		body, _ := json.Marshal(re.body)
		writeJSON(w, re.status, append(body, '\n'))
		return
	}
	log.Printf("%s: %s: %v", g.ID, what, err)
	writeJSON(w, http.StatusInternalServerError, []byte(`{"error":"the game plugin failed"}`+"\n"))
}

func writeJSON(w http.ResponseWriter, status int, body []byte) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	w.Write(body)
}

func (g Game) validateServing(reader Reader) error {
	state := g.StateFiles
	if !reflect.ValueOf(state).IsZero() {
		if problem := plainPathProblem(state.Dir); problem != "" {
			return fmt.Errorf("game %q: state files folder %q %s", g.ID, state.Dir, problem)
		}
	}
	if state.Tiles != "" {
		if problem := plainPathProblem(state.Tiles); problem != "" {
			return fmt.Errorf("game %q: state files tiles %q %s", g.ID, state.Tiles, problem)
		}
		if reader.Tiles != nil {
			return fmt.Errorf("game %q: sets tiles in both its state files and its reader", g.ID)
		}
	}
	for name, doc := range state.Documents {
		if problem := nameProblem(name); problem != "" {
			return fmt.Errorf("game %q: state file name %q %s", g.ID, name, problem)
		}
		if problem := plainPathProblem(doc.File); problem != "" {
			return fmt.Errorf("game %q: state file %q %s", g.ID, doc.File, problem)
		}
		if !json.Valid([]byte(doc.Default)) {
			return fmt.Errorf("game %q: state file %q has a default that is not JSON", g.ID, doc.File)
		}
	}
	for name, read := range reader.Documents {
		problem := nameProblem(name)
		if _, ok := state.Documents[name]; problem == "" && ok {
			problem = "is also a state file's"
		}
		if problem == "" && read == nil {
			problem = "has no Read"
		}
		if problem != "" {
			return fmt.Errorf("game %q: reader document name %q %s", g.ID, name, problem)
		}
	}
	return nil
}

func nameProblem(name string) string {
	switch {
	case name == "" || strings.Trim(name, "abcdefghijklmnopqrstuvwxyz0123456789-") != "":
		return "is not lowercase letters, digits and hyphens"
	case name == "events" || name == "tiles":
		return "is taken by core"
	}
	return ""
}
