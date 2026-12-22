package ocr

// End-to-end tests for the Runner <-> Python worker subprocess contract.
// Tests that need a Python interpreter skip when python3 is absent; they are
// run under `nix-shell -p python3` in addition to the default test host.

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func requirePython3(t *testing.T) string {
	t.Helper()
	python, err := exec.LookPath("python3")
	if err != nil {
		t.Skip("python3 not on PATH (run under nix-shell -p python3)")
	}
	return python
}

func TestRunnerCheckReportsMissingWorker(t *testing.T) {
	ctx := context.Background()

	// A nonexistent worker script is reported as unavailable before any
	// subprocess is spawned.
	r := NewRunner(Config{
		PythonPath: "python3",
		WorkerPath: filepath.Join(t.TempDir(), "does-not-exist", "worker.py"),
		Engine:     "tesseract",
	}, nil)
	avail := r.Check(ctx, true)
	if avail.OK {
		t.Fatalf("Check reported ok for a missing worker: %+v", avail)
	}
	if !strings.Contains(avail.Detail, "worker not found") {
		t.Fatalf("detail %q, want a worker-not-found message", avail.Detail)
	}

	// A present worker with a broken interpreter fails the probe itself.
	worker := filepath.Join(t.TempDir(), "worker.py")
	if err := os.WriteFile(worker, []byte("print('unused')\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	r2 := NewRunner(Config{
		PythonPath: "/nonexistent/python",
		WorkerPath: worker,
		Engine:     "tesseract",
	}, nil)
	avail2 := r2.Check(ctx, true)
	if avail2.OK {
		t.Fatalf("Check reported ok for a broken interpreter: %+v", avail2)
	}
	if !strings.Contains(avail2.Detail, "worker check failed") {
		t.Fatalf("detail %q, want a worker check failure", avail2.Detail)
	}
	if avail2.Worker != worker {
		t.Fatalf("availability.Worker = %q, want %q", avail2.Worker, worker)
	}
}

// e2eFakeWorkerScript emits one fixed segment; paths travel in the manifest,
// never in the command line.
const e2eFakeWorkerScript = `import json, os, sys
if "--check" in sys.argv:
    print(json.dumps({"ok": True, "engines": ["fake"]}))
    raise SystemExit(0)
mf = json.load(open(sys.argv[1], encoding="utf-8"))
res = {
    "version": 1,
    "language": "en",
    "engine": {"name": "fake"},
    "stats": {"events_decoded": 1, "events_ocr": 1, "duration_ms": 1},
    "segments": [
        {"start_ms": 10000, "end_ms": 12000, "text": "alpha bravo charlie"},
    ],
}
out = mf["output"]["result_path"]
os.makedirs(os.path.dirname(out), exist_ok=True)
with open(out, "w", encoding="utf-8") as f:
    json.dump(res, f, ensure_ascii=False)
`

