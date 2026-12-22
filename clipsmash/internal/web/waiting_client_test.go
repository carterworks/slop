package web

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"sync/atomic"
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

// TestWaitingClientRecoversEvictedArtifact is the H1 regression: a waiting
// player must recover when a completed artifact's cache row is deleted by
// normal LRU eviction (file and row removed) between the initial prepare and
// the next status poll. Status then reports artifact state "none", which is
// neither "stale" nor "missing"; without recovery the player would poll to
// the 15-minute limit with zero further prepare requests. The scenario runs
// the real browser client code (static/app.js, unmodified, DOM stubbed, real
// fetch) through real HTTP, the persistent worker queue and FFmpeg.
//
// The client harness lives in testdata/waiting-client.cjs; the test skips
// with an explicit reason when Node.js is unavailable, and skips when
// FFmpeg/FFprobe cannot generate media.
func TestWaitingClientRecoversEvictedArtifact(t *testing.T) {
	ffmpeg, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip("ffmpeg unavailable: cannot generate media fixture")
	}
	if _, err := exec.LookPath("ffprobe"); err != nil {
		t.Skip("ffprobe unavailable: cannot probe media fixture")
	}
	if _, err := exec.LookPath("node"); err != nil {
		t.Skip("node unavailable: cannot execute the real app.js client harness")
	}

	ctx := context.Background()
	root, data := t.TempDir(), t.TempDir()
	media := filepath.Join(root, "Movie.mkv")
	out, err := exec.Command(ffmpeg, "-y", "-v", "error", "-f", "lavfi",
		"-i", "color=c=red:size=64x64:duration=0.4", "-c:v", "libx264", media).CombinedOutput()
	if err != nil {
		t.Fatalf("generate media fixture: %v %s", err, out)
	}
	srt := "1\n00:00:00,000 --> 00:00:00,400\nalpha beta\n"
	if err := os.WriteFile(filepath.Join(root, "Movie.en.srt"), []byte(srt), 0600); err != nil {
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
	scanner := scan.New(st, cfg, nil)
	if _, err := scanner.Run(ctx, "initial"); err != nil {
		t.Fatal(err)
	}
	ing := ingest.New(st, cfg, nil)
	job, err := st.ClaimJob(ctx, []string{"ingest"})
	if err != nil || job == nil {
		t.Fatalf("claim ingest job: %v (job=%v)", err, job)
	}
	id := *job.FileID
	if _, err := ing.Run(ctx, id, job.Force); err != nil {
		t.Fatal(err)
	}
	if err := st.CompleteJob(ctx, job.ID, "initial"); err != nil {
		t.Fatal(err)
	}

	svc := playback.NewService(st, cfg, nil)
	runner := jobs.New(st, cfg, nil, scanner, ing, svc)
	srv, err := New(st, cfg, search.New(st, search.Config{NearSpanTokens: 30, MaxQueryTokens: 30, MaxGapMS: 3000}), svc, runner, nil)
	if err != nil {
		t.Fatal(err)
	}
	if err := runner.Start(ctx); err != nil {
		t.Fatal(err)
	}
	defer runner.Stop()

	// The client's first wait-loop status poll is gated until the initial
	// preparation job has completed and its artifact is published. Then the
	// real Service.Evict runs with a reduced budget, deleting the artifact
	// file and row the way normal cache pressure does (the "none"
	// transition, not the stale/missing states covered elsewhere).
	var statuses atomic.Int32
	var evicted atomic.Bool
	h := srv.Handler()
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/api/playback/status" && r.URL.Query().Get("profile") == "safari" && statuses.Add(1) == 2 {
			evictReadyArtifact(t, ctx, st, svc, cfg, id, &evicted)
		}
		h.ServeHTTP(w, r)
	}))
	defer ts.Close()

	cmdCtx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	cmd := exec.CommandContext(cmdCtx, "node", filepath.Join("testdata", "waiting-client.cjs"), ts.URL, fmt.Sprint(id))
	output, err := cmd.CombinedOutput()
	t.Logf("real waiting client: %s", output)
	if !evicted.Load() {
		t.Error("eviction fixture did not delete the ready artifact as the scenario requires")
	}
	if err != nil {
		t.Fatalf("waiting client did not recover from row-deleting eviction: %v", err)
	}
}

// evictReadyArtifact is the scenario's eviction control: it waits for the
// prepare job over the given key to be done and usable, then exercises the
// ordinary Service.Evict LRU routine with a budget of one byte so the ready
// artifact's file and row are deterministically deleted. The preparation
// service keeps its normal budget, so the recovery preparation can fit.
func evictReadyArtifact(t *testing.T, ctx context.Context, st *store.Store, svc *playback.Service, cfg config.Config, id int64, evicted *atomic.Bool) {
	t.Helper()
	deadline := time.Now().Add(15 * time.Second)
	for time.Now().Before(deadline) {
		j, e := st.JobByKey(ctx, "prepare", fmt.Sprintf("playback:%d:safari:-1", id))
		if e == nil && j.State == "done" && func() bool {
			_, ok := svc.CurrentArtifact(ctx, id, "safari", -1)
			return ok
		}() {
			break
		}
		time.Sleep(10 * time.Millisecond)
	}
	artifact, ok := svc.CurrentArtifact(ctx, id, "safari", -1)
	if !ok {
		return
	}
	evictionCfg := cfg
	evictionCfg.CacheMaxBytes = 1
	if err := playback.NewService(st, evictionCfg, nil).Evict(ctx); err != nil {
		t.Logf("fixture eviction error: %v", err)
		return
	}
	if _, err := os.Stat(artifact.Path); os.IsNotExist(err) {
		evicted.Store(true)
	}
}
