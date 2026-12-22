// Package ocr defines the contract between the Go application and the
// Python OCR worker (worker/ocr/worker.py), and provides the Runner that
// executes the worker. Go owns all catalog writes; the worker only decodes
// image subtitle events, recognizes their text, and emits structured
// results. See design.md "Future text acquisition".
package ocr

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"
)

// The manifest/result schema version. Bump when the contract changes.
const ContractVersion = 1

// MaxSegments bounds the number of segments accepted from one worker run
// (defensive; mirrors the ingest cue limit for a single track).
const MaxSegments = 100_000

// MaxResultBytes bounds the result.json size accepted from the worker.
const MaxResultBytes = 32 << 20

// Media identifies the file being processed (read-only input).
type Media struct {
	Path       string `json:"path"`
	DurationMS int64  `json:"duration_ms,omitempty"`
}

// Source identifies the subtitle track within the media file.
type Source struct {
	Identity    string `json:"identity"`
	Kind        string `json:"kind"`
	Format      string `json:"format"`
	StreamIndex int    `json:"stream_index,omitempty"`
	Language    string `json:"language,omitempty"`
	Title       string `json:"title,omitempty"`
}

// Extracted describes the staged bitmap data the worker should decode.
// Format is one of "sup" (raw PGS) or "mpeg-spu" (MPEG-PS with one
// dvd_subtitle stream; both embedded VobSub and sidecar .sub/.idx pairs
// normalize to this shape).
type Extracted struct {
	Path   string `json:"path"`
	Format string `json:"format"`
}

// Engine selects the OCR engine the worker drives.
type Engine struct {
	Name    string            `json:"name"`
	Options map[string]string `json:"options,omitempty"`
}

// Output names the artifacts the worker must produce and where the runner
// records the job description.
type Output struct {
	// ResultPath is where the worker writes its JSON result.
	ResultPath string `json:"result_path"`
	// PacketTimesMS is the ordered list of subtitle packet PTS values (ms)
	// probed by Go with ffprobe. The worker anchors VobSub events to them;
	// PGS carries timestamps in the stream itself and ignores this.
	PacketTimesMS []int64 `json:"packet_times_ms,omitempty"`
	// PacketAnchors maps each subtitle packet's byte position in the media
	// file (ffprobe's `pos`, i.e. the PES start-code offset) to its PTS in
	// ms. Anchoring by position (not by list ordinal) stays correct when
	// the packet list contains packets that produce no display event.
	PacketAnchors map[int64]int64 `json:"packet_anchors,omitempty"`
	// DebugDir optionally receives composited event images (capped by
	// DebugImages) for diagnostics and benchmarking. Empty disables it.
	DebugDir string `json:"debug_dir,omitempty"`
	// DebugImages caps how many images DebugDir receives.
	DebugImages int `json:"debug_images,omitempty"`
}

// ManifestPath returns the manifest location: alongside the result output
// with a fixed name.
func (o Output) ManifestPath() string {
	return filepath.Join(filepath.Dir(o.ResultPath), "manifest.json")
}

// Manifest is the job description written by Go and consumed by the worker.
// Paths are absolute and may contain any characters; they travel in JSON,
// never in the command line (the worker receives only the manifest path).
type Manifest struct {
	Version   int       `json:"version"`
	Media     Media     `json:"media"`
	Source    Source    `json:"source"`
	Extracted Extracted `json:"extracted"`
	Engine    Engine    `json:"engine"`
	Output    Output    `json:"output"`
}

// Segment is one recognized subtitle event with timeline timestamps.
type Segment struct {
	StartMS int64  `json:"start_ms"`
	EndMS   int64  `json:"end_ms"`
	Text    string `json:"text"`
}

// EngineInfo reports the engine the worker actually used.
type EngineInfo struct {
	Name    string            `json:"name"`
	Version string            `json:"version,omitempty"`
	Model   string            `json:"model,omitempty"`
	Options map[string]string `json:"options,omitempty"`
}

// EngineStats reports throughput counters.
type EngineStats struct {
	EventsDecoded int   `json:"events_decoded"`
	EventsOCR     int   `json:"events_ocr"`
	DurationMS    int64 `json:"duration_ms"`
}

// Result is the worker's artifact (written as JSON at
// Manifest.Output.ResultPath). It contains no application state.
type Result struct {
	Version  int         `json:"version"`
	Language string      `json:"language,omitempty"`
	Engine   EngineInfo  `json:"engine"`
	Stats    EngineStats `json:"stats"`
	Segments []Segment   `json:"segments"`
	Warnings []string    `json:"warnings,omitempty"`
}