func TestRunnerManifestRoundTripAdversarialPaths(t *testing.T) {
	python := requirePython3(t)
	ctx := context.Background()
	dir := t.TempDir()

	// Media path with spaces, an ampersand, and unicode.
	mediaDir := filepath.Join(dir, "Film & Film (2020)")
	if err := os.MkdirAll(mediaDir, 0o755); err != nil {
		t.Fatal(err)
	}
	media := filepath.Join(mediaDir, "un title é.mkv")
	if err := os.WriteFile(media, []byte("stub media bytes"), 0o644); err != nil {
		t.Fatal(err)
	}

	// Extracted input and result in directories with adversarial names too.
	streamDir := filepath.Join(dir, "staged streams dir")
	if err := os.MkdirAll(streamDir, 0o755); err != nil {
		t.Fatal(err)
	}
	stream := filepath.Join(streamDir, "stream é.bin")
	if err := os.WriteFile(stream, []byte("stub stream bytes"), 0o644); err != nil {
		t.Fatal(err)
	}

	// The worker script itself lives in a directory with spaces: it must be
	// passed as a clean argv element, never through a shell.
	workerDir := filepath.Join(dir, "worker dir & more")
	if err := os.MkdirAll(workerDir, 0o755); err != nil {
		t.Fatal(err)
	}
	worker := filepath.Join(workerDir, "fake worker.py")
	if err := os.WriteFile(worker, []byte(e2eFakeWorkerScript), 0o755); err != nil {
		t.Fatal(err)
	}

	resultPath := filepath.Join(dir, "ocr out & results é", "result é.json")
	mf := Manifest{
		Version: ContractVersion,
		Media:   Media{Path: media, DurationMS: 6000},
		Source: Source{
			Identity: "embedded_image:1", Kind: "embedded_image",
			Format: "dvd_subtitle", StreamIndex: 1,
		},
		Extracted: Extracted{Path: stream, Format: "mpeg-spu"},
		Engine:    Engine{Name: "fake"},
		Output:    Output{ResultPath: resultPath, PacketTimesMS: []int64{5000, 15000}},
	}
	r := NewRunner(Config{PythonPath: python, WorkerPath: worker, Engine: "fake", Timeout: time.Minute}, nil)
	res, err := r.Run(ctx, mf)
	if err != nil {
		t.Fatalf("run fake worker over adversarial paths: %v", err)
	}
	if len(res.Segments) != 1 || res.Segments[0].Text != "alpha bravo charlie" {
		t.Fatalf("segments = %+v, want the worker's fixed output", res.Segments)
	}

	// The manifest written next to the result round-trips the paths exactly:
	// this is the regression test for subprocess hygiene (paths travel in
	// JSON, never as shell-interpolated argv).
	data, err := os.ReadFile(mf.Output.ManifestPath())
	if err != nil {
		t.Fatalf("manifest not written: %v", err)
	}
	var got Manifest
	if err := json.Unmarshal(data, &got); err != nil {
		t.Fatalf("manifest not valid json: %v", err)
	}
	if got.Media.Path != mf.Media.Path {
		t.Fatalf("media path round trip: %q, want %q", got.Media.Path, mf.Media.Path)
	}
	if got.Extracted.Path != mf.Extracted.Path {
		t.Fatalf("extracted path round trip: %q, want %q", got.Extracted.Path, mf.Extracted.Path)
	}
	if got.Output.ResultPath != mf.Output.ResultPath {
		t.Fatalf("result path round trip: %q, want %q", got.Output.ResultPath, mf.Output.ResultPath)
	}
	if got.Source.Identity != mf.Source.Identity || got.Source.StreamIndex != mf.Source.StreamIndex {
		t.Fatalf("source round trip: %+v", got.Source)
	}
	if got.Version != ContractVersion {
		t.Fatalf("manifest version %d, want %d", got.Version, ContractVersion)
	}
}

// TestRunnerUvInvocation exercises the uv launcher path: `uv run worker.py`
// must reach the script through the configured interpreter arguments. The
// fake worker carries no inline script metadata, so uv runs it in the
// environment interpreter without installing anything.
func TestRunnerUvInvocation(t *testing.T) {
	if _, err := exec.LookPath("uv"); err != nil {
		t.Skip("uv not on PATH (run under nix-shell -p uv)")
	}
	ctx := context.Background()
	dir := t.TempDir()
	worker := filepath.Join(dir, "fake worker.py")
	if err := os.WriteFile(worker, []byte(e2eFakeWorkerScript), 0o755); err != nil {
		t.Fatal(err)
	}
	stream := filepath.Join(dir, "stream.bin")
	if err := os.WriteFile(stream, []byte("stub"), 0o644); err != nil {
		t.Fatal(err)
	}
	resultPath := filepath.Join(dir, "result.json")
	mf := Manifest{
		Version:   ContractVersion,
		Media:     Media{Path: filepath.Join(dir, "media.mkv")},
		Source:    Source{Identity: "embedded_image:1", Kind: "embedded_image", Format: "dvd_subtitle"},
		Extracted: Extracted{Path: stream, Format: "mpeg-spu"},
		Engine:    Engine{Name: "fake"},
		Output:    Output{ResultPath: resultPath},
	}
	r := NewRunner(Config{
		PythonPath: "uv",
		PythonArgs: []string{"run", "--no-project"},
		WorkerPath: worker,
		Engine:     "fake",
		Timeout:    time.Minute,
	}, nil)
	res, err := r.Run(ctx, mf)
	if err != nil {
		t.Fatalf("uv run fake worker: %v", err)
	}
	if len(res.Segments) != 1 || res.Segments[0].Text != "alpha bravo charlie" {
		t.Fatalf("segments = %+v, want the worker's fixed output", res.Segments)
	}
	// The same argv shape must drive the availability probe.
	avail := r.Check(ctx, true)
	if !avail.OK {
		t.Fatalf("uv check not ok: %+v", avail)
	}
}
