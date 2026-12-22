package ingest

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"clipsmash/internal/search"
)

func searchWithGap(t *testing.T, f *ingestFixture, gapMS int64, query string) []search.Result {
	t.Helper()
	svc := search.New(f.st, search.Config{NearSpanTokens: 30, MaxGapMS: gapMS, MaxCandidates: 1000, MaxQueryTokens: 30})
	results, err := svc.Search(context.Background(), query, 10, 0)
	if err != nil {
		t.Fatal(err)
	}
	return results
}

// TestInterruptedPolicyRollbackRebuildsFromDirty is the F5 regression. The
// failpoint aborts only the final checkpoint (when index_version would become
// non-empty), so replacement passages from the interrupted policy are
// genuinely committed. Persisting the dirty marker before any replacement must
// make a later configuration rollback treat the file as stale and rebuild it.
func TestInterruptedPolicyRollbackRebuildsFromDirty(t *testing.T) {
	requireFFmpeg(t)
	f := newIngestFixture(t)
	ctx := context.Background()
	media := filepath.Join(f.root, "Movie.mp4")
	runFFmpeg(t, append(baseVideoArgs(), "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", media)...)
	sidecar := filepath.Join(f.root, "Movie.en.srt")
	if err := os.WriteFile(sidecar, []byte("1\n00:00:01,000 --> 00:00:02,000\nalpha\n\n2\n00:00:12,000 --> 00:00:13,000\nomega\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	f.ingester.cfg.MaxGapMS = 20000
	id := f.scanAndIngest(t, media)
	if got := searchWithGap(t, f, 20000, "alpha omega"); len(got) != 1 {
		t.Fatalf("initial policy results = %d, want 1", len(got))
	}

	// Abort only the final identity checkpoint; the dirty mark (empty version)
	// is allowed through.
	if _, err := f.st.DB().ExecContext(ctx, `CREATE TRIGGER interrupt_checkpoint BEFORE UPDATE OF index_version ON media_files WHEN NEW.index_version != '' BEGIN SELECT RAISE(FAIL,'simulated interruption'); END`); err != nil {
		t.Fatal(err)
	}
	f.ingester.cfg.MaxGapMS = 3000
	if _, err := f.ingester.Run(ctx, id, false); err == nil {
		t.Fatal("checkpoint failpoint did not run")
	}
	if _, err := f.st.DB().ExecContext(ctx, `DROP TRIGGER interrupt_checkpoint`); err != nil {
		t.Fatal(err)
	}
	// Replacement work started, so the durable identity must be dirty even
	// though the old successful policy would otherwise look current.
	file, err := f.st.GetFile(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	if file.IndexVersion != "" {
		t.Fatalf("interrupted replacement left a trusted identity %q", file.IndexVersion)
	}
	// The interrupted (3000 ms) passages are committed: the 12 s gap is no
	// longer bridged by any passage.
	if got := searchWithGap(t, f, 20000, "alpha omega"); len(got) != 0 {
		t.Fatalf("interrupted passages unexpectedly match: %d", len(got))
	}

	// Restart after reverting the configuration to the last successful value.
	f.ingester.cfg.MaxGapMS = 20000
	if _, err := f.ingester.Run(ctx, id, false); err != nil {
		t.Fatal(err)
	}
	if got := searchWithGap(t, f, 20000, "alpha omega"); len(got) != 1 {
		t.Fatalf("rollback did not rebuild the index: %d hits, want 1", len(got))
	}
	file, _ = f.st.GetFile(ctx, id)
	if file.IndexVersion == "" {
		t.Fatal("completed rebuild did not record a processing identity")
	}
}

// TestMixedForcedFailureStaysStaleAndRetryable is the F7 regression at the
// ingestion boundary: a successful forced track must not mark the index
// current while the automatically selectable full-dialogue source failed.
func TestMixedForcedFailureStaysStaleAndRetryable(t *testing.T) {
	requireFFmpeg(t)
	f := newIngestFixture(t)
	ctx := context.Background()
	media := filepath.Join(f.root, "Movie.mp4")
	runFFmpeg(t, append(baseVideoArgs(), "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", media)...)
	writeSidecar(t, filepath.Join(f.root, "Movie.en.forced.srt"), "forced signs", "only signs")
	full := filepath.Join(f.root, "Movie.en.srt")
	writeSidecar(t, full, "full dialogue", "another cue")
	if err := os.Chmod(full, 0o000); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chmod(full, 0o644) })
	if _, err := os.ReadFile(full); err == nil {
		t.Skip("filesystem permissions are not enforced")
	}
	if _, err := f.scanner.Run(ctx, "test"); err != nil {
		t.Fatal(err)
	}
	file, err := f.st.FileByPath(ctx, media)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.ingester.Run(ctx, file.ID, false); err == nil {
		t.Fatal("mixed forced/failed ingestion reported success")
	}
	file, _ = f.st.GetFile(ctx, file.ID)
	if file.IndexVersion != "" {
		t.Fatal("partially failed index was marked current")
	}
	// Coverage stays honest about the failure.
	statuses, err := f.st.FilesWithStatus(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, s := range statuses {
		if s.File.ID == file.ID && s.Status != "failed" {
			t.Fatalf("coverage status = %s, want failed", s.Status)
		}
	}

	// Recovering readability and running the same policy again succeeds and
	// records a current identity.
	if err := os.Chmod(full, 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := f.ingester.Run(ctx, file.ID, false); err != nil {
		t.Fatalf("recovered ingestion failed: %v", err)
	}
	if got := f.search(t, "full dialogue"); len(got) != 1 {
		t.Fatalf("recovered full dialogue results = %d, want 1", len(got))
	}
}
