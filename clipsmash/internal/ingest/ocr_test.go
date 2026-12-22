package ingest

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"clipsmash/internal/config"
	"clipsmash/internal/ocr"
	"clipsmash/internal/store"
	"clipsmash/internal/subtitle"
)

// newOCRTestIngester builds an Ingester whose OCR runner executes the fake
// Python worker from testdata.
func newOCRTestIngester(t *testing.T) (*Ingester, string) {
	t.Helper()
	python, err := exec.LookPath("python3")
	if err != nil {
		t.Skip("python3 not on PATH")
	}
	wd, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	fake := "testdata/fake_worker.py"
	if _, err := os.Stat(filepath.Join(wd, fake)); err != nil {
		t.Skip("fake worker fixture missing")
	}
	st, err := store.Open(filepath.Join(t.TempDir(), "ocr.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	cfg := config.Default()
	cfg.DataDir = t.TempDir()
	ing := New(st, cfg, nil)
	ing.OCR = ocr.NewRunner(ocr.Config{
		PythonPath: python,
		WorkerPath: fake,
		Engine:     "fake",
		Timeout:    30 * time.Second,
	}, nil)
	return ing, fake
}

func TestOCRRunnerManifestContract(t *testing.T) {
	ing, _ := newOCRTestIngester(t)
	dir := t.TempDir()
	stream := filepath.Join(dir, "stream.bin")
	if err := os.WriteFile(stream, []byte("not-a-real-stream"), 0o644); err != nil {
		t.Fatal(err)
	}
	resultPath := filepath.Join(dir, "result.json")
	mf := ocr.Manifest{
		Version:   ocr.ContractVersion,
		Media:     ocr.Media{Path: dir + "/media with spaces & unicode.mkv"},
		Source:    ocr.Source{Identity: "embedded_image:7", Kind: "embedded_image", Format: "dvd_subtitle", StreamIndex: 2, Language: "en"},
		Extracted: ocr.Extracted{Path: stream, Format: extractedMpegSPU},
		Engine:    ocr.Engine{Name: "fake"},
		Output:    ocr.Output{ResultPath: resultPath, PacketTimesMS: []int64{5000, 15000}},
	}
	res, err := ing.OCR.Run(context.Background(), mf)
	if err != nil {
		t.Fatalf("run fake worker: %v", err)
	}
	if len(res.Segments) != 2 {
		t.Fatalf("segments = %d, want 2", len(res.Segments))
	}
	if res.Segments[0].Text != "alpha bravo charlie" {
		t.Fatalf("segment text = %q", res.Segments[0].Text)
	}
	// The manifest must exist next to the result and be valid JSON.
	data, err := os.ReadFile(mf.Output.ManifestPath())
	if err != nil {
		t.Fatalf("manifest not written: %v", err)
	}
	var check map[string]any
	if err := json.Unmarshal(data, &check); err != nil {
		t.Fatalf("manifest not valid json: %v", err)
	}
}

func TestOCRSourceWithFakeWorkerIndexesCues(t *testing.T) {
	ing, _ := newOCRTestIngester(t)
	// Stage a media file; the fake worker ignores it, so its content does
	// not need to be a real container.
	mediaPath := filepath.Join(t.TempDir(), "Movie (2020).mkv")
	if err := os.WriteFile(mediaPath, []byte("stub"), 0o644); err != nil {
		t.Fatal(err)
	}
	st := ing.st
	ctx := context.Background()
	up, err := st.UpsertFile(ctx, store.FileUpsert{
		Root: t.TempDir(), Kind: "movie", RelPath: "Movie (2020).mkv",
		Path: mediaPath, Size: 4, MtimeNS: 1, Title: "Movie", ScanID: 1,
	})
	if err != nil {
		t.Fatal(err)
	}
	fileID := up.ID
	src := store.SubtitleSource{
		FileID:      fileID,
		Identity:    "embedded_image:2",
		Kind:        "embedded_image",
		StreamIndex: intPtr(2),
		Format:      "dvd_subtitle",
		Language:    "en",
		Candidate:   true,
	}
	id, err := st.UpsertSubtitleSource(ctx, src)
	if err != nil {
		t.Fatal(err)
	}
	got, err := st.GetSubtitleSource(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	// ocrSource runs the fake worker against the staged input. The fake
	// worker does not read the stream, so no real ffmpeg extraction is
	// needed: call the worker contract directly instead of ocrSource
	// (which needs a real container).
	stream := filepath.Join(t.TempDir(), "stream.bin")
	if err := os.WriteFile(stream, []byte("stub"), 0o644); err != nil {
		t.Fatal(err)
	}
	mf := ocr.Manifest{
		Version:   ocr.ContractVersion,
		Media:     ocr.Media{Path: mediaPath},
		Source:    ocr.Source{Identity: got.Identity, Kind: got.Kind, Format: got.Format, StreamIndex: 2, Language: "en"},
		Extracted: ocr.Extracted{Path: stream, Format: extractedMpegSPU},
		Engine:    ocr.Engine{Name: "fake"},
		Output:    ocr.Output{ResultPath: filepath.Join(t.TempDir(), "out", "result.json")},
	}
	if err := os.MkdirAll(filepath.Dir(mf.Output.ResultPath), 0o755); err != nil {
		t.Fatal(err)
	}
	res, err := ing.OCR.Run(ctx, mf)
	if err != nil {
		t.Fatal(err)
	}
	// Map the fake worker's segments to cues and commit them like the real
	// path does.
	cues := make([]subtitle.Cue, 0, len(res.Segments))
	for _, s := range res.Segments {
		cues = append(cues, subtitle.Cue{StartMS: s.StartMS, EndMS: s.EndMS, Text: s.Text})
	}
	if err := ing.replaceIndex(ctx, got, cues); err != nil {
		t.Fatalf("replaceIndex: %v", err)
	}
	// The cue text is searchable.
	var hits int
	err = st.DB().QueryRowContext(ctx,
		`SELECT COUNT(*) FROM passage_fts WHERE passage_fts MATCH 'bravo'`).Scan(&hits)
	if err != nil {
		t.Fatal(err)
	}
	if hits != 1 {
		t.Fatalf("passages matching 'bravo' = %d, want 1", hits)
	}
	// The selected-source text is searchable through the standard path.
	if err := st.SetSelection(ctx, fileID, &got.ID, "auto", "test"); err != nil {
		t.Fatal(err)
	}
	cands, err := st.SearchCandidates(ctx, "alpha", 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(cands) == 0 {
		t.Fatal("candidate search found nothing for 'alpha'")
	}
}

func TestOCRAvailabilityGatesImageSources(t *testing.T) {
	// With OCR disabled (nil runner), image codecs must not become sources.
	st, err := store.Open(filepath.Join(t.TempDir(), "gate.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	cfg := config.Default()
	cfg.DataDir = t.TempDir()
	ing := New(st, cfg, nil)
	ok, detail := ing.ocrAvailability(context.Background())
	if ok {
		t.Fatal("availability reported ok without a runner")
	}
	if detail == "" {
		t.Fatal("empty unavailability detail")
	}
	if !strings.Contains(detail, "not configured") {
		t.Fatalf("unexpected detail %q", detail)
	}
}

func TestStagingArgvUsesMuxerMatchingTheWorkerFormat(t *testing.T) {
	// The staged stream's muxer must match what the worker expects:
	// PGS → `-f sup` (PG + PTS + DTS + segments), VobSub → `-f mpeg`
	// (MPEG-PS carrying the SPU). A mismatched muxer makes the worker
	// decode zero events and every PGS source fail OCR.
	pgs := stagingArgv("/m/f.mkv", 3, extractedSup, "/w/track.bin")
	if !slices.Contains(pgs, "sup") || slices.Contains(pgs, "mpeg") {
		t.Fatalf("PGS staging argv = %v, want the sup muxer", pgs)
	}
	vob := stagingArgv("/m/f.mkv", 2, extractedMpegSPU, "/w/track.bin")
	if !slices.Contains(vob, "mpeg") || slices.Contains(vob, "sup") {
		t.Fatalf("VobSub staging argv = %v, want the mpeg muxer", vob)
	}
	// Both shapes map the stream by index and keep paths as argv elements.
	for i, argv := range [][]string{pgs, vob} {
		streamSpec := "0:3"
		if i == 1 {
			streamSpec = "0:2"
		}
		if !slices.Contains(argv, "-map") || !slices.Contains(argv, streamSpec) {
			t.Fatalf("staging argv %v misses the stream map %s", argv, streamSpec)
		}
		if !slices.Contains(argv, "-c:s") || !slices.Contains(argv, "copy") {
			t.Fatalf("staging argv %v must stream-copy the subtitle", argv)
		}
	}
}

func TestOCRTimestampsFromFakeWorkerAreBounded(t *testing.T) {
	// A worker emitting out-of-range timestamps is rejected.
	python, err := exec.LookPath("python3")
	if err != nil {
		t.Skip("python3 not on PATH")
	}
	bad := filepath.Join(t.TempDir(), "bad_worker.py")
	script := `import json,os,sys
mf = json.load(open(sys.argv[1]))
res = {"version":1,"engine":{"name":"fake"},"stats":{},"segments":[{"start_ms":-5,"end_ms":10,"text":"x"}]}
out = mf["output"]["result_path"]
os.makedirs(os.path.dirname(out), exist_ok=True)
json.dump(res, open(out, "w"))
`
	if err := os.WriteFile(bad, []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	r := ocr.NewRunner(ocr.Config{PythonPath: python, WorkerPath: bad, Engine: "fake", Timeout: 20 * time.Second}, nil)
	dir := t.TempDir()
	mf := ocr.Manifest{
		Version:   ocr.ContractVersion,
		Extracted: ocr.Extracted{Path: filepath.Join(dir, "s.bin")},
		Output:    ocr.Output{ResultPath: filepath.Join(dir, "r.json")},
	}
	if err := os.WriteFile(mf.Extracted.Path, []byte("x"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := r.Run(context.Background(), mf); err == nil {
		t.Fatal("worker with negative timestamps was accepted")
	}
}
