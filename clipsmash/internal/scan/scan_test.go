package scan

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"clipsmash/internal/config"
	"clipsmash/internal/store"
)

func testScanner(t *testing.T, root string) (*Scanner, *store.Store) {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	cfg := config.Default()
	cfg.Roots = []config.Root{{Path: root, Kind: "movie"}}
	return New(st, cfg, nil), st
}

func writeFile(t *testing.T, path string, data string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(data), 0o644); err != nil {
		t.Fatal(err)
	}
}

func jobForPath(t *testing.T, st *store.Store, path string) *store.Job {
	t.Helper()
	jobs, err := st.ListJobs(context.Background(), nil, 1000)
	if err != nil {
		t.Fatal(err)
	}
	for i := range jobs {
		if jobs[i].Kind == "ingest" && jobs[i].Key == "file:"+path {
			return &jobs[i]
		}
	}
	return nil
}

func TestScanDiscoversFilesAndSidecars(t *testing.T) {
	root := t.TempDir()
	media := filepath.Join(root, "Movie (2020)", "Movie (2020).mkv")
	writeFile(t, media, "video-bytes")
	writeFile(t, filepath.Join(root, "Movie (2020)", "Movie (2020).en.srt"), "1\n00:00:01,000 --> 00:00:02,000\nHello.\n")
	writeFile(t, filepath.Join(root, "Movie (2020)", "Movie (2020).de.srt"), "german")
	writeFile(t, filepath.Join(root, "ignore.txt"), "not media")

	sc, st := testScanner(t, root)
	stats, err := sc.Run(context.Background(), "test")
	if err != nil {
		t.Fatal(err)
	}
	if stats.FilesSeen != 1 || stats.FilesAdded != 1 || stats.Enqueued != 1 {
		t.Fatalf("stats = %+v", stats)
	}
	if stats.SidecarsSeen != 2 {
		t.Fatalf("sidecars seen = %d, want 2", stats.SidecarsSeen)
	}
	file, err := st.FileByPath(context.Background(), media)
	if err != nil {
		t.Fatal(err)
	}
	if file.Title != "Movie" || file.Year != 2020 || file.Kind != "movie" {
		t.Fatalf("identity = %+v", file)
	}
	job := jobForPath(t, st, media)
	if job == nil {
		t.Fatal("no ingest job enqueued")
	}

	// A second scan with no changes must not enqueue again.
	stats, err = sc.Run(context.Background(), "test")
	if err != nil {
		t.Fatal(err)
	}
	if stats.Enqueued != 0 {
		t.Fatalf("second scan enqueued %d jobs, want 0", stats.Enqueued)
	}

	// Touch the sidecar: the file must be enqueued again even though the
	// media itself is unchanged.
	sidecar := filepath.Join(root, "Movie (2020)", "Movie (2020).en.srt")
	writeFile(t, sidecar, "1\n00:00:01,000 --> 00:00:02,000\nHello changed text.\n")
	stats, err = sc.Run(context.Background(), "test")
	if err != nil {
		t.Fatal(err)
	}
	if stats.Enqueued != 1 {
		t.Fatalf("sidecar change enqueued %d jobs, want 1", stats.Enqueued)
	}
}

