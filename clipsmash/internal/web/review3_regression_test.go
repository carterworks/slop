package web

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"testing"
	"time"

	"clipsmash/internal/config"
	"clipsmash/internal/ingest"
	"clipsmash/internal/jobs"
	"clipsmash/internal/playback"
	"clipsmash/internal/scan"
	"clipsmash/internal/search"
	"clipsmash/internal/store"
)

func waitUntil(t *testing.T, what string, fn func() bool) {
	t.Helper()
	deadline := time.Now().Add(15 * time.Second)
	for time.Now().Before(deadline) {
		if fn() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", what)
}

// TestMediaChangeDuringPrepareThroughHTTPWorkers is the G2 regression through
// real HTTP handlers, persistent scan/ingest/prepare workers, SQLite and
// FFmpeg: a remux whose media is replaced while the output is already written
// must not publish the obsolete generation as ready. Publication fails, the
// output is removed, the job retries, and the current generation completes.
func TestMediaChangeDuringPrepareThroughHTTPWorkers(t *testing.T) {
	ffmpeg, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip(err)
	}
	if _, err := exec.LookPath("ffprobe"); err != nil {
		t.Skip(err)
	}
	ctx := context.Background()
	root, data, gateDir := t.TempDir(), t.TempDir(), t.TempDir()
	media := filepath.Join(root, "Movie.mkv")
	generate := func(path, color string) {
		t.Helper()
		out, err := exec.Command(ffmpeg, "-y", "-v", "error", "-f", "lavfi", "-i", "color=c="+color+":size=64x64:duration=0.4", "-c:v", "libx264", path).CombinedOutput()
		if err != nil {
			t.Fatalf("generate: %v %s", err, out)
		}
	}
	generate(media, "red")
	replacement := filepath.Join(gateDir, "replacement.mkv")
	generate(replacement, "blue")
	// Ensure different fingerprints even on a coarse timestamp filesystem.
	if err := os.Chtimes(replacement, time.Now(), time.Now().Add(time.Second)); err != nil {
		t.Fatal(err)
	}
	st, err := store.Open(filepath.Join(data, "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	cfg := config.Default()
	cfg.DataDir = data
	cfg.Roots = []config.Root{{Path: root, Kind: "movie"}}
	cfg.ScanOnStart = false
	cfg.RetryBackoffSeconds = 1
	scanner := scan.New(st, cfg, nil)
	if _, err := scanner.Run(ctx, "initial"); err != nil {
		t.Fatal(err)
	}
	ing := ingest.New(st, cfg, nil)
	initial, err := st.ClaimJob(ctx, []string{"ingest"})
	if err != nil || initial == nil {
		t.Fatalf("claim initial: %v", err)
	}
	if _, err := ing.Run(ctx, *initial.FileID, initial.Force); err != nil {
		t.Fatal(err)
	}
	if err := st.CompleteJob(ctx, initial.ID, "initial"); err != nil {
		t.Fatal(err)
	}
	id := *initial.FileID
	oldFile, _ := st.GetFile(ctx, id)

	fifo, reached := filepath.Join(gateDir, "release"), filepath.Join(gateDir, "reached")
	if err := syscall.Mkfifo(fifo, 0600); err != nil {
		t.Fatal(err)
	}
	gate, err := os.OpenFile(fifo, os.O_RDWR, 0600)
	if err != nil {
		t.Fatal(err)
	}
	defer gate.Close()
	wrapper := filepath.Join(gateDir, "ffmpeg-gated")
	// All interpolated paths are generated fixture paths and shell-quoted.
	quote := func(s string) string { return "'" + strings.ReplaceAll(s, "'", "'\\''") + "'" }
	script := "#!/bin/sh\n" + quote(ffmpeg) + " \"$@\" || exit $?\n: > " + quote(reached) + "\nIFS= read -r release < " + quote(fifo) + "\n"
	if err := os.WriteFile(wrapper, []byte(script), 0700); err != nil {
		t.Fatal(err)
	}
	cfg.FFmpegPath = wrapper
	svc := playback.NewService(st, cfg, nil)
	runner := jobs.New(st, cfg, nil, scanner, ing, svc)
	server, err := New(st, cfg, search.New(st, search.Config{NearSpanTokens: 30, MaxQueryTokens: 30, MaxGapMS: 3000}), svc, runner, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := runner.Start(ctx); err != nil {
		t.Fatal(err)
	}
	defer runner.Stop()
	h := server.Handler()
	post := func(target string, values url.Values) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, target, strings.NewReader(values.Encode()))
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code != 200 {
			t.Fatalf("POST %s: %d %s", target, rec.Code, rec.Body.String())
		}
		return rec
	}
	response := post("/api/playback/prepare", url.Values{"file": {urlInt(id)}, "profile": {"chromium"}})
	var prepared struct {
		JobID int64 `json:"job_id"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &prepared); err != nil {
		t.Fatal(err)
	}
	waitUntil(t, "ffmpeg completed output", func() bool {
		_, err := os.Stat(reached)
		return err == nil
	})
	if err := os.Rename(replacement, media); err != nil {
		t.Fatal(err)
	}
	post("/api/scan", url.Values{})
	waitUntil(t, "replacement ingested by worker", func() bool {
		f, e := st.GetFile(ctx, id)
		if e != nil {
			return false
		}
		j, e := st.GetJob(ctx, initial.ID)
		return e == nil && j.State == "done" && f.MtimeNS != oldFile.MtimeNS && f.IndexMtimeNS == f.MtimeNS
	})
	a, err := st.GetArtifact(ctx, store.ArtifactKey{FileID: id, Profile: "chromium", AudioIndex: -1})
	if err != nil {
		t.Fatal(err)
	}
	if a.State != "running" || a.InputMtimeNS != oldFile.MtimeNS {
		t.Fatalf("fixture expected preserved old running generation: %+v", a)
	}
	// While the obsolete attempt settles, a done job must never coexist with
	// an old-generation artifact row: publication is generation-checked. The
	// gating wrapper blocks each ffmpeg invocation on the fifo; every retry
	// runs it again, so each poll keeps releasing the gate.
	if _, err := gate.WriteString("release\n"); err != nil {
		t.Fatal(err)
	}
	var sawDoneWithOldInput bool
	waitUntil(t, "retry completes current generation", func() bool {
		_, _ = gate.WriteString("release\n")
		jl, e := st.ListJobs(ctx, nil, 50)
		if e != nil {
			return false
		}
		al, e := st.ListArtifactsByFile(ctx, id)
		if e != nil {
			return false
		}
		for _, j := range jl {
			for _, ar := range al {
				if j.State == "done" && ar.InputMtimeNS == oldFile.MtimeNS && ar.State == "ready" {
					sawDoneWithOldInput = true
				}
			}
		}
		f, e := st.GetFile(ctx, id)
		if e != nil {
			return false
		}
		ar, e := st.GetArtifact(ctx, store.ArtifactKey{FileID: id, Profile: "chromium", AudioIndex: -1})
		if e != nil {
			return false
		}
		return ar.State == "ready" && ar.InputMtimeNS == f.MtimeNS
	})
	if sawDoneWithOldInput {
		t.Error("a job was done while an obsolete-generation artifact row was ready")
	}
	a, err = st.GetArtifact(ctx, store.ArtifactKey{FileID: id, Profile: "chromium", AudioIndex: -1})
	if err != nil {
		t.Fatal(err)
	}
	if a.State != "ready" {
		t.Fatalf("current generation was not published after retry: %+v", a)
	}
	jl, err := st.ListJobs(ctx, nil, 50)
	if err != nil {
		t.Fatal(err)
	}
	final := ""
	for _, j := range jl {
		if j.Kind == "prepare" {
			final = j.State
		}
	}
	if final != "done" {
		t.Fatalf("prepare job did not finish after retry: %s", final)
	}
	status := get(t, h, "/api/playback/status?file="+urlInt(id)+"&profile=chromium")
	var stp struct {
		Ready       bool   `json:"ready"`
		URL         string `json:"media_url"`
		PlaybackURL string `json:"playback_url"`
	}
	if err := json.Unmarshal(status.Body.Bytes(), &stp); err != nil {
		t.Fatal(err)
	}
	if !stp.Ready {
		t.Fatalf("status not ready after retry: %s", status.Body.String())
	}
	src := stp.URL
	if src == "" {
		src = stp.PlaybackURL
	}
	if src == "" {
		t.Fatalf("status produced no playable URL: %s", status.Body.String())
	}
	mediaResp := get(t, h, src)
	if mediaResp.Code != http.StatusOK {
		t.Errorf("current artifact not deliverable after retry: %d", mediaResp.Code)
	}
}

// TestExplicitProfileSurvivesSearchToPlayer is the G3 regression: an explicit
// profile override must survive search → watch navigation and be used by the
// watch page's own player requests instead of being re-detected.
func TestExplicitProfileSurvivesSearchToPlayer(t *testing.T) {
	srv, st, id := testServer(t)
	if err := st.ApplyProbe(context.Background(), id, store.ProbeUpdate{Container: "matroska", Streams: []store.Stream{{Index: 0, CodecType: "video", CodecName: "vp9"}}}); err != nil {
		t.Fatal(err)
	}
	h := srv.Handler()
	api := get(t, h, "/api/search?q=bad&profile=safari")
	var payload struct {
		Results []struct {
			Profile string `json:"playback_profile"`
			Mode    string `json:"playback_mode"`
			Watch   string `json:"watch_url"`
		} `json:"results"`
	}
	if err := json.Unmarshal(api.Body.Bytes(), &payload); err != nil {
		t.Fatal(err)
	}
	if len(payload.Results) != 1 {
		t.Fatal(api.Body.String())
	}
	r := payload.Results[0]
	if r.Profile != "safari" || r.Mode != "unsupported" {
		t.Fatalf("search disclosure: %+v", r)
	}
	watch := get(t, h, r.Watch)
	t.Logf("search=%s/%s watch_url=%s resulting watch remux=%v", r.Profile, r.Mode, r.Watch, strings.Contains(watch.Body.String(), "Delivery: remux"))
	if !strings.Contains(r.Watch, "profile=safari") {
		t.Error("API watch link loses explicitly requested Safari profile")
	}
	if strings.Contains(watch.Body.String(), "data-profile=\"safari\"") == false {
		t.Error("following the linked watch URL does not carry the requested Safari profile to the player")
	}
	direct := get(t, h, fmt.Sprintf("/watch?file=%d&profile=safari", id))
	if !strings.Contains(direct.Body.String(), `data-profile="safari"`) {
		t.Error("watch page does not carry resolved Safari profile to player; app.js would detect independently")
	}
	chromiumPage := get(t, h, fmt.Sprintf("/watch?file=%d", id))
	if !strings.Contains(chromiumPage.Body.String(), `data-profile="chromium"`) {
		t.Error("watch page without an override does not carry its resolved Chromium profile to the player")
	}
	page := get(t, h, "/search?q=bad&profile=safari")
	if !strings.Contains(page.Body.String(), "profile=safari") {
		t.Error("HTML search watch link discards requested profile")
	}
	// Page forward through a one-result page to prove pagination builders
	// carry the explicit profile too.
	srv.cfg.SearchPageSize = 1
	next := get(t, h, "/search?q=bad&profile=safari&page=0")
	if !strings.Contains(next.Body.String(), "profile=safari") ||
		!strings.Contains(next.Body.String(), "Older") {
		t.Error("HTML search forward pagination link discards requested profile")
	}
}
