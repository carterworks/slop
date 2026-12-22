package core_test

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"gbsp/core"
)

func outsideProgram(t *testing.T, release <-chan struct{}) string {
	t.Helper()
	mux := http.NewServeMux()
	mux.HandleFunc("GET /{$}", func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, "outside home")
	})
	mux.HandleFunc("GET /echo", func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, r.URL.RequestURI())
	})
	mux.HandleFunc("GET /events", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		io.WriteString(w, "data: one\n\n")
		http.NewResponseController(w).Flush()
		select {
		case <-release:
			io.WriteString(w, "data: two\n\n")
		case <-r.Context().Done():
		}
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv.Listener.Addr().String()
}

func hubWithOutside(t *testing.T, address string) string {
	t.Helper()
	hub := core.Hub{
		Games:   []core.Game{testGame()},
		Outside: []core.Outside{{ID: "outside-game", Name: "Outside <Game>", Address: address}},
	}
	srv := httptest.NewServer(handler(t, hub))
	t.Cleanup(srv.Close)
	return srv.URL
}

func TestOutsidePluginIsListedBesideTheGames(t *testing.T) {
	_, body := fetch(t, hubWithOutside(t, outsideProgram(t, nil))+"/")
	for _, want := range []string{`href="/test-game/"`, `href="/outside-game/"`, "Outside &lt;Game&gt;"} {
		if !strings.Contains(body, want) {
			t.Fatalf("home page lacks %s:\n%s", want, body)
		}
	}
}

func TestOutsidePluginServesFromItsOwnRoot(t *testing.T) {
	hub := hubWithOutside(t, outsideProgram(t, nil))
	if _, body := fetch(t, hub+"/outside-game/"); body != "outside home" {
		t.Fatalf("root: %q", body)
	}
	if _, body := fetch(t, hub+"/outside-game/echo?a=1"); body != "/echo?a=1" {
		t.Fatalf("program saw %q", body)
	}
}

func TestOutsideEventStreamIsNotBuffered(t *testing.T) {
	release := make(chan struct{})
	client := http.Client{Timeout: 5 * time.Second}
	res, err := client.Get(hubWithOutside(t, outsideProgram(t, release)) + "/outside-game/events")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	lines := bufio.NewScanner(res.Body)
	for _, want := range []string{"data: one", "", "data: two"} {
		if want == "data: two" {
			close(release)
		}
		if !lines.Scan() || lines.Text() != want {
			t.Fatalf("want %q, got %q (%v)", want, lines.Text(), lines.Err())
		}
	}
}

func TestOutsidePluginNotRunningIsABadGatewayPage(t *testing.T) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	address := listener.Addr().String()
	listener.Close()
	status, body := fetch(t, hubWithOutside(t, address)+"/outside-game/")
	if status != http.StatusBadGateway || !strings.Contains(body, "Outside &lt;Game&gt;") || !strings.Contains(body, address) {
		t.Fatalf("got %d:\n%s", status, body)
	}
}

func TestBadOutsideIDIsAnError(t *testing.T) {
	for _, id := range []string{"test-game", "", "a/b", "{x}"} {
		hub := core.Hub{Games: []core.Game{testGame()}, Outside: []core.Outside{{ID: id, Name: "x", Address: "127.0.0.1:1"}}}
		if _, err := hub.Handler(); err == nil || !strings.Contains(err.Error(), fmt.Sprintf("%q", id)) {
			t.Errorf("id %q: err %v", id, err)
		}
	}
}

func TestBadOutsideAddressFailsToLoad(t *testing.T) {
	for _, address := range []string{"http://127.0.0.1:9201", "", "127.0.0.1:9201/sub", ":9201", "127.0.0.1", "127.0.0.1:http"} {
		path := filepath.Join(t.TempDir(), "config.json")
		write(t, path, fmt.Sprintf(`{"outside": [{"id": "plug", "name": "Plug", "address": %q}]}`, address))
		_, err := core.LoadConfig(path)
		if err == nil || !strings.Contains(err.Error(), `"plug"`) || !strings.Contains(err.Error(), fmt.Sprintf("%q", address)) {
			t.Errorf("address %q: err %v", address, err)
		}
	}
}