// checkResult validates the schema and field constraints of a worker result.
func checkResult(res *Result) error {
	if res.Version != ContractVersion {
		return fmt.Errorf("unsupported result version %d (want %d)", res.Version, ContractVersion)
	}
	if len(res.Segments) > MaxSegments {
		return fmt.Errorf("too many segments: %d (limit %d)", len(res.Segments), MaxSegments)
	}
	for i, s := range res.Segments {
		if s.StartMS < 0 || s.EndMS < s.StartMS {
			return fmt.Errorf("segment %d has invalid interval %d..%d", i, s.StartMS, s.EndMS)
		}
	}
	return nil
}

// Availability reports whether the OCR path can run at all.
type Availability struct {
	OK      bool     `json:"ok"`
	Detail  string   `json:"detail,omitempty"`
	Python  string   `json:"python,omitempty"`
	Worker  string   `json:"worker,omitempty"`
	Engines []string `json:"engines,omitempty"`
}

// Runner executes the Python OCR worker as a managed subprocess.
type Runner struct {
	cfg Config
	log *slog.Logger

	mu          sync.Mutex
	avail       Availability
	availCached bool
	availAt     time.Time
}

// Config carries the pieces of config.Config the runner needs.
type Config struct {
	// PythonPath is the interpreter launcher: "python3" for a plain
	// interpreter, or "uv" (uv-managed runtime and dependencies).
	PythonPath string
	// PythonArgs are inserted between the interpreter and the worker path
	// (e.g. ["run"] when PythonPath is "uv").
	PythonArgs []string
	WorkerPath string
	Engine     string
	Timeout    time.Duration
}

// availabilityTTL bounds how long a self-check result is trusted. A worker
// that becomes available or unavailable (installed, repaired, removed) is
// re-probed after this interval without a restart, which lets the
// processing identity flip and affected files rebuild.
const availabilityTTL = 60 * time.Second

// argv builds the worker invocation: interpreter, interpreter arguments
// (e.g. uv's "run"), then the script path and its arguments. Always used as
// an exec arg array; media paths never appear here (they travel in the
// manifest JSON).
func (r *Runner) argv(scriptAndArgs ...string) []string {
	out := make([]string, 0, 2+len(r.cfg.PythonArgs)+len(scriptAndArgs))
	out = append(out, r.cfg.PythonPath)
	out = append(out, r.cfg.PythonArgs...)
	return append(out, scriptAndArgs...)
}

// NewRunner creates a Runner.
func NewRunner(cfg Config, log *slog.Logger) *Runner {
	if log == nil {
		log = slog.Default()
	}
	return &Runner{cfg: cfg, log: log}
}

// Check runs the worker's self-check (`worker.py --check`) and reports
// whether OCR can run. Results are cached briefly (availabilityTTL) so the
// per-file ingest does not spawn a probe per file while still re-probing
// soon after the worker is installed or repaired; force bypasses the cache.
func (r *Runner) Check(ctx context.Context, force bool) Availability {
	r.mu.Lock()
	defer r.mu.Unlock()
	if !force && r.availCached && time.Since(r.availAt) < availabilityTTL {
		return r.avail
	}
	r.avail = r.probe(ctx)
	r.availCached = true
	r.availAt = time.Now()
	return r.avail
}