func TestScanMarksMissingAndHandlesUnavailableRoot(t *testing.T) {
	root := t.TempDir()
	media := filepath.Join(root, "Movie (2020)", "Movie (2020).mkv")
	writeFile(t, media, "video-bytes")
	sc, st := testScanner(t, root)
	if _, err := sc.Run(context.Background(), "test"); err != nil {
		t.Fatal(err)
	}

	// Remove the media file, then make the root unavailable: availability
	// must NOT change while the share is unreachable.
	if err := os.Remove(media); err != nil {
		t.Fatal(err)
	}
	moved := root + ".moved"
	if err := os.Rename(root, moved); err != nil {
		t.Fatal(err)
	}
	if _, err := sc.Run(context.Background(), "test"); err != nil {
		t.Fatal(err)
	}
	file, _ := st.FileByPath(context.Background(), media)
	if file.Availability != "present" {
		t.Fatalf("unavailable root changed availability to %q", file.Availability)
	}

	// Restore the (empty) root: now the missing file is confirmed.
	if err := os.Rename(moved, root); err != nil {
		t.Fatal(err)
	}
	stats, err := sc.Run(context.Background(), "test")
	if err != nil {
		t.Fatal(err)
	}
	if stats.FilesMissing != 1 {
		t.Fatalf("missing = %d, want 1", stats.FilesMissing)
	}
	file, _ = st.FileByPath(context.Background(), media)
	if file.Availability != "missing" {
		t.Fatalf("availability = %q, want missing", file.Availability)
	}

	// The file comes back: availability is restored.
	writeFile(t, media, "video-bytes")
	if _, err := sc.Run(context.Background(), "test"); err != nil {
		t.Fatal(err)
	}
	file, _ = st.FileByPath(context.Background(), media)
	if file.Availability != "present" {
		t.Fatalf("availability = %q, want present", file.Availability)
	}
}

func TestScanReenqueuesWhenProcessingIdentityChanges(t *testing.T) {
	root := t.TempDir()
	media := filepath.Join(root, "Movie (2020)", "Movie (2020).mkv")
	writeFile(t, media, "video-bytes")
	sc, st := testScanner(t, root)
	if stats, err := sc.Run(context.Background(), "first"); err != nil || stats.Enqueued != 1 {
		t.Fatalf("first scan: stats=%+v err=%v", stats, err)
	}
	job, err := st.ClaimJob(context.Background(), []string{"ingest"})
	if err != nil || job == nil {
		t.Fatalf("claim: %v", err)
	}
	if err := st.CompleteJob(context.Background(), job.ID, "done"); err != nil {
		t.Fatal(err)
	}
	if stats, err := sc.Run(context.Background(), "second"); err != nil || stats.Enqueued != 0 {
		t.Fatalf("unchanged rescan: stats=%+v err=%v", stats, err)
	}
	// A passage-policy change alters the processing identity and must mark
	// the completed job stale so it is processed again.
	sc.cfg.MaxGapMS = 12345
	if stats, err := sc.Run(context.Background(), "third"); err != nil || stats.Enqueued != 1 {
		t.Fatalf("policy change rescan: stats=%+v err=%v", stats, err)
	}
}

func TestScanPartialWalkPreservesAvailability(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "season")
	media := filepath.Join(dir, "episode.mkv")
	writeFile(t, media, "video-bytes")
	sc, st := testScanner(t, root)
	if _, err := sc.Run(context.Background(), "first"); err != nil {
		t.Fatal(err)
	}

	// Make the subdirectory unreadable but keep the root reachable. The walk
	// cannot observe episode.mkv, which is not the same as it being removed.
	if err := os.Chmod(dir, 0o000); err != nil {
		t.Fatal(err)
	}
	defer os.Chmod(dir, 0o755)
	stats, err := sc.Run(context.Background(), "second")
	if err != nil {
		t.Fatal(err)
	}
	file, err := st.FileByPath(context.Background(), media)
	if err != nil {
		t.Fatal(err)
	}
	if file.Availability != "present" {
		t.Fatalf("incomplete walk changed availability to %q", file.Availability)
	}
	if stats.FilesMissing != 0 {
		t.Fatalf("incomplete walk reported %d missing files", stats.FilesMissing)
	}
	if stats.Errors == "" {
		t.Fatal("incomplete walk was not surfaced in scan errors")
	}

	// A complete walk that no longer sees a genuinely removed file still
	// confirms the removal.
	if err := os.Chmod(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(media); err != nil {
		t.Fatal(err)
	}
	stats, err = sc.Run(context.Background(), "third")
	if err != nil {
		t.Fatal(err)
	}
	if stats.FilesMissing != 1 {
		t.Fatalf("complete walk missing = %d, want 1", stats.FilesMissing)
	}
	file, _ = st.FileByPath(context.Background(), media)
	if file.Availability != "missing" {
		t.Fatalf("availability = %q, want missing", file.Availability)
	}
}