func TestGoodOutsideAddressLoads(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.json")
	write(t, path, `{"outside": [{"id": "plug", "name": "Plug", "address": "localhost:9201"}]}`)
	cfg, err := core.LoadConfig(path)
	if err != nil || len(cfg.Outside) != 1 || cfg.Outside[0].Address != "localhost:9201" {
		t.Fatalf("%+v %v", cfg, err)
	}
}

type logLines struct {
	mu  sync.Mutex
	buf strings.Builder
}

func (l *logLines) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.Write(p)
}

func (l *logLines) count() int {
	l.mu.Lock()
	defer l.mu.Unlock()
	return strings.Count(l.buf.String(), "outside-game:")
}

func captureLog(t *testing.T) *logLines {
	t.Helper()
	lines := &logLines{}
	log.SetOutput(lines)
	t.Cleanup(func() { log.SetOutput(os.Stderr) })
	return lines
}

func freeAddress(t *testing.T) string {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer listener.Close()
	return listener.Addr().String()
}

func TestOutsideProgramDownIsLoggedOnceUntilItReturns(t *testing.T) {
	lines := captureLog(t)
	address := freeAddress(t)
	hub := hubWithOutside(t, address)
	for range 3 {
		if status, _ := fetch(t, hub+"/outside-game/"); status != http.StatusBadGateway {
			t.Fatalf("status %d", status)
		}
	}
	if n := lines.count(); n != 1 {
		t.Fatalf("%d log lines while down, want 1", n)
	}

	listener, err := net.Listen("tcp", address)
	if err != nil {
		t.Fatal(err)
	}
	up := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, "back") }))
	up.Listener.Close()
	up.Listener = listener
	up.Start()
	if _, body := fetch(t, hub+"/outside-game/"); body != "back" {
		t.Fatalf("after return: %q", body)
	}
	up.Close()
	fetch(t, hub+"/outside-game/")
	if n := lines.count(); n != 2 {
		t.Fatalf("%d log lines after going down again, want 2", n)
	}
}

func TestCancelledRequestIsNeitherLoggedNorAnswered(t *testing.T) {
	lines := captureLog(t)
	h := handler(t, core.Hub{Outside: []core.Outside{{ID: "outside-game", Name: "x", Address: freeAddress(t)}}})
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequestWithContext(ctx, "GET", "/outside-game/", nil))
	if lines.count() != 0 || rec.Body.Len() != 0 {
		t.Fatalf("logged %d lines, wrote %q", lines.count(), rec.Body.String())
	}
}

func TestOutsideProgramThatHangsUpIsNotReportedAsNotRunning(t *testing.T) {
	captureLog(t)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, _, _ := w.(http.Hijacker).Hijack()
		conn.Close()
	}))
	t.Cleanup(srv.Close)
	status, body := fetch(t, hubWithOutside(t, srv.Listener.Addr().String())+"/outside-game/")
	if status != http.StatusBadGateway || strings.Contains(body, "Start it") {
		t.Fatalf("got %d:\n%s", status, body)
	}
}

func TestOutsideProgramThatNeverAnswersIsAGatewayTimeout(t *testing.T) {
	captureLog(t)
	core.SetOutsideResponseHeaderTimeout(t, 100*time.Millisecond)
	stuck := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { <-stuck }))
	t.Cleanup(srv.Close)
	t.Cleanup(func() { close(stuck) })
	client := http.Client{Timeout: 5 * time.Second}
	res, err := client.Get(hubWithOutside(t, srv.Listener.Addr().String()) + "/outside-game/")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	if res.StatusCode != http.StatusGatewayTimeout || !strings.Contains(string(body), "did not answer in time") {
		t.Fatalf("got %d:\n%s", res.StatusCode, body)
	}
}

func TestOutsideEventStreamOutlivesTheResponseHeaderTimeout(t *testing.T) {
	core.SetOutsideResponseHeaderTimeout(t, 100*time.Millisecond)
	release := make(chan struct{})
	client := http.Client{Timeout: 5 * time.Second}
	res, err := client.Get(hubWithOutside(t, outsideProgram(t, release)) + "/outside-game/events")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	lines := bufio.NewScanner(res.Body)
	lines.Scan()
	time.Sleep(300 * time.Millisecond)
	close(release)
	lines.Scan()
	lines.Scan()
	if lines.Text() != "data: two" {
		t.Fatalf("got %q (%v)", lines.Text(), lines.Err())
	}
}