func (r *Runner) probe(ctx context.Context) Availability {
	if r.cfg.PythonPath == "" {
		return Availability{OK: false, Detail: "ocr_python_path is empty"}
	}
	if r.cfg.WorkerPath == "" {
		return Availability{OK: false, Detail: "ocr_worker_path is empty"}
	}
	workerAbs, err := filepath.Abs(r.cfg.WorkerPath)
	if err != nil {
		return Availability{OK: false, Detail: "resolve worker path: " + err.Error()}
	}
	if _, err := os.Stat(workerAbs); err != nil {
		return Availability{OK: false, Detail: "worker not found: " + workerAbs}
	}

	probeCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	cmdArgv := r.argv(workerAbs, "--check")
	// #nosec G204 -- paths come from operator configuration.
	cmd := exec.CommandContext(probeCtx, cmdArgv[0], cmdArgv[1:]...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &limitedBuffer{buf: &stdout, remaining: 64 << 10}
	cmd.Stderr = &limitedBuffer{buf: &stderr, remaining: 4 << 10}
	if err := cmd.Run(); err != nil {
		detail := strings.TrimSpace(stderr.String())
		if detail == "" {
			detail = err.Error()
		}
		return Availability{
			OK:     false,
			Detail: fmt.Sprintf("worker check failed: %s", truncate(detail, 400)),
			Python: r.cfg.PythonPath,
			Worker: workerAbs,
		}
	}
	var avail Availability
	if err := json.Unmarshal(stdout.Bytes(), &avail); err != nil {
		return Availability{
			OK:     false,
			Detail: fmt.Sprintf("worker check output unreadable: %v", err),
			Python: r.cfg.PythonPath,
			Worker: workerAbs,
		}
	}
	avail.Python = r.cfg.PythonPath
	avail.Worker = workerAbs
	if r.cfg.Engine != "" && !slices.Contains(avail.Engines, r.cfg.Engine) {
		avail.OK = false
		avail.Detail = fmt.Sprintf("engine %q unavailable (worker offers %v)", r.cfg.Engine, avail.Engines)
	}
	return avail
}

// Run executes one job: write the manifest, run the worker with the
// manifest path as its only argument, and read back the validated result.
// Paths travel inside the manifest JSON; the worker sees only the manifest
// path on its command line (arg array, no shell).
func (r *Runner) Run(ctx context.Context, mf Manifest) (*Result, error) {
	if mf.Version != ContractVersion {
		return nil, fmt.Errorf("unsupported manifest version %d", mf.Version)
	}
	if mf.Extracted.Path == "" || mf.Output.ResultPath == "" {
		return nil, errors.New("manifest must name the extracted input and result output")
	}
	if err := os.MkdirAll(filepath.Dir(mf.Output.ResultPath), 0o755); err != nil {
		return nil, fmt.Errorf("create result directory: %w", err)
	}
	if err := os.MkdirAll(filepath.Dir(mf.Output.ManifestPath()), 0o755); err != nil {
		return nil, fmt.Errorf("create manifest directory: %w", err)
	}
	data, err := json.MarshalIndent(mf, "", "  ")
	if err != nil {
		return nil, err
	}
	manifestPath := mf.Output.ManifestPath()
	if err := os.WriteFile(manifestPath, data, 0o644); err != nil {
		return nil, fmt.Errorf("write manifest: %w", err)
	}

	runArgv := r.argv(r.cfg.WorkerPath, manifestPath)
	// #nosec G204 -- configured interpreter/script; media paths travel via the manifest file.
	cmd := exec.CommandContext(ctx, runArgv[0], runArgv[1:]...)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &limitedBuffer{buf: &stdout, remaining: 4 << 10}
	cmd.Stderr = &limitedBuffer{buf: &stderr, remaining: 32 << 10}
	runErr := cmd.Run()

	if ctx.Err() != nil {
		return nil, fmt.Errorf("ocr worker canceled: %w", ctx.Err())
	}
	if runErr != nil {
		msg := strings.TrimSpace(stderr.String())
		if msg == "" {
			msg = runErr.Error()
		}
		return nil, fmt.Errorf("ocr worker failed: %s", truncate(msg, 1200))
	}
	if out := strings.TrimSpace(stdout.String()); out != "" {
		r.log.Debug("ocr worker output", "out", truncate(out, 400))
	}

	result, err := readResult(mf.Output.ResultPath)
	if err != nil {
		return nil, err
	}
	return result, nil
}

// readResult loads and validates the worker's result artifact.
func readResult(path string) (*Result, error) {
	f, err := os.Open(path) // #nosec G304 -- path comes from the manifest we wrote
	if err != nil {
		return nil, fmt.Errorf("open result: %w", err)
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, MaxResultBytes+1))
	if err != nil {
		return nil, fmt.Errorf("read result: %w", err)
	}
	if int64(len(data)) > MaxResultBytes {
		return nil, fmt.Errorf("result too large: %d bytes (limit %d)", len(data), MaxResultBytes)
	}
	var res Result
	if err := json.Unmarshal(data, &res); err != nil {
		return nil, fmt.Errorf("parse result: %w", err)
	}
	if err := checkResult(&res); err != nil {
		return nil, err
	}
	return &res, nil
}

// ManifestPath returns where the runner writes the manifest.
func (m Manifest) ManifestPath() string {
	return m.Output.ManifestPath()
}

func truncate(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return s[:max] + "..."
}

// limitedBuffer bounds captured subprocess output.
type limitedBuffer struct {
	buf       *bytes.Buffer
	remaining int
}

func (l *limitedBuffer) Write(p []byte) (int, error) {
	n := len(p)
	if n > l.remaining {
		p = p[:l.remaining]
	}
	if len(p) > 0 {
		l.buf.Write(p)
		l.remaining -= len(p)
	}
	return n, nil
}