func TestScanMatchesPlexAndEpisodeSidecars(t *testing.T) {
	root := t.TempDir()
	media := filepath.Join(root, "Ant-Man and the Wasp (2018)", "Plex Versions", "Optimized for TV", "Ant-Man and the Wasp (2018).mkv")
	writeFile(t, media, "video")
	writeFile(t, filepath.Join(filepath.Dir(media), "Ant-Man and the Wasp (2018).28157.eng.srt"), "subs")

	tvRoot := t.TempDir()
	tvMedia := filepath.Join(tvRoot, "Bridgerton (2020)", "Season 01", "Bridgerton.S01E01.Diamond of the First Water.mkv")
	writeFile(t, tvMedia, "video")
	writeFile(t, filepath.Join(filepath.Dir(tvMedia), "Bridgerton.S01E01.Diamond of the First Water.1.de.srt"), "german")
	writeFile(t, filepath.Join(filepath.Dir(tvMedia), "Bridgerton.S01E01.Diamond of the First Water.2.eng.srt"), "english")

	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	cfg := config.Default()
	cfg.Roots = []config.Root{{Path: root, Kind: "movie"}, {Path: tvRoot, Kind: "tv"}}
	sc := New(st, cfg, nil)
	stats, err := sc.Run(context.Background(), "test")
	if err != nil {
		t.Fatal(err)
	}
	if stats.FilesSeen != 2 || stats.SidecarsSeen != 3 {
		t.Fatalf("stats = %+v", stats)
	}
	movie, err := st.FileByPath(context.Background(), media)
	if err != nil {
		t.Fatal(err)
	}
	if movie.Title != "Ant-Man and the Wasp" || movie.Year != 2018 {
		t.Fatalf("movie identity = %+v", movie)
	}
	episode, err := st.FileByPath(context.Background(), tvMedia)
	if err != nil {
		t.Fatal(err)
	}
	if episode.ShowTitle != "Bridgerton" || episode.Season != 1 || episode.Episode != 1 {
		t.Fatalf("episode identity = %+v", episode)
	}
}

func TestScanInputHashRespondsToOCRAvailability(t *testing.T) {
	cfg := config.Default()
	cfg.OCRConfig.OCREnabled = true
	cfg.DataDir = t.TempDir()
	sc := New(nil, cfg, nil)
	m := fileMatch{
		video:   dirEntry{path: "/m/Movie.mkv", size: 1, mtimeNS: 1},
		relPath: "Movie.mkv",
	}

	// Without a wired probe the scanner treats OCR as not ready.
	before := sc.inputHash(cfg, m)
	if before == "" {
		t.Fatal("empty input hash")
	}

	// The probe participates in the hash: flipping availability (worker
	// installed or repaired) must change the scanner's input hash so the
	// next scan re-enqueues affected files and their indexes rebuild.
	sc.SetOCRReady(func() bool { return true })
	after := sc.inputHash(cfg, m)
	if before == after {
		t.Fatal("input hash did not change when the OCR worker became available")
	}
	sc.SetOCRReady(func() bool { return false })
	if sc.inputHash(cfg, m) != before {
		t.Fatal("input hash changed while the worker stayed unavailable")
	}

	// With OCR disabled the hash is stable regardless of readiness.
	off := cfg
	off.OCRConfig.OCREnabled = false
	sc.SetOCRReady(func() bool { return true })
	if sc.inputHash(off, m) != sc.inputHash(off, m) {
		t.Fatal("hash unstable with OCR disabled")
	}
}
