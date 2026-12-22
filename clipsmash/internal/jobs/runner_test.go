package jobs

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
	"time"

	"clipsmash/internal/config"
	"clipsmash/internal/ingest"
	"clipsmash/internal/playback"
	"clipsmash/internal/scan"
	"clipsmash/internal/search"
	"clipsmash/internal/store"
)

func TestRunnerProcessesScanAndIngestEndToEnd(t *testing.T) {
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not available")
	}
	if _, err := exec.LookPath("ffprobe"); err != nil {
		t.Skip("ffprobe not available")
	}
	root := t.TempDir()
	media := filepath.Join(root, "Movie (2020)", "Movie (2020).mp4")
	if err := os.MkdirAll(filepath.Dir(media), 0o755); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command("ffmpeg", "-y", "-loglevel", "error",
		"-f", "lavfi", "-i", "testsrc=duration=3:size=160x120:rate=10",
		"-f", "lavfi", "-i", "sine=frequency=440:duration=3",
		"-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
		"-c:a", "aac", "-shortest", media)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("ffmpeg: %v\n%s", err, out)
	}
	sidecar := filepath.Join(filepath.Dir(media), "Movie (2020).en.srt")
	if err := os.WriteFile(sidecar, []byte("1\n00:00:01,000 --> 00:00:02,500\nI have a bad feeling about this.\n"), 0o644); err != nil {
		t.Fatal(err)
	}

	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	cfg := config.Default()
	cfg.DataDir = t.TempDir()
	cfg.Roots = []config.Root{{Path: root, Kind: "movie"}}
	cfg.ScanConcurrency = 2

	scanner := scan.New(st, cfg, nil)
	ingester := ingest.New(st, cfg, nil)
	playbackSvc := playback.NewService(st, cfg, nil)
	runner := New(st, cfg, nil, scanner, ingester, playbackSvc)

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	if err := runner.Start(ctx); err != nil {
		t.Fatal(err)
	}
	defer runner.Stop()

	deadline := time.Now().Add(60 * time.Second)
	var fileID int64
	for time.Now().Before(deadline) {
		file, err := st.FileByPath(ctx, media)
		if err == nil {
			fileID = file.ID
			sel, selErr := st.GetSelection(ctx, file.ID)
			if selErr == nil && sel.SourceID != nil {
				break
			}
		}
		time.Sleep(200 * time.Millisecond)
	}
	if fileID == 0 {
		t.Fatal("file was never catalogued")
	}

	// Wait until the selected source is indexed, then search it.
	deadline = time.Now().Add(60 * time.Second)
	indexed := false
	for time.Now().Before(deadline) {
		sel, _ := st.GetSelection(ctx, fileID)
		if sel.SourceID != nil {
			src, err := st.GetSubtitleSource(ctx, *sel.SourceID)
			if err == nil && src.Status == "indexed" && src.CueCount > 0 {
				indexed = true
				break
			}
		}
		time.Sleep(200 * time.Millisecond)
	}
	if !indexed {
		logJobs(t, st)
		t.Fatal("ingest job never produced an indexed source")
	}

	svc := search.New(st, search.Config{NearSpanTokens: 30, MaxGapMS: 3000, MaxCandidates: 100, MaxQueryTokens: 60})
	results, err := svc.Search(ctx, `"bad feeling"`, 10, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(results) != 1 {
		logJobs(t, st)
		t.Fatalf("search results = %d, want 1", len(results))
	}
	if results[0].StartMS != 1000 {
		t.Fatalf("start = %d, want 1000", results[0].StartMS)
	}

	// The scan job should also be recorded as done.
	jobs, _ := st.ListJobs(ctx, []string{"done"}, 10)
	foundScan := false
	for _, j := range jobs {
		if j.Kind == "scan" {
			foundScan = true
		}
	}
	if !foundScan {
		t.Fatal("no completed scan job recorded")
	}
}

func TestEnqueuePrepareRequeuesAfterEviction(t *testing.T) {
	ctx := context.Background()
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	res, err := st.UpsertFile(ctx, store.FileUpsert{Root: "/media", Path: "/media/a.mkv", Kind: "movie", Size: 10, MtimeNS: 1})
	if err != nil {
		t.Fatal(err)
	}
	cfg := config.Default()
	cfg.DataDir = t.TempDir()
	runner := New(st, cfg, nil, nil, nil, nil)

	jid, err := runner.EnqueuePrepare(ctx, res.ID, "chromium", 1)
	if err != nil {
		t.Fatal(err)
	}
	job, err := st.ClaimJob(ctx, []string{"prepare"})
	if err != nil || job == nil {
		t.Fatalf("claim: %v", err)
	}
	if err := st.CompleteJob(ctx, jid, "ready"); err != nil {
		t.Fatal(err)
	}

	// Normal eviction removed the row entirely: requesting preparation again
	// must make the job runnable instead of reusing the completed job.
	if _, err := runner.EnqueuePrepare(ctx, res.ID, "chromium", 1); err != nil {
		t.Fatal(err)
	}
	job, err = st.GetJob(ctx, jid)
	if err != nil {
		t.Fatal(err)
	}
	if job.State != "pending" {
		t.Fatalf("job state after evicted request = %s, want pending", job.State)
	}

	// A ready artifact whose file exists is reused without re-running.
	p := filepath.Join(cfg.DataDir, "playback", "a.mp4")
	if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(p, []byte("artifact"), 0o644); err != nil {
		t.Fatal(err)
	}
	aid, err := st.UpsertArtifact(ctx, store.ArtifactKey{FileID: res.ID, Profile: "chromium", AudioIndex: 1}, p, 10, 1)
	if err != nil {
		t.Fatal(err)
	}
	if err := st.SetArtifactState(ctx, aid, "ready", "", 1, 8); err != nil {
		t.Fatal(err)
	}
	job, _ = st.ClaimJob(ctx, []string{"prepare"})
	if job == nil {
		t.Fatal("no pending job to complete")
	}
	if err := st.CompleteJob(ctx, job.ID, "ready"); err != nil {
		t.Fatal(err)
	}
	if _, err := runner.EnqueuePrepare(ctx, res.ID, "chromium", 1); err != nil {
		t.Fatal(err)
	}
	job, _ = st.GetJob(ctx, jid)
	if job.State != "done" {
		t.Fatalf("job re-run despite usable artifact: state = %s", job.State)
	}
}

