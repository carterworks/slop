// Package config holds the runtime configuration for clipsmash.
package config

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"
)

// Root is a configured media root.
type Root struct {
	Path string `json:"path"`
	// Kind is "movie" or "tv".
	Kind string `json:"kind"`
}

// Config is the complete application configuration. Defaults are suitable for
// a local development run; a JSON file and environment variables can override
// them.
type Config struct {
	Addr    string `json:"addr"`
	DataDir string `json:"data_dir"`
	DBPath  string `json:"db_path"`

	Roots []Root `json:"roots"`

	FFmpegPath  string `json:"ffmpeg_path"`
	FFprobePath string `json:"ffprobe_path"`

	// ScanIntervalMinutes is the scheduled rescan period. 0 disables
	// scheduled scans (manual scans still work).
	ScanIntervalMinutes int `json:"scan_interval_minutes"`
	// ScanOnStart enqueues a scan at startup when the last scan is older
	// than the interval.
	ScanOnStart bool `json:"scan_on_start"`

	// ScanConcurrency bounds concurrent file ingestion (FFprobe reads,
	// subtitle extraction, NAS access).
	ScanConcurrency int `json:"scan_concurrency"`
	// MaxAttempts is the retry limit for a persistent job.
	MaxAttempts int `json:"max_attempts"`
	// RetryBackoffSeconds is the base delay for exponential job backoff.
	RetryBackoffSeconds int `json:"retry_backoff_seconds"`

	// NearSpanTokens is the maximum token span for unquoted multi-word
	// matches.
	NearSpanTokens int `json:"near_span_tokens"`
	// MaxGapMS is the longest subtitle timing gap (between adjacent cue
	// timestamps) that a match may bridge.
	MaxGapMS int64 `json:"max_gap_ms"`
	// PassageMaxTokens is the maximum normalized token count of a passage.
	PassageMaxTokens int `json:"passage_max_tokens"`
	// MaxQueryTokens is the longest query token span that passage
	// construction guarantees to retrieve. Longer queries are rejected
	// explicitly rather than silently missed.
	MaxQueryTokens int `json:"max_query_tokens"`
	// SearchMaxCandidates caps FTS candidate passages examined per query.
	SearchMaxCandidates int `json:"search_max_candidates"`
	// SearchPageSize is the default number of results returned per page.
	SearchPageSize int `json:"search_page_size"`

	// CacheMaxBytes bounds the playback cache; least-recently-used
	// artifacts are evicted beyond it.
	CacheMaxBytes int64 `json:"cache_max_bytes"`
	// RemuxConcurrency bounds simultaneous FFmpeg remux processes.
	RemuxConcurrency int `json:"remux_concurrency"`
	// AudioBitrate is used when converting audio during remux.
	AudioBitrate string `json:"audio_bitrate"`
	// DownmixToStereo downmixes remuxed audio to two channels.
	DownmixToStereo bool `json:"downmix_to_stereo"`
	// PlaybackStartLeadMS is how far before the match playback starts.
	PlaybackStartLeadMS int64 `json:"playback_start_lead_ms"`

	// SubprocessTimeoutSeconds bounds a single FFprobe invocation.
	SubprocessTimeoutSeconds int `json:"subprocess_timeout_seconds"`
	// ExtractionTimeoutSeconds bounds one subtitle extraction pass (which may
	// read the whole container over the network).
	ExtractionTimeoutSeconds int `json:"extraction_timeout_seconds"`

	// OCR enables image-subtitle (PGS/VobSub) text acquisition through the
	// Python worker. When false, or when the worker cannot run, image-only
	// files stay in the image_only coverage state.
	OCRConfig

	// LogLevel is one of debug, info, warn, error.
	LogLevel string `json:"log_level"`
}

