package jobs

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"testing"

	"clipsmash/internal/config"
	"clipsmash/internal/ingest"
	"clipsmash/internal/playback"
	"clipsmash/internal/probe"
	"clipsmash/internal/scan"
	"clipsmash/internal/search"
	"clipsmash/internal/store"
)

func requireFFmpegJobs(t *testing.T) {
	t.Helper()
	if _, err := exec.LookPath("ffmpeg"); err != nil {
		t.Skip("ffmpeg not available")
	}
	if _, err := exec.LookPath("ffprobe"); err != nil {
		t.Skip("ffprobe not available")
	}
}

func generateMedia(t *testing.T, path string) {
	t.Helper()
	args := []string{"-y", "-loglevel", "error",
		"-f", "lavfi", "-i", "testsrc=duration=2:size=64x64:rate=10",
		"-f", "lavfi", "-i", "sine=frequency=440:duration=2",
		"-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
		"-c:a", "aac", "-shortest", path}
	if out, err := exec.Command("ffmpeg", args...).CombinedOutput(); err != nil {
		t.Fatalf("ffmpeg: %v\n%s", err, out)
	}
}

func catalogProbed(t *testing.T, st *store.Store, path string) int64 {
	t.Helper()
	ctx := context.Background()
	res, err := st.UpsertFile(ctx, store.FileUpsert{
		Root: "/media", Kind: "movie", RelPath: filepath.Base(path), Path: path,
		Size: 1, MtimeNS: 1, Title: "Test", Year: 2020, ScanID: 1,
	})
	if err != nil {
		t.Fatal(err)
	}
	pr, err := probe.Probe(ctx, "ffprobe", path)
	if err != nil {
		t.Fatal(err)
	}
	streams := make([]store.Stream, 0, len(pr.Streams))
	for _, s := range pr.Streams {
		streams = append(streams, store.Stream{
			FileID: res.ID, Index: s.Index, CodecType: s.CodecType, CodecName: s.CodecName,
			Language: s.Language, Title: s.Title, IsDefault: s.IsDefault,
			IsForced: s.IsForced, IsCommentary: s.IsCommentary, Channels: s.Channels,
			Width: s.Width, Height: s.Height,
		})
	}
	if err := st.ApplyProbe(ctx, res.ID, store.ProbeUpdate{
		DurationMS: pr.DurationMS, Container: playback.NormalizeContainer(pr.FormatName), Streams: streams,
	}); err != nil {
		t.Fatal(err)
	}
	return res.ID
}

