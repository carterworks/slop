package store

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"
)

func TestMigrationFromV1ReprocessesExistingCatalog(t *testing.T) {
	path := filepath.Join(t.TempDir(), "old.db")
	db, err := sql.Open("sqlite", "file:"+path)
	if err != nil {
		t.Fatal(err)
	}
	tx, err := db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	for _, stmt := range migrations[0] {
		if _, err := tx.Exec(stmt); err != nil {
			t.Fatalf("create v1 schema: %v", err)
		}
	}
	if _, err := tx.Exec(`INSERT INTO media_files
		(root, kind, rel_path, path, size, mtime_ns, title, year, show_title, season, episode, episode_end, episode_title)
		VALUES ('/media','movie','Old/Old.mkv','/media/Old/Old.mkv',10,1,'Old',2000,'',0,0,0,'')`); err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(`PRAGMA user_version = 1`); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	db.Close()

	st, err := Open(path)
	if err != nil {
		t.Fatalf("migrate v1 store: %v", err)
	}
	defer st.Close()
	var version int
	if err := st.DB().QueryRow(`PRAGMA user_version`).Scan(&version); err != nil {
		t.Fatal(err)
	}
	if version != len(migrations) {
		t.Fatalf("schema version = %d, want %d", version, len(migrations))
	}
	// The migrated file has an unknown processing identity and fingerprint,
	// so ingestion treats it as stale and rebuilds it.
	file, err := st.FileByPath(ctxT(), "/media/Old/Old.mkv")
	if err != nil {
		t.Fatal(err)
	}
	if file.IndexVersion != "" || file.IndexSize != -1 || file.IndexMtimeNS != -1 {
		t.Fatalf("migrated index state = %q/%d/%d, want empty/-1/-1",
			file.IndexVersion, file.IndexSize, file.IndexMtimeNS)
	}
}

func testStore(t *testing.T) *Store {
	t.Helper()
	st, err := Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() { st.Close() })
	return st
}

func ctxT() context.Context { return context.Background() }

func addTestFile(t *testing.T, st *Store, path string) int64 {
	t.Helper()
	res, err := st.UpsertFile(ctxT(), FileUpsert{
		Root: "/media", Kind: "movie", RelPath: "Movie (2020)/file.mkv", Path: path,
		Size: 100, MtimeNS: 1, Title: "Movie", Year: 2020, ScanID: 1,
	})
	if err != nil {
		t.Fatalf("upsert file: %v", err)
	}
	return res.ID
}

func addTestSource(t *testing.T, st *Store, fileID int64) int64 {
	t.Helper()
	id, err := st.UpsertSubtitleSource(ctxT(), SubtitleSource{
		FileID:    fileID,
		Identity:  "sidecar:subs.srt",
		Kind:      "sidecar",
		Path:      "/media/Movie (2020)/subs.srt",
		Format:    "srt",
		Language:  "en",
		Candidate: true,
	})
	if err != nil {
		t.Fatalf("upsert source: %v", err)
	}
	return id
}

func TestUpsertFileChangeDetection(t *testing.T) {
	st := testStore(t)
	path := "/media/Movie (2020)/file.mkv"
	id := addTestFile(t, st, path)

	res, err := st.UpsertFile(ctxT(), FileUpsert{
		Root: "/media", Kind: "movie", RelPath: "Movie (2020)/file.mkv", Path: path,
		Size: 100, MtimeNS: 1, Title: "Movie", Year: 2020, ScanID: 2,
	})
	if err != nil {
		t.Fatal(err)
	}
	if res.Created || res.Changed {
		t.Fatalf("unchanged upsert reported created=%v changed=%v", res.Created, res.Changed)
	}
	if res.ID != id {
		t.Fatalf("id changed: %d != %d", res.ID, id)
	}

	res, err = st.UpsertFile(ctxT(), FileUpsert{
		Root: "/media", Kind: "movie", RelPath: "Movie (2020)/file.mkv", Path: path,
		Size: 200, MtimeNS: 2, Title: "Movie", Year: 2020, ScanID: 3,
	})
	if err != nil {
		t.Fatal(err)
	}
	if !res.Changed {
		t.Fatal("size change not detected")
	}
	f, err := st.GetFile(ctxT(), id)
	if err != nil {
		t.Fatal(err)
	}
	if f.ProbeState != "pending" {
		t.Fatalf("changed file probe_state = %q, want pending", f.ProbeState)
	}
}