// OCRConfig configures the Python OCR worker path.
type OCRConfig struct {
	// OCREnabled turns OCR of image subtitles on. Every other OCR_* value
	// is ignored while it is false.
	OCREnabled bool `json:"ocr_enabled"`
	// OCRPythonPath is the runtime launcher used to run the worker.
	// "uv" (default) provisions the Python runtime and Pillow dependency
	// automatically (the worker carries inline script metadata); "python3"
	// runs a plain interpreter and requires Pillow installed out of band.
	// Ignored when OCREnabled is false.
	OCRPythonPath string `json:"ocr_python_path"`
	// OCRPythonArgs are inserted between the launcher and the worker
	// script; with "uv" this is ["run"] so the worker runs under
	// `uv run worker.py ...`. Ignored when OCREnabled is false.
	OCRPythonArgs []string `json:"ocr_python_args"`
	// OCRWorkerPath is the worker script location; a relative path resolves
	// against the application working directory.
	OCRWorkerPath string `json:"ocr_worker_path"`
	// OCREngine selects the OCR engine the worker drives ("tesseract").
	// Engines are Python-side; the name participates in the processing
	// identity so switching engines rebuilds affected indexes.
	OCREngine string `json:"ocr_engine"`
	// OCRTimeoutSeconds bounds one worker invocation (decode plus OCR of a
	// whole subtitle track; long films need far more than a probe budget).
	OCRTimeoutSeconds int `json:"ocr_timeout_seconds"`
}

// Default returns the built-in configuration.
func Default() Config {
	return Config{
		Addr:                     ":8737",
		DataDir:                  "./data",
		FFmpegPath:               "ffmpeg",
		FFprobePath:              "ffprobe",
		ScanIntervalMinutes:      360,
		ScanOnStart:              true,
		ScanConcurrency:          3,
		MaxAttempts:              3,
		RetryBackoffSeconds:      30,
		NearSpanTokens:           30,
		MaxGapMS:                 3000,
		PassageMaxTokens:         60,
		MaxQueryTokens:           30,
		SearchMaxCandidates:      5000,
		SearchPageSize:           25,
		CacheMaxBytes:            20 << 30, // 20 GiB
		RemuxConcurrency:         1,
		AudioBitrate:             "192k",
		DownmixToStereo:          true,
		PlaybackStartLeadMS:      2000,
		SubprocessTimeoutSeconds: 120,
		ExtractionTimeoutSeconds: 600,
		OCRConfig: OCRConfig{
			OCREnabled:        false,
			OCRPythonPath:     "uv",
			OCRPythonArgs:     []string{"run"},
			OCRWorkerPath:     "worker/ocr/worker.py",
			OCREngine:         "tesseract",
			OCRTimeoutSeconds: 1800,
		},
		LogLevel: "info",
	}
}

// Load reads configPath when non-empty and exists, applies environment
// overrides, fills defaults, and validates the result. A missing explicit
// path is an error; a missing default path is not.
func Load(configPath string) (Config, error) {
	cfg := Default()
	if configPath != "" {
		data, err := os.ReadFile(configPath)
		if err != nil {
			return cfg, fmt.Errorf("read config: %w", err)
		}
		if err := json.Unmarshal(data, &cfg); err != nil {
			return cfg, fmt.Errorf("parse config %s: %w", configPath, err)
		}
	}
	applyEnv(&cfg)
	if cfg.DBPath == "" {
		cfg.DBPath = filepath.Join(cfg.DataDir, "clipsmash.db")
	}
	if err := cfg.Validate(); err != nil {
		return cfg, err
	}
	return cfg, nil
}

func applyEnv(cfg *Config) {
	if v := os.Getenv("CLIPSMASH_ADDR"); v != "" {
		cfg.Addr = v
	}
	if v := os.Getenv("CLIPSMASH_DATA_DIR"); v != "" {
		cfg.DataDir = v
		if cfg.DBPath == "" || strings.HasPrefix(cfg.DBPath, "./data") {
			cfg.DBPath = filepath.Join(v, "clipsmash.db")
		}
	}
	if v := os.Getenv("CLIPSMASH_DB_PATH"); v != "" {
		cfg.DBPath = v
	}
	if v := os.Getenv("CLIPSMASH_FFMPEG"); v != "" {
		cfg.FFmpegPath = v
	}
	if v := os.Getenv("CLIPSMASH_FFPROBE"); v != "" {
		cfg.FFprobePath = v
	}
	if v := os.Getenv("CLIPSMASH_SCAN_INTERVAL_MINUTES"); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			cfg.ScanIntervalMinutes = n
		}
	}
	if v := os.Getenv("CLIPSMASH_ROOTS"); v != "" {
		roots, err := ParseRoots(v)
		if err == nil {
			cfg.Roots = roots
		}
	}
}