func TestPrepareRetryKeepsProfileFromKey(t *testing.T) {
	ctx := context.Background()
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	res, err := st.UpsertFile(ctx, store.FileUpsert{Root: "/media", Path: "/media/a.mkv", Kind: "movie", Size: 10, MtimeNS: 1})
	if err != nil {
		t.Fatal(err)
	}
	if err := st.ApplyProbe(ctx, res.ID, store.ProbeUpdate{Container: "matroska", Streams: []store.Stream{
		{Index: 0, CodecType: "video", CodecName: "h264"},
		{Index: 1, CodecType: "audio", CodecName: "aac"},
	}}); err != nil {
		t.Fatal(err)
	}
	cfg := config.Default()
	cfg.DataDir = t.TempDir()
	cfg.FFmpegPath = "/does/not/exist"
	svc := playback.NewService(st, cfg, nil)
	runner := New(st, cfg, nil, nil, nil, svc)

	jid, err := runner.EnqueuePrepare(ctx, res.ID, "safari", 1)
	if err != nil {
		t.Fatal(err)
	}
	job, err := st.ClaimJob(ctx, []string{"prepare"})
	if err != nil || job == nil {
		t.Fatalf("claim: %v", err)
	}
	// The exact progress write Prepare performs after one second.
	if err := st.SetJobProgress(ctx, jid, 0.5, "remuxing"); err != nil {
		t.Fatal(err)
	}
	if err := st.RequeueJob(ctx, jid); err != nil {
		t.Fatal(err)
	}
	job, err = st.ClaimJob(ctx, []string{"prepare"})
	if err != nil || job == nil {
		t.Fatalf("re-claim: %v", err)
	}
	if err := runner.handlePrepare(ctx, job); err == nil {
		t.Fatal("prepare unexpectedly succeeded with a missing ffmpeg")
	}
	artifacts, err := st.ListArtifactsByFile(ctx, res.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(artifacts) != 1 || artifacts[0].Profile != "safari" {
		t.Fatalf("retry artifact = %+v, want one safari artifact", artifacts)
	}
}

func TestScheduledScanEnqueuePolicy(t *testing.T) {
	ctx := context.Background()
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	cfg := config.Default()
	cfg.Roots = []config.Root{{Path: "/media", Kind: "movie"}}
	cfg.ScanIntervalMinutes = 60
	runner := New(st, cfg, nil, nil, nil, nil)
	runner.ctx = ctx

	// No scan has ever run: the tick queues one.
	runner.tickScheduledScan()
	jobs, err := st.ListJobs(ctx, []string{"pending"}, 10)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, j := range jobs {
		if j.Kind == "scan" {
			found = true
		}
	}
	if !found {
		t.Fatal("scheduled tick did not enqueue a scan")
	}

	// With a scan active, no second scan is queued.
	runner.tickScheduledScan()
	jobs, _ = st.ListJobs(ctx, []string{"pending"}, 10)
	count := 0
	for _, j := range jobs {
		if j.Kind == "scan" {
			count++
		}
	}
	if count != 1 {
		t.Fatalf("scan jobs pending = %d, want 1", count)
	}

	// Complete the queued scan and record a fresh finish time: the tick must
	// not queue another scan before the interval elapses.
	job, err := st.ClaimJob(ctx, []string{"scan"})
	if err != nil || job == nil {
		t.Fatalf("claim scan: %v", err)
	}
	if err := st.CompleteJob(ctx, job.ID, "test"); err != nil {
		t.Fatal(err)
	}
	scanID, _ := st.StartScan(ctx, "scheduled", "/media")
	if err := st.FinishScan(ctx, scanID, "done", store.ScanStats{}); err != nil {
		t.Fatal(err)
	}
	runner.tickScheduledScan()
	active, err := st.HasActiveJob(ctx, "scan")
	if err != nil {
		t.Fatal(err)
	}
	if active {
		t.Fatal("tick queued a scan before the interval elapsed")
	}
}

func logJobs(t *testing.T, st *store.Store) {
	t.Helper()
	jobs, _ := st.ListJobs(context.Background(), nil, 50)
	for _, j := range jobs {
		t.Logf("job %d %s %s state=%s attempts=%d error=%q detail=%q", j.ID, j.Kind, j.Key, j.State, j.Attempts, j.Error, j.Detail)
	}
}
