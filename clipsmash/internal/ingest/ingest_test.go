package ingest

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"clipsmash/internal/config"
	"clipsmash/internal/scan"
	"clipsmash/internal/search"
	"clipsmash/internal/store"
	"clipsmash/internal/subtitle"
)

func requireFFmpeg(t *testing.T) string {
	t.Helper()
	path, err := exec.LookPath("ffmpeg")
	if err != nil {
		t.Skip("ffmpeg not available")
	}
	if _, err := exec.LookPath("ffprobe"); err != nil {
		t.Skip("ffprobe not available")
	}
	return path
}

func runFFmpeg(t *testing.T, args ...string) {
	t.Helper()
	cmd := exec.Command("ffmpeg", args...)
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("ffmpeg %v: %v\n%s", args, err, out)
	}
}

func baseVideoArgs() []string {
	return []string{
		"-y", "-loglevel", "error",
		"-f", "lavfi", "-i", "testsrc=duration=4:size=160x120:rate=10",
		"-f", "lavfi", "-i", "sine=frequency=440:duration=4",
	}
}

func writeSidecar(t *testing.T, path, text1, text2 string) {
	t.Helper()
	content := "1\n00:00:01,000 --> 00:00:02,000\n" + text1 + "\n\n2\n00:00:02,000 --> 00:00:03,000\n" + text2 + "\n"
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

type ingestFixture struct {
	root     string
	st       *store.Store
	cfg      config.Config
	scanner  *scan.Scanner
	ingester *Ingester
}

func newIngestFixture(t *testing.T) *ingestFixture {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	root := t.TempDir()
	cfg := config.Default()
	cfg.DataDir = t.TempDir()
	cfg.Roots = []config.Root{{Path: root, Kind: "movie"}}
	return &ingestFixture{
		root: root, st: st, cfg: cfg,
		scanner:  scan.New(st, cfg, nil),
		ingester: New(st, cfg, nil),
	}
}

func (f *ingestFixture) scanAndIngest(t *testing.T, mediaPath string) int64 {
	t.Helper()
	ctx := context.Background()
	if _, err := f.scanner.Run(ctx, "test"); err != nil {
		t.Fatal(err)
	}
	file, err := f.st.FileByPath(ctx, mediaPath)
	if err != nil {
		t.Fatalf("file not catalogued: %v", err)
	}
	if _, err := f.ingester.Run(ctx, file.ID, false); err != nil {
		t.Fatalf("ingest: %v", err)
	}
	return file.ID
}

func (f *ingestFixture) search(t *testing.T, query string) []search.Result {
	t.Helper()
	svc := search.New(f.st, search.Config{
		NearSpanTokens: 30, MaxGapMS: 3000, MaxCandidates: 1000, MaxQueryTokens: 60,
	})
	results, err := svc.Search(context.Background(), query, 10, 0)
	if err != nil {
		t.Fatal(err)
	}
	return results
}

func TestSidecarIngestionAndReindex(t *testing.T) {
	requireFFmpeg(t)
	f := newIngestFixture(t)
	media := filepath.Join(f.root, "Movie (2020)", "Movie (2020).mp4")
	if err := os.MkdirAll(filepath.Dir(media), 0o755); err != nil {
		t.Fatal(err)
	}
	args := append(baseVideoArgs(), "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", media)
	runFFmpeg(t, args...)
	sidecar := filepath.Join(filepath.Dir(media), "Movie (2020).en.srt")
	writeSidecar(t, sidecar, "I have a bad", "feeling about this.")

	fileID := f.scanAndIngest(t, media)

	ctx := context.Background()
	file, err := f.st.GetFile(ctx, fileID)
	if err != nil {
		t.Fatal(err)
	}
	if file.ProbeState != "ok" || file.DurationMS < 3500 {
		t.Fatalf("probe result: state=%s duration=%d", file.ProbeState, file.DurationMS)
	}
	sel, err := f.st.GetSelection(ctx, fileID)
	if err != nil || sel.SourceID == nil {
		t.Fatalf("selection: %+v err=%v", sel, err)
	}
	src, err := f.st.GetSubtitleSource(ctx, *sel.SourceID)
	if err != nil {
		t.Fatal(err)
	}
	if src.Kind != "sidecar" || src.Language != "en" || src.Status != "indexed" || src.CueCount != 2 {
		t.Fatalf("source = %+v", src)
	}

	results := f.search(t, `"bad feeling"`)
	if len(results) != 1 {
		t.Fatalf("results = %d, want 1", len(results))
	}
	if results[0].StartMS != 1000 {
		t.Fatalf("start = %d, want 1000", results[0].StartMS)
	}

	// Repeated ingestion must not duplicate catalog, cue, or FTS rows.
	var passagesBefore, ftsBefore int
	_ = f.st.DB().QueryRowContext(ctx, `SELECT COUNT(*) FROM passages`).Scan(&passagesBefore)
	_ = f.st.DB().QueryRowContext(ctx, `SELECT COUNT(*) FROM passage_fts`).Scan(&ftsBefore)
	if _, err := f.ingester.Run(ctx, fileID, false); err != nil {
		t.Fatal(err)
	}
	var passagesAfter, ftsAfter, cues int
	_ = f.st.DB().QueryRowContext(ctx, `SELECT COUNT(*) FROM passages`).Scan(&passagesAfter)
	_ = f.st.DB().QueryRowContext(ctx, `SELECT COUNT(*) FROM passage_fts`).Scan(&ftsAfter)
	_ = f.st.DB().QueryRowContext(ctx, `SELECT COUNT(*) FROM cues`).Scan(&cues)
	if passagesAfter != passagesBefore || ftsAfter != ftsBefore || cues != 2 {
		t.Fatalf("re-ingest duplicated rows: passages %d->%d fts %d->%d cues=%d",
			passagesBefore, passagesAfter, ftsBefore, ftsAfter, cues)
	}

	// Changing the sidecar and re-running the pipeline replaces the index
	// coherently.
	writeSidecar(t, sidecar, "totally different words", "replacement dialogue")
	if _, err := f.scanner.Run(ctx, "test"); err != nil {
		t.Fatal(err)
	}
	if _, err := f.ingester.Run(ctx, fileID, false); err != nil {
		t.Fatal(err)
	}
	if results := f.search(t, `"bad feeling"`); len(results) != 0 {
		t.Fatalf("old sidecar text still searchable: %+v", results)
	}
	if results := f.search(t, "replacement dialogue"); len(results) != 1 {
		t.Fatalf("new sidecar text not searchable: %+v", results)
	}
}

func TestSidecarDiscoveryFailurePreservesIndex(t *testing.T) {
	// No FFmpeg needed: sidecar discovery fails before probing.
	f := newIngestFixture(t)
	ctx := context.Background()
	media := filepath.Join(f.root, "Movie.mp4")
	if err := os.WriteFile(media, []byte("video-bytes"), 0o644); err != nil {
		t.Fatal(err)
	}
	sidecar := filepath.Join(f.root, "Movie.en.srt")
	writeSidecar(t, sidecar, "hello dialogue", "another cue")
	res, err := f.st.UpsertFile(ctx, store.FileUpsert{
		Root: f.root, Kind: "movie", RelPath: "Movie.mp4", Path: media, Size: 11, MtimeNS: 1, Title: "Movie", ScanID: 1,
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := f.st.ApplyProbe(ctx, res.ID, store.ProbeUpdate{Container: "mov,mp4,m4a,3gp,3g2,mj2"}); err != nil {
		t.Fatal(err)
	}
	src, err := f.st.UpsertSubtitleSource(ctx, store.SubtitleSource{
		FileID: res.ID, Identity: "sidecar:Movie.en.srt", Kind: "sidecar",
		Path: sidecar, Format: "srt", Language: "en", Candidate: true, Size: 60, MtimeNS: 1,
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := f.st.SetSelection(ctx, res.ID, &src, "auto", "test"); err != nil {
		t.Fatal(err)
	}
	cues := []store.Cue{{Ord: 0, StartMS: 1000, EndMS: 2000, Text: "hello dialogue", Norm: "hello dialogue"}}
	if err := f.st.ReplaceSourceIndex(ctx, src, cues, search.BuildPassages(cues, search.PassageConfig{MaxTokens: 60, MaxGapMS: 3000})); err != nil {
		t.Fatal(err)
	}
	if got := f.search(t, "hello dialogue"); len(got) != 1 {
		t.Fatalf("precondition: search results = %d, want 1", len(got))
	}

	// Removing read permission makes the directory unlistable. FFprobe can
	// still open the known media path, but sidecar discovery is incomplete.
	if err := os.Chmod(f.root, 0o111); err != nil {
		t.Fatal(err)
	}
	defer os.Chmod(f.root, 0o755)
	if _, err := f.ingester.Run(ctx, res.ID, false); err == nil {
		t.Fatal("incomplete sidecar discovery did not return an error")
	}
	sources, err := f.st.ListSubtitleSources(ctx, res.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(sources) != 1 {
		t.Fatalf("sources after failed discovery = %d, want 1 preserved", len(sources))
	}
	if got := f.search(t, "hello dialogue"); len(got) != 1 {
		t.Fatalf("index was destroyed by failed discovery: results = %d", len(got))
	}
}

func TestEmbeddedSubtitleSelectionAndExclusion(t *testing.T) {
	requireFFmpeg(t)
	f := newIngestFixture(t)
	media := filepath.Join(f.root, "Show (2020)", "Show.S01E01.mkv")
	if err := os.MkdirAll(filepath.Dir(media), 0o755); err != nil {
		t.Fatal(err)
	}
	full := filepath.Join(f.root, "full.srt")
	forced := filepath.Join(f.root, "forced.srt")
	writeSidecar(t, full, "I have a bad", "feeling about this.")
	writeSidecar(t, forced, "Forced dialogue only.", "Nothing else.")
	args := append(baseVideoArgs(),
		"-i", full, "-i", forced,
		"-map", "0:v", "-map", "1:a", "-map", "2:s", "-map", "3:s",
		"-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
		"-c:a", "aac", "-c:s", "srt",
		"-metadata:s:s:0", "language=eng", "-metadata:s:s:1", "language=eng",
		"-disposition:s:1", "forced", "-shortest", media)
	runFFmpeg(t, args...)

	fileID := f.scanAndIngest(t, media)
	ctx := context.Background()
	sel, err := f.st.GetSelection(ctx, fileID)
	if err != nil || sel.SourceID == nil {
		t.Fatalf("selection: %+v err=%v", sel, err)
	}
	chosen, err := f.st.GetSubtitleSource(ctx, *sel.SourceID)
	if err != nil {
		t.Fatal(err)
	}
	if chosen.Kind != "embedded" || chosen.IsForced {
		t.Fatalf("chosen source should be non-forced embedded, got %+v", chosen)
	}
	sources, _ := f.st.ListSubtitleSources(ctx, fileID)
	if len(sources) != 2 {
		t.Fatalf("sources = %d, want 2", len(sources))
	}
	// Both English text tracks are indexed for instant override, but only
	// the selected one is searchable.
	results := f.search(t, `"bad feeling"`)
	if len(results) != 1 {
		t.Fatalf("full dialogue not searchable: %+v", results)
	}
	if results := f.search(t, "forced dialogue"); len(results) != 0 {
		t.Fatalf("non-selected forced track leaked into results: %+v", results)
	}

	// Manual override to the forced track makes it searchable instead.
	var forcedID int64
	for _, s := range sources {
		if s.IsForced {
			forcedID = s.ID
		}
	}
	if forcedID == 0 {
		t.Fatal("forced source missing")
	}
	if err := f.st.SetSelection(ctx, fileID, &forcedID, "manual", "test override"); err != nil {
		t.Fatal(err)
	}
	if results := f.search(t, "forced dialogue"); len(results) != 1 {
		t.Fatalf("override did not switch searchable source: %+v", results)
	}
	if results := f.search(t, `"bad feeling"`); len(results) != 0 {
		t.Fatalf("old source still searchable after override: %+v", results)
	}
}

func TestManualReprocessRebuildsUnchangedSidecar(t *testing.T) {
	requireFFmpeg(t)
	f := newIngestFixture(t)
	ctx := context.Background()
	media := filepath.Join(f.root, "Movie.mp4")
	runFFmpeg(t, append(baseVideoArgs(), "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", media)...)
	sidecar := filepath.Join(f.root, "Movie.en.srt")
	writeSidecar(t, sidecar, "oldword here", "another cue")
	id := f.scanAndIngest(t, media)

	// Same size and restored mtime: the stat fingerprint cannot see the
	// change, so a normal rescan must leave the index untouched (cheap).
	info, err := os.Stat(sidecar)
	if err != nil {
		t.Fatal(err)
	}
	writeSidecar(t, sidecar, "newword here", "another cue")
	if err := os.Chtimes(sidecar, info.ModTime(), info.ModTime()); err != nil {
		t.Fatal(err)
	}
	if _, err := f.ingester.Run(ctx, id, false); err != nil {
		t.Fatal(err)
	}
	if got := f.search(t, "oldword"); len(got) != 1 {
		t.Fatalf("normal rescan rebuilt unchanged input: oldword results = %d", len(got))
	}
	if got := f.search(t, "newword"); len(got) != 0 {
		t.Fatalf("normal rescan picked up unindexed change: newword results = %d", len(got))
	}

	// A manual reprocess must rebuild even though the fingerprint matches.
	if _, err := f.ingester.Run(ctx, id, true); err != nil {
		t.Fatal(err)
	}
	if got := f.search(t, "oldword"); len(got) != 0 {
		t.Fatalf("forced reprocess left stale text: oldword results = %d", len(got))
	}
	if got := f.search(t, "newword"); len(got) != 1 {
		t.Fatalf("forced reprocess did not index replacement: newword results = %d", len(got))
	}
}

func TestProcessingIdentityChangeRebuildsPassages(t *testing.T) {
	requireFFmpeg(t)
	f := newIngestFixture(t)
	ctx := context.Background()
	media := filepath.Join(f.root, "Movie.mp4")
	runFFmpeg(t, append(baseVideoArgs(), "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", media)...)
	sidecar := filepath.Join(f.root, "Movie.en.srt")
	content := "1\n00:00:01,000 --> 00:00:02,000\nalpha\n\n2\n00:00:12,000 --> 00:00:13,000\nomega\n"
	if err := os.WriteFile(sidecar, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	id := f.scanAndIngest(t, media)
	searchWith := func(gapMS int64) []search.Result {
		t.Helper()
		svc := search.New(f.st, search.Config{NearSpanTokens: 30, MaxGapMS: gapMS, MaxCandidates: 1000, MaxQueryTokens: 60})
		results, err := svc.Search(ctx, "alpha omega", 10, 0)
		if err != nil {
			t.Fatal(err)
		}
		return results
	}
	if got := searchWith(3000); len(got) != 0 {
		t.Fatalf("temporal gap search matched before policy change: %d", len(got))
	}

	// Raising the gap policy changes the processing identity; a normal rescan
	// must rebuild passages so the newly supported span is discoverable.
	f.ingester.cfg.MaxGapMS = 20000
	if _, err := f.ingester.Run(ctx, id, false); err != nil {
		t.Fatal(err)
	}
	if got := searchWith(20000); len(got) != 1 {
		t.Fatalf("policy change was not reprocessed: results = %d", len(got))
	}
}

func TestCrashAfterProbeStillRebuildsChangedMedia(t *testing.T) {
	requireFFmpeg(t)
	f := newIngestFixture(t)
	ctx := context.Background()
	media := filepath.Join(f.root, "Movie.mkv")
	subs := filepath.Join(t.TempDir(), "input.srt")
	gen := func(word string) {
		writeSidecar(t, subs, word, "another cue")
		runFFmpeg(t, append(baseVideoArgs(),
			"-i", subs, "-map", "0:v", "-map", "1:a", "-map", "2:s",
			"-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
			"-c:a", "aac", "-c:s", "srt", "-metadata:s:s:0", "language=eng", "-shortest", media)...)
	}
	gen("oldword")
	id := f.scanAndIngest(t, media)

	gen("newword replacement")
	if _, err := f.scanner.Run(ctx, "changed"); err != nil {
		t.Fatal(err)
	}
	file, err := f.st.GetFile(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	if file.ProbeState != "pending" {
		t.Fatal("media change was not detected")
	}
	streams, err := f.st.ListStreams(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	// Simulate a hard exit immediately after ApplyProbe persisted probe
	// state but before any source was reindexed.
	if err := f.st.ApplyProbe(ctx, id, store.ProbeUpdate{DurationMS: file.DurationMS, Container: file.Container, Streams: streams}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.ingester.Run(ctx, id, false); err != nil {
		t.Fatal(err)
	}
	if got := f.search(t, "oldword"); len(got) != 0 {
		t.Fatalf("stale embedded text survived media change: results = %d", len(got))
	}
	if got := f.search(t, "newword"); len(got) != 1 {
		t.Fatalf("replacement embedded text not indexed: results = %d", len(got))
	}
}

func TestForcedOnlyFileCompletesAndIsSelectable(t *testing.T) {
	requireFFmpeg(t)
	f := newIngestFixture(t)
	ctx := context.Background()
	media := filepath.Join(f.root, "Movie.mp4")
	runFFmpeg(t, append(baseVideoArgs(), "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", media)...)
	writeSidecar(t, filepath.Join(f.root, "Movie.en.forced.srt"), "forced dialogue", "only signs")
	if _, err := f.scanner.Run(ctx, "test"); err != nil {
		t.Fatal(err)
	}
	file, err := f.st.FileByPath(ctx, media)
	if err != nil {
		t.Fatal(err)
	}
	detail, err := f.ingester.Run(ctx, file.ID, false)
	if err != nil {
		t.Fatalf("forced-only ingestion failed: %v (detail %q)", err, detail)
	}
	if !strings.Contains(detail, "no full-dialogue source") {
		t.Fatalf("detail %q does not explain the missing automatic selection", detail)
	}
	sources, err := f.st.ListSubtitleSources(ctx, file.ID)
	if err != nil {
		t.Fatal(err)
	}
	var forcedID int64
	for _, s := range sources {
		if s.IsForced {
			forcedID = s.ID
			if s.Status != "indexed" {
				t.Fatalf("forced source status = %s, want indexed", s.Status)
			}
		}
	}
	if forcedID == 0 {
		t.Fatal("no forced source catalogued")
	}
	all, err := f.st.FilesWithStatus(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, fs := range all {
		if fs.File.ID == file.ID && fs.Status != "no_dialogue" {
			t.Fatalf("forced-only coverage status = %s, want no_dialogue", fs.Status)
		}
	}
	// The indexed forced track becomes searchable as soon as it is selected.
	if err := f.st.SetSelection(ctx, file.ID, &forcedID, "manual", "test override"); err != nil {
		t.Fatal(err)
	}
	if got := f.search(t, "forced dialogue"); len(got) != 1 {
		t.Fatalf("manually selected forced track results = %d, want 1", len(got))
	}
}

func TestChooseSourcePreference(t *testing.T) {
	mk := func(id int64, kind, identity, language string, sdh, forced, def bool) store.SubtitleSource {
		return store.SubtitleSource{ID: id, Kind: kind, Identity: identity, Language: language, IsSDH: sdh, IsForced: forced, IsDefault: def, Candidate: true}
	}
	sources := []store.SubtitleSource{
		mk(1, "sidecar", "sidecar:sdh.srt", "en", true, false, false),
		mk(2, "embedded", "embedded:3", "en", false, false, false),
		mk(3, "embedded", "embedded:4", "en", false, true, true), // forced
		mk(4, "sidecar", "sidecar:und.srt", "", false, false, false),
	}
	chosen, reason := ChooseSource(sources)
	if chosen == nil || chosen.ID != 2 {
		t.Fatalf("chosen = %+v (reason %q), want embedded full-dialogue English", chosen, reason)
	}
	// Without the full-dialogue embedded track, SDH is used over und.
	chosen, _ = ChooseSource([]store.SubtitleSource{sources[0], sources[3]})
	if chosen == nil || chosen.ID != 1 {
		t.Fatalf("chosen = %+v, want SDH track", chosen)
	}
	// Forced-only sources are not usable.
	if chosen, _ := ChooseSource([]store.SubtitleSource{sources[2]}); chosen != nil {
		t.Fatalf("forced-only source chosen: %+v", chosen)
	}
}

func TestChooseSourceTextAlwaysBeatsOCRImage(t *testing.T) {
	// OCR-derived text ranks below ANY real text track, regardless of the
	// other preference dimensions: an English non-SDH image track must not
	// beat an undetermined-language text track nor an English SDH text
	// track (the old score-based comparison allowed both).
	mk := func(id int64, kind, identity, language string, sdh bool) store.SubtitleSource {
		return store.SubtitleSource{ID: id, Kind: kind, Identity: identity, Language: language, IsSDH: sdh, Candidate: true}
	}
	// English non-SDH image vs English SDH text: text wins.
	chosen, _ := ChooseSource([]store.SubtitleSource{
		mk(1, "embedded_image", "embedded_image:5", "en", false),
		mk(2, "embedded", "embedded:6", "en", true),
	})
	if chosen == nil || chosen.ID != 2 {
		t.Fatalf("chosen = %+v, want the SDH text track over the English image track", chosen)
	}
	// English non-SDH image vs undetermined-language text: text wins.
	chosen, _ = ChooseSource([]store.SubtitleSource{
		mk(1, "embedded_image", "embedded_image:5", "en", false),
		mk(2, "sidecar", "sidecar:und.srt", "", false),
	})
	if chosen == nil || chosen.ID != 2 {
		t.Fatalf("chosen = %+v, want the und text track over the image track", chosen)
	}
	// With no text track the image source is still selectable.
	chosen, _ = ChooseSource([]store.SubtitleSource{
		mk(1, "embedded_image", "embedded_image:5", "en", false),
	})
	if chosen == nil || chosen.ID != 1 {
		t.Fatalf("chosen = %+v, want the image track when it is the only candidate", chosen)
	}
}

func TestNormalizeTextRoundTripWithCues(t *testing.T) {
	cues, err := subtitle.ParseSRT(strings.NewReader("1\n00:00:00,000 --> 00:00:01,000\nDon't stop\n"))
	if err != nil {
		t.Fatal(err)
	}
	if got := subtitle.NormalizeText(cues[0].Text); got != "don t stop" {
		t.Fatalf("norm = %q", got)
	}
}