// ParseRoots parses "movie:/a,tv:/b" style root specifications.
func ParseRoots(spec string) ([]Root, error) {
	var roots []Root
	for _, part := range strings.Split(spec, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		kind, path, ok := strings.Cut(part, ":")
		if !ok {
			return nil, fmt.Errorf("root %q must be kind:path", part)
		}
		roots = append(roots, Root{Kind: strings.TrimSpace(kind), Path: strings.TrimSpace(path)})
	}
	return roots, nil
}

func (c Config) Validate() error {
	if c.Addr == "" {
		return errors.New("addr must not be empty")
	}
	if c.DataDir == "" {
		return errors.New("data_dir must not be empty")
	}
	if c.ScanConcurrency < 1 {
		return errors.New("scan_concurrency must be >= 1")
	}
	if c.RemuxConcurrency < 1 {
		return errors.New("remux_concurrency must be >= 1")
	}
	if c.MaxAttempts < 1 {
		return errors.New("max_attempts must be >= 1")
	}
	if c.NearSpanTokens < 1 {
		return errors.New("near_span_tokens must be >= 1")
	}
	if c.MaxGapMS < 0 {
		return errors.New("max_gap_ms must be >= 0")
	}
	if c.PassageMaxTokens < 1 {
		return errors.New("passage_max_tokens must be >= 1")
	}
	if c.PassageMaxTokens > 200 {
		return errors.New("passage_max_tokens must be <= 200")
	}
	if c.MaxQueryTokens < 1 {
		return errors.New("max_query_tokens must be >= 1")
	}
	if c.MaxQueryTokens > c.PassageMaxTokens {
		return errors.New("max_query_tokens must be <= passage_max_tokens")
	}
	if c.MaxQueryTokens < c.NearSpanTokens {
		return errors.New("max_query_tokens must be >= near_span_tokens so nearby-word spans are covered")
	}
	if c.SearchMaxCandidates < 1 {
		return errors.New("search_max_candidates must be >= 1")
	}
	if c.SearchPageSize < 1 {
		return errors.New("search_page_size must be >= 1")
	}
	if c.CacheMaxBytes < 0 {
		return errors.New("cache_max_bytes must be >= 0")
	}
	if c.ScanIntervalMinutes < 0 {
		return errors.New("scan_interval_minutes must be >= 0")
	}
	for i, r := range c.Roots {
		if r.Path == "" {
			return fmt.Errorf("roots[%d]: path must not be empty", i)
		}
		if r.Kind != "movie" && r.Kind != "tv" {
			return fmt.Errorf("roots[%d]: kind must be movie or tv, got %q", i, r.Kind)
		}
	}
	ocr := c.OCRConfig
	if ocr.OCREnabled {
		if ocr.OCRPythonPath == "" {
			return errors.New("ocr_python_path must not be empty when ocr_enabled")
		}
		if ocr.OCRWorkerPath == "" {
			return errors.New("ocr_worker_path must not be empty when ocr_enabled")
		}
		if ocr.OCREngine == "" {
			return errors.New("ocr_engine must not be empty when ocr_enabled")
		}
		if ocr.OCRTimeoutSeconds < 1 {
			return errors.New("ocr_timeout_seconds must be >= 1 when ocr_enabled")
		}
	}
	return nil
}

// ScanInterval returns the configured interval as a duration.
func (c Config) ScanInterval() time.Duration {
	return time.Duration(c.ScanIntervalMinutes) * time.Minute
}

// SubprocessTimeout returns the subprocess deadline.
func (c Config) SubprocessTimeout() time.Duration {
	return time.Duration(c.SubprocessTimeoutSeconds) * time.Second
}

// ExtractionTimeout returns the subtitle extraction deadline.
func (c Config) ExtractionTimeout() time.Duration {
	if c.ExtractionTimeoutSeconds <= 0 {
		return 10 * time.Minute
	}
	return time.Duration(c.ExtractionTimeoutSeconds) * time.Second
}

// OCRTimeout returns the OCR worker deadline (decode + recognize a whole
// subtitle track).
func (c Config) OCRTimeout() time.Duration {
	if c.OCRConfig.OCRTimeoutSeconds <= 0 {
		return 30 * time.Minute
	}
	return time.Duration(c.OCRConfig.OCRTimeoutSeconds) * time.Second
}
