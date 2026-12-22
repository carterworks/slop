package ingest

// End-to-end integration tests for the OCR subsystem (image subtitles,
// PGS/VobSub). The media fixtures are generated locally: a hand-built DVD
// sub-picture byte stream is wrapped as MPEG-PS and muxed into an MKV next
// to generated h264 video, so no real media or network access is needed.
//
// Fixture shape note: ffmpeg cannot encode text subtitles to bitmaps
// ("Subtitle encoding currently only possible from text to text or bitmap
// to bitmap"), so the bitmap stream is constructed byte by byte and
// muxed with -c:s copy. The wrapping mimics ffmpeg's own mpeg-muxer output
// for a dvd_subtitle stream (MPEG-1-style PES packets on private stream 1
// with a tick prefix and substream id), which is what both ffmpeg's
// demuxer and the worker's parser accept.

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"clipsmash/internal/config"
	"clipsmash/internal/ocr"
	"clipsmash/internal/scan"
	"clipsmash/internal/store"
)

func requirePython3(t *testing.T) string {
	t.Helper()
	python, err := exec.LookPath("python3")
	if err != nil {
		t.Skip("python3 not on PATH (run under nix-shell -p python3)")
	}
	return python
}

// e2eEncodeRow emits DVD sub-picture 2-bit RLE for one row. Runs are
// single-nibble codes 4*len+color (len 1..3, always >= 2 so the decoder's
// terminator check stops immediately); pixels beyond colors are background
// (0). An odd nibble count is padded with a zero nibble that decodes as
// background fill.
func e2eEncodeRow(width int, colors []int) []byte {
	var nibbles []byte
	for col := 0; col < width; {
		c := 0
		if col < len(colors) {
			c = colors[col]
		}
		r := 1
		for col+r < width && r < 3 {
			next := 0
			if col+r < len(colors) {
				next = colors[col+r]
			}
			if next != c {
				break
			}
			r++
		}
		nibbles = append(nibbles, byte(4*r+c))
		col += r
	}
	if len(nibbles)%2 == 1 {
		nibbles = append(nibbles, 0)
	}
	out := make([]byte, len(nibbles)/2)
	for i := 0; i < len(nibbles); i += 2 {
		out[i/2] = nibbles[i]<<4 | nibbles[i+1]
	}
	return out
}

// e2eBuildSPU builds one DVD sub-picture unit: a width x height frame whose
// row colors come from rowColors (nil = all background), plus two control
// blocks (display starts at the packet PTS, stops durationMS later).
func e2eBuildSPU(width, height int, rowColors func(y int) []int, durationMS int) []byte {
	var rle []byte
	var fieldOffsets []int
	for half := 0; half < 2; half++ {
		fieldOffsets = append(fieldOffsets, len(rle))
		for y := half; y < height; y += 2 {
			var colors []int
			if rowColors != nil {
				colors = rowColors(y)
			}
			rle = append(rle, e2eEncodeRow(width, colors)...)
		}
	}
	firstCTL := 4 + len(rle)

	var ctl []byte
	put := func(b ...byte) { ctl = append(ctl, b...) }
	put(0x00, 0x00)       // first block: date 0 (show at packet PTS)
	put(0x00, 0x00)       // next offset, patched below
	put(0x03, 0x00, 0x30) // colormap
	put(0x04, 0xFF, 0xF0) // alpha: colors 1-3 opaque, 0 transparent
	put(0x05,
		byte(0), byte((width-1)>>8), byte(width-1),
		byte(0), byte((height-1)>>8), byte(height-1))
	put(0x06, byte(fieldOffsets[0]>>8), byte(fieldOffsets[0]), byte(fieldOffsets[1]>>8), byte(fieldOffsets[1]))
	put(0x01)
	put(0xFF)
	// Control offsets are absolute within the SPU: point the first block's
	// next-offset at the second block.
	binary.BigEndian.PutUint16(ctl[2:4], uint16(firstCTL+len(ctl)))
	date := (durationMS*90 + 1023) / 1024 // date is in 1/1024 s units
	put(byte(date>>8), byte(date))
	put(0x00, 0x00) // second block: next offset 0 -> scan to 0xFF
	put(0x02)
	put(0xFF)

	total := firstCTL + len(ctl)
	spu := make([]byte, 0, total)
	spu = append(spu, byte(total>>8), byte(total), byte(firstCTL>>8), byte(firstCTL))
	spu = append(spu, rle...)
	spu = append(spu, ctl...)
	return spu
}

