package store

import (
	"path/filepath"
	"testing"
)

// TestEnqueueJobNeverDowngradesForce is the F4 regression: a manual forced
// request must survive a normal scan merging the same file, even when the
// scanner's input hash differs.
func TestEnqueueJobNeverDowngradesForce(t *testing.T) {
	st := testStore(t)
	ctx := ctxT()
	fileID := addTestFile(t, st, "/media/movie.mkv")

	// A manual reprocess queues the file forced.
	id, _, err := st.EnqueueJob(ctx, "ingest", "file:/media/movie.mkv", &fileID, "force-timestamp", "manual reprocess", 10, true)
	if err != nil {
		t.Fatal(err)
	}
	// A normal scan arrives with a different hash before the worker claims it.
	_, enqueued, err := st.EnqueueJob(ctx, "ingest", "file:/media/movie.mkv", &fileID, "scan-hash", "", 0, false)
	if err != nil {
		t.Fatal(err)
	}
	if !enqueued {
		t.Fatal("scan merge did not update the pending job")
	}
	job, err := st.GetJob(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	if !job.Force {
		t.Fatal("normal scan erased the durable manual force")
	}
	if job.State != "pending" {
		t.Fatalf("job state = %s, want pending", job.State)
	}

	// A normal enqueue must not be able to reset a pending forced job's force.
	if _, _, err := st.EnqueueJob(ctx, "ingest", "file:/media/movie.mkv", &fileID, "scan-hash-2", "", 0, false); err != nil {
		t.Fatal(err)
	}
	job, _ = st.GetJob(ctx, id)
	if !job.Force {
		t.Fatal("force lost on a second scan merge")
	}

	// A regular pending job upgrades to forced when the manual request arrives.
	id2, _, err := st.EnqueueJob(ctx, "ingest", "file:/media/other.mkv", &fileID, "scan-hash", "", 0, false)
	if err != nil {
		t.Fatal(err)
	}
	if _, enqueued, err := st.EnqueueJob(ctx, "ingest", "file:/media/other.mkv", &fileID, "scan-hash", "manual", 10, true); err != nil {
		t.Fatal(err)
	} else if !enqueued {
		t.Fatal("force escalation of a pending job was not reported")
	}
	job2, _ := st.GetJob(ctx, id2)
	if !job2.Force {
		t.Fatal("pending job did not escalate to forced")
	}
}

// TestCompleteJobConsumesForce ensures a completed forced run does not remain
// outstanding and reprocess forever on unchanged-input merges.
func TestCompleteJobConsumesForce(t *testing.T) {
	st := testStore(t)
	ctx := ctxT()
	fileID := addTestFile(t, st, "/media/movie.mkv")
	id, _, err := st.EnqueueJob(ctx, "ingest", "file:/media/movie.mkv", &fileID, "h", "manual", 10, true)
	if err != nil {
		t.Fatal(err)
	}
	job, _ := st.ClaimJob(ctx, []string{"ingest"})
	if job == nil {
		t.Fatal("no job to claim")
	}
	if err := st.CompleteJob(ctx, id, "done"); err != nil {
		t.Fatal(err)
	}
	job, _ = st.GetJob(ctx, id)
	if job.Force {
		t.Fatal("force survived completion")
	}
}

// TestMarkIndexDirtyClearsIdentity is the F5 regression: marking an index
// in-progress must make the recorded identity unusable so a later run cannot
// mistake a partially replaced index for current.
func TestMarkIndexDirtyClearsIdentity(t *testing.T) {
	st := testStore(t)
	ctx := ctxT()
	fileID := addTestFile(t, st, "/media/movie.mkv")
	if err := st.SetIndexState(ctx, fileID, "identity-a", 100, 1); err != nil {
		t.Fatal(err)
	}
	if err := st.MarkIndexDirty(ctx, fileID); err != nil {
		t.Fatal(err)
	}
	file, err := st.GetFile(ctx, fileID)
	if err != nil {
		t.Fatal(err)
	}
	if file.IndexVersion != "" || file.IndexSize != -1 || file.IndexMtimeNS != -1 {
		t.Fatalf("dirty index state = %q/%d/%d, want empty/-1/-1",
			file.IndexVersion, file.IndexSize, file.IndexMtimeNS)
	}
}

// TestDeleteArtifactsForFilePreservesRunning is the F6 regression at the store
// boundary: invalidation must not delete a row owned by a running preparation.
func TestDeleteArtifactsForFilePreservesRunning(t *testing.T) {
	st := testStore(t)
	ctx := ctxT()
	fileID := addTestFile(t, st, "/media/movie.mkv")
	p := filepath.Join(t.TempDir(), "a.mp4")
	aid, err := st.UpsertArtifact(ctx, ArtifactKey{FileID: fileID, Profile: "chromium", AudioIndex: 1}, p, 10, 1)
	if err != nil {
		t.Fatal(err)
	}
	if err := st.SetArtifactState(ctx, aid, "running", "", 0, 0); err != nil {
		t.Fatal(err)
	}
	paths, err := st.DeleteArtifactsForFile(ctx, fileID)
	if err != nil {
		t.Fatal(err)
	}
	if len(paths) != 0 {
		t.Fatalf("invalidation returned running paths: %v", paths)
	}
	rows, err := st.ListArtifactsByFile(ctx, fileID)
	if err != nil {
		t.Fatal(err)
	}
	if len(rows) != 1 || rows[0].State != "running" {
		t.Fatalf("running artifact was removed by invalidation: %+v", rows)
	}

	// A finished artifact is removable as before.
	if err := st.SetArtifactState(ctx, aid, "ready", "", 1, 8); err != nil {
		t.Fatal(err)
	}
	paths, err = st.DeleteArtifactsForFile(ctx, fileID)
	if err != nil {
		t.Fatal(err)
	}
	if len(paths) != 1 {
		t.Fatalf("ready artifact not removed: paths=%v", paths)
	}
}

// TestPublishArtifactRejectsSupersededGeneration is the F6 publication guard:
// a ready update must not apply to a row whose fingerprint no longer matches
// the preparation that produced the output.
func TestPublishArtifactRejectsSupersededGeneration(t *testing.T) {
	st := testStore(t)
	ctx := ctxT()
	fileID := addTestFile(t, st, "/media/movie.mkv")
	p := filepath.Join(t.TempDir(), "a.mp4")
	aid, err := st.UpsertArtifact(ctx, ArtifactKey{FileID: fileID, Profile: "chromium", AudioIndex: 1}, p, 100, 1)
	if err != nil {
		t.Fatal(err)
	}
	if err := st.SetArtifactState(ctx, aid, "running", "", 0, 0); err != nil {
		t.Fatal(err)
	}
	// A changed media fingerprint means this row belongs to a new generation.
	ok, err := st.PublishArtifact(ctx, aid, fileID, p, 100, 2, 8)
	if err != nil {
		t.Fatal(err)
	}
	if ok {
		t.Fatal("superseded generation was published as ready")
	}
	ok, err = st.PublishArtifact(ctx, aid, fileID, p, 100, 1, 8)
	if err != nil {
		t.Fatal(err)
	}
	if !ok {
		t.Fatal("current generation was not published")
	}
}

// TestPublishArtifactRejectsCurrentRowWhenMediaReplaced is the G2 guard: the
// row's fingerprint alone is not sufficient. When media_files has already
// moved to a new generation (replacement scanned while remux was running and
// the running row preserved), publication must fail even though the row still
// matches the old preparation exactly.
func TestPublishArtifactRejectsCurrentRowWhenMediaReplaced(t *testing.T) {
	st := testStore(t)
	ctx := ctxT()
	fileID := addTestFile(t, st, "/media/movie.mkv") // size=100, mtime=1
	p := filepath.Join(t.TempDir(), "a.mp4")
	aid, err := st.UpsertArtifact(ctx, ArtifactKey{FileID: fileID, Profile: "chromium", AudioIndex: 1}, p, 100, 1)
	if err != nil {
		t.Fatal(err)
	}
	if err := st.SetArtifactState(ctx, aid, "running", "", 0, 0); err != nil {
		t.Fatal(err)
	}
	// Replacement media is scanned: the file row itself now points at the new
	// generation while the running preparation row is still the old one.
	if _, err := st.UpsertFile(ctxT(), FileUpsert{Root: "/media", Kind: "movie", RelPath: "Movie (2020)/file.mkv", Path: "/media/movie.mkv", Size: 100, MtimeNS: 2, Title: "Movie", Year: 2020, ScanID: 1}); err != nil {
		t.Fatal(err)
	}
	ok, err := st.PublishArtifact(ctx, aid, fileID, p, 100, 1, 8)
	if err != nil {
		t.Fatal(err)
	}
	if ok {
		t.Fatal("obsolete media generation was published as ready after the file moved to a new fingerprint")
	}
	// Once the row has been rebuilt for the current generation, publishing succeeds.
	aid2, err := st.UpsertArtifact(ctx, ArtifactKey{FileID: fileID, Profile: "chromium", AudioIndex: 1}, p, 100, 2)
	if err != nil {
		t.Fatal(err)
	}
	if err := st.SetArtifactState(ctx, aid2, "running", "", 0, 0); err != nil {
		t.Fatal(err)
	}
	ok, err = st.PublishArtifact(ctx, aid2, fileID, p, 100, 2, 8)
	if err != nil {
		t.Fatal(err)
	}
	if !ok {
		t.Fatal("current-generation preparation was not published")
	}
}