// TestPrepareReenqueueAfterConfigChangeReprepares is the F3 regression through
// the queue worker: a completed prepare job whose artifact was built under a
// previous audio configuration must be reset to pending and rebuilt at the new
// deterministic path.
func TestPrepareReenqueueAfterConfigChangeReprepares(t *testing.T) {
	requireFFmpegJobs(t)
	ctx := context.Background()
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	path := filepath.Join(t.TempDir(), "Movie.mkv")
	generateMedia(t, path)
	id := catalogProbed(t, st, path)

	cfg := config.Default()
	cfg.DataDir = t.TempDir()
	svc := playback.NewService(st, cfg, nil)
	runner := New(st, cfg, nil, nil, nil, svc)
	plan, _, err := svc.Plan(ctx, id, "chromium")
	if err != nil {
		t.Fatal(err)
	}
	if plan.Mode != "remux" {
		t.Fatalf("plan mode = %s, want remux", plan.Mode)
	}
	jid, err := runner.EnqueuePrepare(ctx, id, "chromium", plan.AudioIndex)
	if err != nil {
		t.Fatal(err)
	}
	job, err := st.ClaimJob(ctx, []string{"prepare"})
	if err != nil || job == nil {
		t.Fatalf("claim: %v", err)
	}
	if err := runner.handlePrepare(ctx, job); err != nil {
		t.Fatalf("prepare: %v", err)
	}
	if err := st.CompleteJob(ctx, job.ID, job.Detail); err != nil {
		t.Fatal(err)
	}
	first, err := st.GetArtifact(ctx, store.ArtifactKey{FileID: id, Profile: "chromium", AudioIndex: plan.AudioIndex})
	if err != nil || first.State != "ready" {
		t.Fatalf("first artifact = %+v err=%v", first, err)
	}

	// Output configuration changes: the old artifact is no longer current even
	// though the job says done.
	cfg2 := cfg
	cfg2.AudioBitrate = "64k"
	svc2 := playback.NewService(st, cfg2, nil)
	runner2 := New(st, cfg2, nil, nil, nil, svc2)
	if _, ok := svc2.CurrentArtifact(ctx, id, "chromium", plan.AudioIndex); ok {
		t.Fatal("old-config artifact reported current")
	}
	if _, err := runner2.EnqueuePrepare(ctx, id, "chromium", plan.AudioIndex); err != nil {
		t.Fatal(err)
	}
	persisted, err := st.GetJob(ctx, jid)
	if err != nil {
		t.Fatal(err)
	}
	if persisted.State != "pending" {
		t.Fatalf("job state after config change = %s, want pending", persisted.State)
	}

	job, err = st.ClaimJob(ctx, []string{"prepare"})
	if err != nil || job == nil {
		t.Fatalf("re-claim: %v", err)
	}
	if err := runner2.handlePrepare(ctx, job); err != nil {
		t.Fatalf("re-prepare: %v", err)
	}
	if err := st.CompleteJob(ctx, job.ID, job.Detail); err != nil {
		t.Fatal(err)
	}
	second, err := st.GetArtifact(ctx, store.ArtifactKey{FileID: id, Profile: "chromium", AudioIndex: plan.AudioIndex})
	if err != nil || second.State != "ready" {
		t.Fatalf("second artifact = %+v err=%v", second, err)
	}
	if second.Path == first.Path {
		t.Fatalf("artifact path did not change with output configuration: %s", second.Path)
	}
	if _, ok := svc2.CurrentArtifact(ctx, id, "chromium", plan.AudioIndex); !ok {
		t.Fatal("rebuilt artifact is not current")
	}
}