func TestOutsidePluginRedirectsAndCookiesStayUnderItsPrefix(t *testing.T) {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /redir", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/redir-target", http.StatusFound)
	})
	mux.HandleFunc("GET /redir-target", func(w http.ResponseWriter, r *http.Request) {
		io.WriteString(w, "target; prefix "+r.Header.Get("X-Forwarded-Prefix"))
	})
	mux.HandleFunc("GET /elsewhere", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "http://other.example/x", http.StatusFound)
	})
	mux.HandleFunc("GET /hub", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "http://"+r.Header.Get("X-Forwarded-Host")+r.Header.Get("X-Forwarded-Prefix")+"/x", http.StatusFound)
	})
	mux.HandleFunc("GET /relative", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Location", "sub/page")
		w.WriteHeader(http.StatusFound)
	})
	mux.HandleFunc("GET /cookies", func(w http.ResponseWriter, r *http.Request) {
		http.SetCookie(w, &http.Cookie{Name: "root", Value: "1", Path: "/"})
		http.SetCookie(w, &http.Cookie{Name: "deep", Value: "1", Path: "/sub", HttpOnly: true})
		http.SetCookie(w, &http.Cookie{Name: "bare", Value: "1"})
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	hub := hubWithOutside(t, srv.Listener.Addr().String())
	noFollow := http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}

	if _, body := fetch(t, hub+"/outside-game/redir"); body != "target; prefix /outside-game" {
		t.Fatalf("followed redirect landed on %q", body)
	}
	for path, want := range map[string]string{
		"/outside-game/elsewhere": "http://other.example/x",
		"/outside-game/hub":       hub + "/outside-game/x",
		"/outside-game/relative":  "sub/page",
	} {
		res, err := noFollow.Get(hub + path)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if got := res.Header.Get("Location"); got != want {
			t.Errorf("%s: Location %q, want %q", path, got, want)
		}
	}

	res, err := noFollow.Get(hub + "/outside-game/cookies")
	if err != nil {
		t.Fatal(err)
	}
	res.Body.Close()
	paths := map[string]string{}
	for _, c := range res.Cookies() {
		paths[c.Name] = c.Path
		if c.Name == "deep" && !c.HttpOnly {
			t.Error("deep cookie lost HttpOnly")
		}
	}
	want := map[string]string{"root": "/outside-game/", "deep": "/outside-game/sub", "bare": ""}
	if fmt.Sprint(paths) != fmt.Sprint(want) {
		t.Fatalf("cookie paths %v, want %v", paths, want)
	}
}

// Only a request that reads may reach a game plugin that runs as its own program: the hub has no
// sign-in, and anyone on the network can reach it (CONTRIBUTING rule 1).
func TestOutsidePluginIsForwardedOnlyWhatReads(t *testing.T) {
	var mu sync.Mutex
	var seen []string
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		seen = append(seen, r.Method)
		mu.Unlock()
	}))
	t.Cleanup(srv.Close)
	hub := hubWithOutside(t, srv.Listener.Addr().String())
	answer := func(method, path string) (int, string) {
		req, err := http.NewRequest(method, hub+path, strings.NewReader("{}"))
		if err != nil {
			t.Fatal(err)
		}
		res, err := http.DefaultClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		return res.StatusCode, res.Header.Get("Allow")
	}
	builtInStatus, builtInAllow := answer("POST", "/test-game/state")
	for _, method := range []string{"POST", "PUT", "PATCH", "DELETE", "OPTIONS"} {
		if status, allow := answer(method, "/outside-game/anything"); status != builtInStatus || allow != builtInAllow {
			t.Errorf("%s: %d, Allow %q; a built-in game answers %d, Allow %q", method, status, allow, builtInStatus, builtInAllow)
		}
	}
	for _, method := range []string{"GET", "HEAD"} {
		if status, _ := answer(method, "/outside-game/anything"); status != http.StatusOK {
			t.Errorf("%s: %d", method, status)
		}
	}
	if fmt.Sprint(seen) != "[GET HEAD]" {
		t.Fatalf("the program was sent %v, want only [GET HEAD]", seen)
	}
}