func TestMarkMissing(t *testing.T) {
	st := testStore(t)
	id := addTestFile(t, st, "/media/a.mkv")
	if _, err := st.MarkMissing(ctxT(), "/media", 99); err != nil {
		t.Fatal(err)
	}
	f, err := st.GetFile(ctxT(), id)
	if err != nil {
		t.Fatal(err)
	}
	if f.Availability != "missing" {
		t.Fatalf("availability = %q, want missing", f.Availability)
	}
	// A later scan that sees the file restores it.
	res, err := st.UpsertFile(ctxT(), FileUpsert{
		Root: "/media", Kind: "movie", RelPath: "a.mkv", Path: "/media/a.mkv",
		Size: 100, MtimeNS: 1, ScanID: 100,
	})
	if err != nil {
		t.Fatal(err)
	}
	if !res.Missing {
		t.Fatal("expected Missing=true on reappearance")
	}
	f, _ = st.GetFile(ctxT(), id)
	if f.Availability != "present" {
		t.Fatalf("availability = %q, want present", f.Availability)
	}
}

func TestReplaceSourceIndexAndFTS(t *testing.T) {
	st := testStore(t)
	fileID := addTestFile(t, st, "/media/a.mkv")
	sourceID := addTestSource(t, st, fileID)
	if err := st.SetSelection(ctxT(), fileID, &sourceID, "auto", "test"); err != nil {
		t.Fatal(err)
	}

	cues := []Cue{
		{Ord: 0, StartMS: 1000, EndMS: 2000, Text: "hello world", Norm: "hello world"},
	}
	passages := []Passage{
		{SourceID: sourceID, CueStart: 0, CueEnd: 0, StartMS: 1000, EndMS: 2000, Norm: "hello world", Window: "0,1000,2000,2"},
	}
	if err := st.ReplaceSourceIndex(ctxT(), sourceID, cues, passages); err != nil {
		t.Fatal(err)
	}

	cands, err := st.SearchCandidates(ctxT(), `"hello"`, 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(cands) != 1 {
		t.Fatalf("candidates = %d, want 1", len(cands))
	}

	// Replace: old text must disappear from both tables and FTS.
	cues2 := []Cue{
		{Ord: 0, StartMS: 500, EndMS: 900, Text: "goodbye moon", Norm: "goodbye moon"},
	}
	passages2 := []Passage{
		{SourceID: sourceID, CueStart: 0, CueEnd: 0, StartMS: 500, EndMS: 900, Norm: "goodbye moon", Window: "0,500,900,2"},
	}
	if err := st.ReplaceSourceIndex(ctxT(), sourceID, cues2, passages2); err != nil {
		t.Fatal(err)
	}
	if cands, _ := st.SearchCandidates(ctxT(), `"hello"`, 10); len(cands) != 0 {
		t.Fatalf("old text still indexed: %d", len(cands))
	}
	if cands, _ := st.SearchCandidates(ctxT(), `"goodbye"`, 10); len(cands) != 1 {
		t.Fatalf("new text not indexed: %d", len(cands))
	}
	var n int
	if err := st.DB().QueryRowContext(ctxT(), `SELECT COUNT(*) FROM passage_fts`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 1 {
		t.Fatalf("fts rows = %d, want 1", n)
	}

	// Clearing the selection hides the passages; restoring it brings them
	// back.
	if err := st.SetSelection(ctxT(), fileID, nil, "auto", "cleared"); err != nil {
		t.Fatal(err)
	}
	if cands, _ := st.SearchCandidates(ctxT(), `"goodbye"`, 10); len(cands) != 0 {
		t.Fatalf("unselected source returned %d candidates", len(cands))
	}
	if err := st.SetSelection(ctxT(), fileID, &sourceID, "auto", "restored"); err != nil {
		t.Fatal(err)
	}
	if cands, _ := st.SearchCandidates(ctxT(), `"goodbye"`, 10); len(cands) != 1 {
		t.Fatalf("reselected source returned %d candidates", len(cands))
	}
}

func TestPruneSubtitleSourcesRemovesFTS(t *testing.T) {
	st := testStore(t)
	fileID := addTestFile(t, st, "/media/a.mkv")
	sourceID := addTestSource(t, st, fileID)
	if err := st.ReplaceSourceIndex(ctxT(), sourceID, []Cue{{Ord: 0, StartMS: 1, EndMS: 2, Text: "keep", Norm: "keep"}}, []Passage{
		{SourceID: sourceID, CueStart: 0, CueEnd: 0, StartMS: 1, EndMS: 2, Norm: "keep", Window: "0,1,2,1"},
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := st.PruneSubtitleSources(ctxT(), fileID, nil); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := st.DB().QueryRowContext(ctxT(), `SELECT COUNT(*) FROM passage_fts`).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 0 {
		t.Fatalf("fts rows after prune = %d, want 0", n)
	}
}

func TestJobLifecycleAndRecovery(t *testing.T) {
	st := testStore(t)
	fileID := addTestFile(t, st, "/media/a.mkv")

	id, enqueued, err := st.EnqueueJob(ctxT(), "ingest", "file:/media/a.mkv", &fileID, "hash1", "", 0, false)
	if err != nil || !enqueued {
		t.Fatalf("enqueue: id=%d enqueued=%v err=%v", id, enqueued, err)
	}
	if _, enqueued, _ := st.EnqueueJob(ctxT(), "ingest", "file:/media/a.mkv", &fileID, "hash1", "", 0, false); enqueued {
		t.Fatal("duplicate enqueue with same hash should not enqueue")
	}

	job, err := st.ClaimJob(ctxT(), []string{"ingest"})
	if err != nil || job == nil {
		t.Fatalf("claim: %v %v", job, err)
	}
	if job.State != "running" || job.Attempts != 1 {
		t.Fatalf("claimed job state=%s attempts=%d", job.State, job.Attempts)
	}
	if _, err := st.ClaimJob(ctxT(), []string{"ingest"}); err != nil {
		t.Fatal(err)
	}

	// Failure below the attempt limit requeues with backoff.
	retry, err := st.FailJob(ctxT(), job.ID, 1, 3, 30, "boom")
	if err != nil || !retry {
		t.Fatalf("fail: retry=%v err=%v", retry, err)
	}
	// Not yet claimable due to not_before.
	if j, _ := st.ClaimJob(ctxT(), []string{"ingest"}); j != nil {
		t.Fatalf("job claimed before backoff elapsed: %+v", j)
	}
	if _, err := st.DB().ExecContext(ctxT(), `UPDATE jobs SET not_before = 0 WHERE id = ?`, id); err != nil {
		t.Fatal(err)
	}
	job, _ = st.ClaimJob(ctxT(), []string{"ingest"})
	if job == nil || job.Attempts != 2 {
		t.Fatalf("second claim: %+v", job)
	}

	// Restart recovery requeues running jobs below the attempt limit and
	// does not count the interrupted attempt.
	requeued, failed, err := st.RecoverRunningJobs(ctxT(), 3)
	if err != nil || requeued != 1 || failed != 0 {
		t.Fatalf("recover: requeued=%d failed=%d err=%v", requeued, failed, err)
	}
	job, _ = st.ClaimJob(ctxT(), []string{"ingest"})
	if job == nil || job.Attempts != 2 {
		t.Fatalf("claim after recovery: %+v", job)
	}
	retry, err = st.FailJob(ctxT(), job.ID, job.Attempts, 3, 30, "third failure")
	if err != nil || !retry {
		t.Fatalf("failure below limit should retry: retry=%v err=%v", retry, err)
	}
	if _, err := st.DB().ExecContext(ctxT(), `UPDATE jobs SET not_before = 0 WHERE id = ?`, id); err != nil {
		t.Fatal(err)
	}
	job, _ = st.ClaimJob(ctxT(), []string{"ingest"})
	if job == nil || job.Attempts != 3 {
		t.Fatalf("final claim: %+v", job)
	}
	retry, err = st.FailJob(ctxT(), job.ID, job.Attempts, 3, 30, "boom again")
	if err != nil || retry {
		t.Fatalf("final fail should not retry: retry=%v err=%v", retry, err)
	}
	final, _ := st.GetJob(ctxT(), id)
	if final.State != "failed" {
		t.Fatalf("final state = %s", final.State)
	}
}

func TestFilesWithStatusClassification(t *testing.T) {
	st := testStore(t)
	ctx := ctxT()

	// searchable: selected source indexed with cues.
	searchable := addTestFile(t, st, "/media/searchable.mkv")
	src := addTestSource(t, st, searchable)
	if err := st.SetSelection(ctx, searchable, &src, "auto", "test"); err != nil {
		t.Fatal(err)
	}
	if err := st.ReplaceSourceIndex(ctx, src, []Cue{{Ord: 0, StartMS: 1, EndMS: 2, Text: "hello", Norm: "hello"}}, []Passage{
		{SourceID: src, CueStart: 0, CueEnd: 0, StartMS: 1, EndMS: 2, Norm: "hello", Window: "0,1,2,1"},
	}); err != nil {
		t.Fatal(err)
	}

	// image_only: probe ok, only an image subtitle stream.
	imageOnly := addTestFile(t, st, "/media/image.mkv")
	if err := st.ApplyProbe(ctx, imageOnly, ProbeUpdate{Streams: []Stream{
		{FileID: imageOnly, Index: 0, CodecType: "video", CodecName: "h264"},
		{FileID: imageOnly, Index: 1, CodecType: "subtitle", CodecName: "dvd_subtitle"},
	}}); err != nil {
		t.Fatal(err)
	}

	// no_text: probe ok, no subtitles at all.
	noText := addTestFile(t, st, "/media/notext.mkv")
	if err := st.ApplyProbe(ctx, noText, ProbeUpdate{Streams: []Stream{
		{FileID: noText, Index: 0, CodecType: "video", CodecName: "h264"},
	}}); err != nil {
		t.Fatal(err)
	}

	// text_unavailable: text subtitles exist but none eligible (non-English).
	nonEnglish := addTestFile(t, st, "/media/french.mkv")
	if _, err := st.UpsertSubtitleSource(ctx, SubtitleSource{
		FileID: nonEnglish, Identity: "embedded:2", Kind: "embedded", Format: "subrip", Language: "fr", Candidate: false,
	}); err != nil {
		t.Fatal(err)
	}
	if err := st.ApplyProbe(ctx, nonEnglish, ProbeUpdate{Streams: []Stream{
		{FileID: nonEnglish, Index: 0, CodecType: "video", CodecName: "h264"},
		{FileID: nonEnglish, Index: 2, CodecType: "subtitle", CodecName: "subrip", Language: "fr"},
	}}); err != nil {
		t.Fatal(err)
	}

	// failed: candidate source failed to index and nothing is pending.
	failed := addTestFile(t, st, "/media/failed.mkv")
	failedSrc := addTestSource(t, st, failed)
	if err := st.SetSourceStatus(ctx, failedSrc, "failed", "extract exploded", 0); err != nil {
		t.Fatal(err)
	}
	if err := st.SetSelection(ctx, failed, &failedSrc, "auto", "test"); err != nil {
		t.Fatal(err)
	}
	if err := st.ApplyProbe(ctx, failed, ProbeUpdate{Streams: []Stream{
		{FileID: failed, Index: 0, CodecType: "video", CodecName: "h264"},
	}}); err != nil {
		t.Fatal(err)
	}

	// missing.
	addTestFile(t, st, "/media/missing.mkv")
	if _, err := st.DB().ExecContext(ctx, `UPDATE media_files SET availability = 'missing' WHERE path = ?`, "/media/missing.mkv"); err != nil {
		t.Fatal(err)
	}

	files, err := st.FilesWithStatus(ctx)
	if err != nil {
		t.Fatal(err)
	}
	byPath := map[string]FileStatus{}
	for _, f := range files {
		byPath[f.File.Path] = f
	}
	cases := []struct {
		path, want string
	}{
		{"/media/searchable.mkv", "searchable"},
		{"/media/image.mkv", "image_only"},
		{"/media/notext.mkv", "no_text"},
		{"/media/french.mkv", "text_unavailable"},
		{"/media/failed.mkv", "failed"},
		{"/media/missing.mkv", "missing"},
	}
	for _, c := range cases {
		got := byPath[c.path].Status
		if got != c.want {
			t.Errorf("%s status = %q, want %q", c.path, got, c.want)
		}
	}
	cov := Summarize(files)
	if cov.Searchable != 1 || cov.ImageOnly != 1 || cov.NoText != 1 || cov.TextUnavailable != 1 || cov.ProbeFailed != 1 || cov.Missing != 1 {
		t.Fatalf("coverage = %+v", cov)
	}
}

func TestScanRecords(t *testing.T) {
	st := testStore(t)
	id, err := st.StartScan(ctxT(), "manual", "/media")
	if err != nil {
		t.Fatal(err)
	}
	if err := st.FinishScan(ctxT(), id, "done", ScanStats{FilesSeen: 5, Enqueued: 2}); err != nil {
		t.Fatal(err)
	}
	last, err := st.LastScan(ctxT())
	if err != nil {
		t.Fatal(err)
	}
	if last.FilesSeen != 5 || last.Enqueued != 2 || last.State != "done" {
		t.Fatalf("scan = %+v", last)
	}
}