// e2eMpegPS wraps SPUs as an MPEG-PS stream: MPEG-1-style pack headers and
// one PES packet per SPU on private stream 1, shaped exactly like ffmpeg's
// mpeg-muxer output for a dvd_subtitle stream (0x21 PTS-flag byte, flags,
// header length, a 4-byte tick, the substream id 0x20, then the SPU). That
// shape satisfies both ffmpeg's demuxer probe (check_pes needs the marker
// bytes) and the worker's parser (the unit is matched at lead offset 5).
func e2eMpegPS(spus [][]byte) []byte {
	packHeader := []byte{
		0x00, 0x00, 0x01, 0xBA,
		0x21, 0x00, 0x01, 0x00, 0x01, // SCR=0, MPEG-1
		0x01, 0xC9, 0xF8, // mux rate
	}
	var out []byte
	out = append(out, packHeader...)
	out = append(out, 0x00, 0x00, 0x01, 0xBB, 0x00, 0x08, // system header
		0x01, 0xC9, 0xF8, // rate
		0x22,       // bounds flags
		0xE0, 0xE8, // video stream bound
		0xBD, 0xE0) // private stream bound
	for _, spu := range spus {
		out = append(out, packHeader...)
		payload := append([]byte{0x21, 0x00, 0x03, 0x5f, 0x91, 0x20}, spu...)
		out = append(out, 0x00, 0x00, 0x01, 0xBD, byte(len(payload)>>8), byte(len(payload)))
		out = append(out, payload...)
	}
	return out
}

// e2eWriteSpuFixture writes an MPEG-PS file carrying n dvd_subtitle SPUs:
// a dark bar on a transparent background, structurally valid for both
// ffmpeg and the worker's decoder.
func e2eWriteSpuFixture(t *testing.T, path string, n int) {
	t.Helper()
	bar := e2eBuildSPU(64, 32, func(y int) []int {
		colors := make([]int, 64)
		for x := 8; x < 56; x++ {
			colors[x] = 1
		}
		return colors
	}, 2000)
	spus := make([][]byte, 0, n)
	for i := 0; i < n; i++ {
		spus = append(spus, bar)
	}
	if err := os.WriteFile(path, e2eMpegPS(spus), 0o644); err != nil {
		t.Fatal(err)
	}
}

// e2eStream is the ffprobe stream summary the fixture checks need.
type e2eStream struct {
	Index     int    `json:"index"`
	CodecName string `json:"codec_name"`
	CodecType string `json:"codec_type"`
}

func e2eProbeStreams(t *testing.T, mediaPath string) []e2eStream {
	t.Helper()
	cmd := exec.Command("ffprobe", "-v", "error",
		"-show_entries", "stream=index,codec_name,codec_type", "-of", "json", mediaPath)
	var stdout, stderr strings.Builder
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		t.Skipf("ffprobe %s: %v\n%s", mediaPath, err, stderr.String())
	}
	var res struct {
		Streams []e2eStream `json:"streams"`
	}
	if err := json.Unmarshal([]byte(stdout.String()), &res); err != nil {
		t.Skipf("ffprobe output unreadable: %v", err)
	}
	return res.Streams
}

// e2eMuxImageMKV generates the media fixture: generated h264 video plus the
// hand-built dvd_subtitle stream copied in from the MPEG-PS file. Skips
// when ffmpeg refuses the (somewhat exotic) mux instead of failing the run.
func e2eMuxImageMKV(t *testing.T, spuPath, outPath string) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(outPath), 0o755); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command("ffmpeg",
		"-v", "error", "-nostdin", "-y",
		"-f", "lavfi", "-i", "color=c=blue:s=320x240:d=6:r=10",
		"-i", spuPath,
		"-map", "0:v", "-map", "1:s",
		"-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
		"-c:s", "copy", outPath)
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Skipf("ffmpeg refused to mux the hand-built SPU stream: %v\n%s", err, out)
	}
	found := false
	for _, s := range e2eProbeStreams(t, outPath) {
		if s.CodecType == "subtitle" && s.CodecName == "dvd_subtitle" {
			found = true
		}
	}
	if !found {
		t.Skipf("muxed MKV has no dvd_subtitle stream (streams %+v)", e2eProbeStreams(t, outPath))
	}
}