// TestPendingForceSurvivesScanThroughQueue is the F4 regression through the
// scan and ingest handlers.
func TestPendingForceSurvivesScanThroughQueue(t *testing.T) {
	requireFFmpegJobs(t)
	ctx := context.Background()
	root := t.TempDir()
	media := filepath.Join(root, "Movie.mp4")
	generateMedia(t, media)
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	cfg := config.Default()
	cfg.DataDir = t.TempDir()
	cfg.Roots = []config.Root{{Path: root, Kind: "movie"}}
	sc := scan.New(st, cfg, nil)
	ing := ingest.New(st, cfg, nil)
	r := New(st, cfg, nil, sc, ing, nil)

	sidecar := filepath.Join(root, "Movie.en.srt")
	write := func(word string) {
		if err := os.WriteFile(sidecar, []byte("1\n00:00:00,000 --> 00:00:01,000\n"+word+"\n"), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("oldword")
	if _, err := sc.Run(ctx, "initial"); err != nil {
		t.Fatal(err)
	}
	job, err := st.ClaimJob(ctx, []string{"ingest"})
	if err != nil || job == nil {
		t.Fatalf("claim: %v", err)
	}
	if err := r.handleIngest(ctx, job); err != nil {
		t.Fatal(err)
	}
	if err := st.CompleteJob(ctx, job.ID, job.Detail); err != nil {
		t.Fatal(err)
	}

	file, err := st.FileByPath(ctx, media)
	if err != nil {
		t.Fatal(err)
	}
	info, err := os.Stat(sidecar)
	if err != nil {
		t.Fatal(err)
	}
	write("newword")
	if err := os.Chtimes(sidecar, info.ModTime(), info.ModTime()); err != nil {
		t.Fatal(err)
	}
	if err := r.EnqueueReprocess(ctx, file); err != nil {
		t.Fatal(err)
	}
	if _, err := sc.Run(ctx, "scheduled before worker"); err != nil {
		t.Fatal(err)
	}
	job, err = st.ClaimJob(ctx, []string{"ingest"})
	if err != nil || job == nil {
		t.Fatalf("claim after scan: %v", err)
	}
	if !job.Force {
		t.Fatal("normal scan erased the durable manual force")
	}
	if err := r.handleIngest(ctx, job); err != nil {
		t.Fatal(err)
	}
	hits, err := search.New(st, search.Config{NearSpanTokens: 30, MaxGapMS: 3000, MaxQueryTokens: 60}).Search(ctx, "newword", 10, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(hits) != 1 {
		t.Fatalf("manual reprocess request lost: newword hits=%d", len(hits))
	}
}

// TestMixedForcedFailureJobRetriesThroughQueue is the F7 regression through the
// queue lifecycle: the failed full-dialogue source keeps the job retryable
// rather than completing it because a forced track indexed successfully.
func TestMixedForcedFailureJobRetriesThroughQueue(t *testing.T) {
	requireFFmpegJobs(t)
	ctx := context.Background()
	root := t.TempDir()
	media := filepath.Join(root, "Movie.mp4")
	generateMedia(t, media)
	writeSidecarFile(t, filepath.Join(root, "Movie.en.forced.srt"), "forced signs")
	full := filepath.Join(root, "Movie.en.srt")
	writeSidecarFile(t, full, "full dialogue")
	if err := os.Chmod(full, 0o000); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(full, 0o644) })
	if _, err := os.ReadFile(full); err == nil {
		t.Skip("filesystem permissions are not enforced")
	}
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	cfg := config.Default()
	cfg.DataDir = t.TempDir()
	cfg.Roots = []config.Root{{Path: root, Kind: "movie"}}
	sc := scan.New(st, cfg, nil)
	ing := ingest.New(st, cfg, nil)
	r := New(st, cfg, nil, sc, ing, nil)

	if _, err := sc.Run(ctx, "initial"); err != nil {
		t.Fatal(err)
	}
	job, err := st.ClaimJob(ctx, []string{"ingest"})
	if err != nil || job == nil {
		t.Fatalf("claim: %v", err)
	}
	if err := r.handleIngest(ctx, job); err == nil {
		t.Fatal("mixed forced/failed ingestion reported success")
	}
	// Mirror runJob's failure handling.
	retry, err := st.FailJob(ctx, job.ID, job.Attempts, cfg.MaxAttempts, cfg.RetryBackoffSeconds, "permission denied")
	if err != nil {
		t.Fatal(err)
	}
	if !retry {
		t.Fatal("mixed forced/failed job was not retryable")
	}
	persisted, err := st.GetJob(ctx, job.ID)
	if err != nil {
		t.Fatal(err)
	}
	if persisted.State != "pending" {
		t.Fatalf("job state = %s, want pending retry", persisted.State)
	}

	// Recovering readability lets the retry produce a searchable index.
	if err := os.Chmod(full, 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB().ExecContext(ctx, "UPDATE jobs SET not_before = 0"); err != nil {
		t.Fatal(err)
	}
	job, err = st.ClaimJob(ctx, []string{"ingest"})
	if err != nil || job == nil {
		t.Fatalf("re-claim: %v", err)
	}
	if err := r.handleIngest(ctx, job); err != nil {
		t.Fatalf("recovered ingestion: %v", err)
	}
	hits, err := search.New(st, search.Config{NearSpanTokens: 30, MaxGapMS: 3000, MaxQueryTokens: 60}).Search(ctx, "full dialogue", 10, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(hits) != 1 {
		t.Fatalf("recovered full dialogue hits = %d, want 1", len(hits))
	}
}

func writeSidecarFile(t *testing.T, path, text string) {
	t.Helper()
	if err := os.WriteFile(path, []byte("1\n00:00:00,000 --> 00:00:01,000\n"+text+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
}