// e2ePacketAnchors probes subtitle packet positions and PTS values, mirroring
// the ingester's own packetAnchors probe.
func e2ePacketAnchors(t *testing.T, mediaPath string, streamIndex int) map[int64]int64 {
	t.Helper()
	cmd := exec.Command("ffprobe", "-v", "error",
		"-select_streams", "1", "-show_entries", "packet=pts_time,pos", "-of", "json", mediaPath)
	var stdout strings.Builder
	var stderr strings.Builder
	cmd.Stdout = &stdout
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		t.Skipf("packet probe: %v %s", err, stderr.String())
	}
	var res struct {
		Packets []struct {
			PtsTime string `json:"pts_time"`
			Pos     string `json:"pos"`
		} `json:"packets"`
	}
	if err := json.Unmarshal([]byte(stdout.String()), &res); err != nil {
		t.Fatalf("parse packet times: %v", err)
	}
	out := make(map[int64]int64)
	for _, p := range res.Packets {
		if p.PtsTime == "" || p.PtsTime == "N/A" || p.Pos == "" || p.Pos == "N/A" {
			continue
		}
		var secs float64
		if _, err := fmt.Sscanf(p.PtsTime, "%f", &secs); err != nil || secs < 0 {
			continue
		}
		pos, err := strconv.ParseInt(p.Pos, 10, 64)
		if err != nil || pos < 0 {
			continue
		}
		out[pos] = int64(secs * 1000)
	}
	return out
}

// e2eEnableOCR turns the fixture's config into an OCR-enabled one using the
// fake testdata worker and rebuilds the scanner/ingester to pick it up.
func e2eEnableOCR(t *testing.T, f *ingestFixture, python, worker string) {
	t.Helper()
	f.cfg.OCRConfig = config.OCRConfig{
		OCREnabled:        true,
		OCRPythonPath:     python,
		OCRWorkerPath:     worker,
		OCREngine:         "fake",
		OCRTimeoutSeconds: 60,
	}
	f.scanner = scan.New(f.st, f.cfg, nil)
	f.ingester = New(f.st, f.cfg, nil)
	f.ingester.OCR = ocr.NewRunner(ocr.Config{
		PythonPath: python,
		WorkerPath: worker,
		Engine:     "fake",
		Timeout:    60 * time.Second,
	}, nil)
}

func TestE2EImageTrackBecomesSearchable(t *testing.T) {
	requireFFmpeg(t)
	python := requirePython3(t)
	dir := t.TempDir()
	spuPath := filepath.Join(dir, "spu.mpg")
	e2eWriteSpuFixture(t, spuPath, 16)
	ctx := context.Background()

	t.Run("real worker decodes staged stream", func(t *testing.T) {
		runner := ocr.NewRunner(ocr.Config{
			PythonPath: python,
			WorkerPath: filepath.Join("..", "..", "worker", "ocr", "worker.py"),
			Engine:     "tesseract",
			Timeout:    120 * time.Second,
		}, nil)
		// The real worker needs Pillow and tesseract on PATH; the
		// availability probe is the honest gate for both.
		if avail := runner.Check(ctx, true); !avail.OK {
			t.Skipf("real OCR worker not runnable: %s", avail.Detail)
		}

		mkv := filepath.Join(dir, "real", "Movie (2020).mkv")
		e2eMuxImageMKV(t, spuPath, mkv)

		// Extract the subtitle stream exactly like ocrSource does.
		staged := filepath.Join(dir, "real", "staged.bin")
		runFFmpeg(t,
			"-v", "error", "-nostdin", "-y",
			"-i", mkv, "-map", "0:1", "-c:s", "copy", "-f", "mpeg", staged)
		if info, err := os.Stat(staged); err != nil || info.Size() == 0 {
			t.Skipf("staged stream missing or empty (stat err %v)", err)
		}

		resultPath := filepath.Join(dir, "real", "result.json")
		mf := ocr.Manifest{
			Version: ocr.ContractVersion,
			Media:   ocr.Media{Path: mkv, DurationMS: 6000},
			Source: ocr.Source{
				Identity: "embedded_image:1", Kind: "embedded_image",
				Format: "dvd_subtitle", StreamIndex: 1,
			},
			Extracted: ocr.Extracted{Path: staged, Format: extractedMpegSPU},
			Engine:    ocr.Engine{Name: "tesseract"},
			Output: ocr.Output{
				ResultPath:    resultPath,
				PacketAnchors: e2ePacketAnchors(t, mkv, 1),
			},
		}
		res, err := runner.Run(ctx, mf)
		if err != nil {
			t.Fatalf("real worker over hand-built stream: %v", err)
		}
		if res.Version != ocr.ContractVersion {
			t.Fatalf("result version %d", res.Version)
		}
		if res.Stats.EventsDecoded <= 0 {
			t.Fatalf("worker decoded no events: %+v", res.Stats)
		}
		if len(res.Segments) > res.Stats.EventsDecoded {
			t.Fatalf("more segments (%d) than decoded events (%d)",
				len(res.Segments), res.Stats.EventsDecoded)
		}
		for i, s := range res.Segments {
			if s.StartMS < 0 || s.EndMS < s.StartMS {
				t.Fatalf("segment %d has invalid interval %d..%d", i, s.StartMS, s.EndMS)
			}
		}
	})

	t.Run("fake worker full ingest", func(t *testing.T) {
		f := newIngestFixture(t)
		e2eEnableOCR(t, f, python, "testdata/fake_worker.py")

		media := filepath.Join(f.root, "Movie (2020)", "Movie (2020).mkv")
		e2eMuxImageMKV(t, spuPath, media)
		if _, err := f.scanner.Run(ctx, "test"); err != nil {
			t.Fatal(err)
		}
		file, err := f.st.FileByPath(ctx, media)
		if err != nil {
			t.Fatalf("file not catalogued: %v", err)
		}
		detail, err := f.ingester.Run(ctx, file.ID, false)
		if err != nil {
			t.Fatalf("ingest: %v (detail %q)", err, detail)
		}
		if !strings.Contains(detail, "indexed 1/1") {
			t.Fatalf("unexpected detail %q", detail)
		}

		// The image track became an embedded_image source, was indexed with
		// the fake worker's two cues, and is the selected source.
		sources, err := f.st.ListSubtitleSources(ctx, file.ID)
		if err != nil {
			t.Fatal(err)
		}
		if len(sources) != 1 {
			t.Fatalf("sources = %+v, want exactly the image track", sources)
		}
		src := sources[0]
		if src.Kind != "embedded_image" || src.Identity != "embedded_image:1" {
			t.Fatalf("source = %+v", src)
		}
		if src.Status != "indexed" || src.CueCount != 2 || src.Error != "" {
			t.Fatalf("source after ingest = %+v", src)
		}
		sel, err := f.st.GetSelection(ctx, file.ID)
		if err != nil || sel.SourceID == nil || *sel.SourceID != src.ID {
			t.Fatalf("selection = %+v err=%v (want the image source)", sel, err)
		}

		// The OCR-derived text is searchable through the standard path.
		cands, err := f.st.SearchCandidates(ctx, "alpha", 10)
		if err != nil {
			t.Fatal(err)
		}
		if len(cands) == 0 {
			t.Fatal("no passage found for 'alpha'")
		}

		// The file classifies as searchable.
		files, err := f.st.FilesWithStatus(ctx)
		if err != nil {
			t.Fatal(err)
		}
		var status string
		var textSources, imageStreams int
		for _, fs := range files {
			if fs.File.ID == file.ID {
				status = fs.Status
				textSources, imageStreams = fs.TextSourceCount, fs.ImageStreamCount
			}
		}
		if status != "searchable" {
			t.Fatalf("file status = %q, want searchable", status)
		}
		if textSources != 1 || imageStreams != 0 {
			t.Fatalf("coverage: textSources=%d imageStreams=%d, want 1/0", textSources, imageStreams)
		}
	})
}

func TestE2EOCRDisabledKeepsImageOnly(t *testing.T) {
	requireFFmpeg(t)
	dir := t.TempDir()
	spuPath := filepath.Join(dir, "spu.mpg")
	e2eWriteSpuFixture(t, spuPath, 16)

	// Default config: OCR disabled (no runner), so the image track must not
	// become a source and no Python is needed.
	f := newIngestFixture(t)
	if f.ingester.OCR != nil {
		t.Fatal("default ingester must not have an OCR runner")
	}
	media := filepath.Join(f.root, "Movie (2020).mkv")
	e2eMuxImageMKV(t, spuPath, media)
	ctx := context.Background()
	if _, err := f.scanner.Run(ctx, "test"); err != nil {
		t.Fatal(err)
	}
	file, err := f.st.FileByPath(ctx, media)
	if err != nil {
		t.Fatalf("file not catalogued: %v", err)
	}
	detail, err := f.ingester.Run(ctx, file.ID, false)
	if err != nil {
		t.Fatalf("ingest without OCR must complete: %v (detail %q)", err, detail)
	}

	sources, err := f.st.ListSubtitleSources(ctx, file.ID)
	if err != nil {
		t.Fatal(err)
	}
	for _, src := range sources {
		if src.Kind == "embedded_image" {
			t.Fatalf("embedded_image source created with OCR disabled: %+v", src)
		}
	}
	files, err := f.st.FilesWithStatus(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var status string
	var imageStreams int
	for _, fs := range files {
		if fs.File.ID == file.ID {
			status, imageStreams = fs.Status, fs.ImageStreamCount
		}
	}
	if status != "image_only" {
		t.Fatalf("file status = %q, want image_only", status)
	}
	if imageStreams != 1 {
		t.Fatalf("image stream count = %d, want 1", imageStreams)
	}
}

const e2eFailingWorkerScript = `import json, sys
if "--check" in sys.argv:
    print(json.dumps({"ok": True, "engines": ["fake"]}))
    raise SystemExit(0)
sys.stderr.write("simulated ocr engine failure\n")
sys.exit(1)
`

func TestE2EOCRFailureMarksSourceFailedAndStaysRetryable(t *testing.T) {
	requireFFmpeg(t)
	python := requirePython3(t)
	dir := t.TempDir()
	spuPath := filepath.Join(dir, "spu.mpg")
	e2eWriteSpuFixture(t, spuPath, 16)

	worker := filepath.Join(dir, "failing_worker.py")
	if err := os.WriteFile(worker, []byte(e2eFailingWorkerScript), 0o755); err != nil {
		t.Fatal(err)
	}

	f := newIngestFixture(t)
	e2eEnableOCR(t, f, python, worker)
	media := filepath.Join(f.root, "Movie (2020).mkv")
	e2eMuxImageMKV(t, spuPath, media)
	ctx := context.Background()
	if _, err := f.scanner.Run(ctx, "test"); err != nil {
		t.Fatal(err)
	}
	file, err := f.st.FileByPath(ctx, media)
	if err != nil {
		t.Fatalf("file not catalogued: %v", err)
	}

	// A worker crash is recorded on the source and returned as an error so
	// the job retries (transient failures are common on network shares).
	detail, err := f.ingester.Run(ctx, file.ID, false)
	if err == nil {
		t.Fatalf("ingest must fail when the only candidate source fails (detail %q)", detail)
	}
	if !strings.Contains(err.Error(), "failed") {
		t.Fatalf("error should mention failures: %v", err)
	}
	if !strings.Contains(detail, "failed") {
		t.Fatalf("detail should mention failures: %q", detail)
	}

	sources, err := f.st.ListSubtitleSources(ctx, file.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(sources) != 1 {
		t.Fatalf("sources = %+v, want the single failed image source", sources)
	}
	src := sources[0]
	if src.Kind != "embedded_image" || src.Status != "failed" {
		t.Fatalf("source = %+v, want failed embedded_image", src)
	}
	if src.Error == "" || !strings.Contains(src.Error, "simulated ocr engine failure") {
		t.Fatalf("source error = %q, want the worker's stderr", src.Error)
	}

	files, err := f.st.FilesWithStatus(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, fs := range files {
		if fs.File.ID == file.ID && fs.Status != "failed" {
			t.Fatalf("file status = %q, want failed", fs.Status)
		}
	}
}

const e2eSleepingWorkerScript = `import json, sys, time
if "--check" in sys.argv:
    print(json.dumps({"ok": True, "engines": ["fake"]}))
    raise SystemExit(0)
time.sleep(30)  # killed by the runner's deadline long before this returns
`

func TestE2EOCRTimeoutCancellation(t *testing.T) {
	requireFFmpeg(t)
	python := requirePython3(t)
	dir := t.TempDir()
	spuPath := filepath.Join(dir, "spu.mpg")
	e2eWriteSpuFixture(t, spuPath, 16)

	worker := filepath.Join(dir, "sleeping_worker.py")
	if err := os.WriteFile(worker, []byte(e2eSleepingWorkerScript), 0o755); err != nil {
		t.Fatal(err)
	}

	f := newIngestFixture(t)
	e2eEnableOCR(t, f, python, worker)
	f.cfg.OCRConfig.OCRTimeoutSeconds = 1
	f.scanner = scan.New(f.st, f.cfg, nil)
	f.ingester = New(f.st, f.cfg, nil)
	f.ingester.OCR = ocr.NewRunner(ocr.Config{
		PythonPath: python, WorkerPath: worker, Engine: "fake",
		Timeout: time.Second,
	}, nil)

	media := filepath.Join(f.root, "Movie (2020).mkv")
	e2eMuxImageMKV(t, spuPath, media)
	ctx := context.Background()
	if _, err := f.scanner.Run(ctx, "test"); err != nil {
		t.Fatal(err)
	}
	file, err := f.st.FileByPath(ctx, media)
	if err != nil {
		t.Fatalf("file not catalogued: %v", err)
	}

	// A hung worker must not hold the job: the runner deadline (1s) cancels
	// it, the ingest fails fast, and the failure names the cancellation.
	// Ingester.Run wraps the worker error into the generic retryable
	// "no candidate subtitle source could be indexed" error, so the
	// cancellation message itself is asserted on the source row and on the
	// direct ocrSource call below.
	start := time.Now()
	_, runErr := f.ingester.Run(ctx, file.ID, false)
	if elapsed := time.Since(start); elapsed > 5*time.Second {
		t.Fatalf("ingest took %s with a 1s worker deadline; worker was not canceled", elapsed)
	}
	if runErr == nil {
		t.Fatal("ingest must fail when the worker is canceled")
	}
	sources, err := f.st.ListSubtitleSources(ctx, file.ID)
	if err != nil {
		t.Fatal(err)
	}
	if len(sources) != 1 || sources[0].Status != "failed" {
		t.Fatalf("sources = %+v, want one failed image source", sources)
	}
	if msg := sources[0].Error; !strings.Contains(msg, "canceled") && !strings.Contains(msg, "deadline") {
		t.Fatalf("source error = %q, want a cancellation message", msg)
	}

	// The direct OCR path surfaces the exact cancellation error.
	_, ocrErr := f.ingester.ocrSource(ctx, file, &sources[0])
	if ocrErr == nil {
		t.Fatal("ocrSource must fail for a canceled worker")
	}
	if msg := ocrErr.Error(); !strings.Contains(msg, "canceled") || !strings.Contains(msg, "deadline") {
		t.Fatalf("ocrSource error = %q, want context deadline cancellation", msg)
	}
}

func TestProcessingIdentityChangesWithOCREngine(t *testing.T) {
	cfgWith := func(enabled bool, engine string) config.Config {
		cfg := config.Default()
		cfg.OCRConfig.OCREnabled = enabled
		cfg.OCRConfig.OCREngine = engine
		return cfg
	}
	cases := []struct {
		name  string
		cfg   config.Config
		ready bool
	}{
		{"ocr off", cfgWith(false, "tesseract"), false},
		{"tesseract", cfgWith(true, "tesseract"), true},
		{"paddleocr", cfgWith(true, "paddleocr"), true},
	}
	seen := make(map[string]string, len(cases))
	for _, tc := range cases {
		id := scan.ProcessingIdentity(tc.cfg, tc.ready)
		if prev, dup := seen[id]; dup {
			t.Errorf("%s: identity %s already produced by %s", tc.name, id, prev)
		}
		seen[id] = tc.name
	}
	if len(seen) != len(cases) {
		t.Fatalf("got %d distinct identities, want %d", len(seen), len(cases))
	}
	// Availability participates in the identity when OCR is enabled: a
	// worker that becomes available or unavailable must change the
	// identity so the scanner re-enqueues affected files (this is the
	// recovery path after installing or repairing the worker).
	if scan.ProcessingIdentity(cfgWith(true, "tesseract"), true) ==
		scan.ProcessingIdentity(cfgWith(true, "tesseract"), false) {
		t.Fatal("availability flip did not change the OCR-enabled identity")
	}
	// When OCR is disabled the identity is stable regardless of readiness.
	if scan.ProcessingIdentity(cfgWith(false, "tesseract"), true) !=
		scan.ProcessingIdentity(cfgWith(false, "tesseract"), false) {
		t.Fatal("ocr_ready leaked into the disabled-OCR identity")
	}
}

// TestE2EOCRFailureWithUsableTextTrackStaysRetryable covers the settlement
// rule: an OCR failure must not settle the file's index state even when a
// text track is usable, because the settled input hash would never retry
// the image source (leaving it permanently failed and unavailable for
// manual selection).
func TestE2EOCRFailureWithUsableTextTrackStaysRetryable(t *testing.T) {
	requireFFmpeg(t)
	python := requirePython3(t)
	dir := t.TempDir()
	spuPath := filepath.Join(dir, "spu.mpg")
	e2eWriteSpuFixture(t, spuPath, 16)

	worker := filepath.Join(dir, "failing_worker.py")
	if err := os.WriteFile(worker, []byte(e2eFailingWorkerScript), 0o755); err != nil {
		t.Fatal(err)
	}

	f := newIngestFixture(t)
	e2eEnableOCR(t, f, python, worker)
	media := filepath.Join(f.root, "Movie (2020).mkv")
	e2eMuxImageMKV(t, spuPath, media)
	srt := filepath.Join(f.root, "Movie (2020).en.srt")
	if err := os.WriteFile(srt, []byte("1\n00:00:01,000 --> 00:00:02,000\nSome spoken words\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	if _, err := f.scanner.Run(ctx, "test"); err != nil {
		t.Fatal(err)
	}
	file, err := f.st.FileByPath(ctx, media)
	if err != nil {
		t.Fatalf("file not catalogued: %v", err)
	}

	// The text track indexes; the image track fails. The file's index
	// state must NOT become current (SetIndexState skipped), so a retry
	// (or the next scan after the worker is repaired) re-runs the OCR.
	detail, err := f.ingester.Run(ctx, file.ID, false)
	if err == nil {
		t.Fatalf("ingest must stay retryable while an OCR source fails (detail %q)", detail)
	}
	if !strings.Contains(err.Error(), "image subtitle source") {
		t.Fatalf("error should name the OCR failure: %v", err)
	}
	fresh, err := f.st.GetFile(ctx, file.ID)
	if err != nil {
		t.Fatal(err)
	}
	want := scan.ProcessingIdentity(f.cfg, true)
	if fresh.IndexVersion == want {
		t.Fatalf("index state recorded as current despite the OCR failure (version %q)", fresh.IndexVersion)
	}

	sources, err := f.st.ListSubtitleSources(ctx, file.ID)
	if err != nil {
		t.Fatal(err)
	}
	var textSrc, imgSrc *store.SubtitleSource
	for i := range sources {
		switch sources[i].Kind {
		case "sidecar":
			textSrc = &sources[i]
		case "embedded_image":
			imgSrc = &sources[i]
		}
	}
	if textSrc == nil || textSrc.Status != "indexed" {
		t.Fatalf("text source = %+v, want indexed", textSrc)
	}
	if imgSrc == nil || imgSrc.Status != "failed" {
		t.Fatalf("image source = %+v, want failed", imgSrc)
	}

	// The text track remains searchable while the OCR source is pending.
	files, err := f.st.FilesWithStatus(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for _, fs := range files {
		if fs.File.ID == file.ID && fs.Status != "searchable" {
			t.Fatalf("file status = %q, want searchable (text track usable)", fs.Status)
		}
	}

	// Repairing the worker (fake ok worker) and re-running the ingest
	// completes the OCR and marks the file's index state current.
	goodWorker := filepath.Join(dir, "fake_worker.py")
	if _, err := os.Stat("testdata/fake_worker.py"); err == nil {
		data, err := os.ReadFile("testdata/fake_worker.py")
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(goodWorker, data, 0o755); err != nil {
			t.Fatal(err)
		}
		e2eEnableOCR(t, f, python, goodWorker)
		if _, err := f.ingester.Run(ctx, file.ID, false); err != nil {
			t.Fatalf("ingest after repair: %v", err)
		}
		repaired, err := f.st.GetFile(ctx, file.ID)
		if err != nil {
			t.Fatal(err)
		}
		want = scan.ProcessingIdentity(f.cfg, true)
		if repaired.IndexVersion != want {
			t.Fatalf("index version = %q, want %q after repair", repaired.IndexVersion, want)
		}
		repairedSrc, err := f.st.GetSubtitleSource(ctx, imgSrc.ID)
		if err != nil {
			t.Fatal(err)
		}
		if repairedSrc.Status != "indexed" {
			t.Fatalf("image source status = %q, want indexed after repair", repairedSrc.Status)
		}
	}
}
