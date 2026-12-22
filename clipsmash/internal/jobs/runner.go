// Package jobs runs the in-process persistent job scheduler: bounded ingest
// workers, one scan worker, and one playback preparation worker.
package jobs

import (
	"context"
	"errors"
	"log/slog"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"clipsmash/internal/config"
	"clipsmash/internal/ingest"
	"clipsmash/internal/ocr"
	"clipsmash/internal/playback"
	"clipsmash/internal/scan"
	"clipsmash/internal/store"
)

// Runner owns job execution and the scan schedule.
type Runner struct {
	st       *store.Store
	cfg      config.Config
	log      *slog.Logger
	scanner  *scan.Scanner
	ingester *ingest.Ingester
	playback *playback.Service
	ocr      *ocr.Runner
	wake     chan struct{}
	ctx      context.Context
	cancel   context.CancelFunc
	wg       sync.WaitGroup
}

// New creates a Runner.
func New(st *store.Store, cfg config.Config, log *slog.Logger, scanner *scan.Scanner, ingester *ingest.Ingester, playbackSvc *playback.Service) *Runner {
	if log == nil {
		log = slog.Default()
	}
	ocrRunner := newOCRRunner(cfg, log)
	if ocrRunner != nil {
		scanner.SetOCRReady(func() bool {
			return ocrRunner.Check(context.Background(), false).OK
		})
	}
	return &Runner{
		st: st, cfg: cfg, log: log,
		scanner: scanner, ingester: ingester, playback: playbackSvc,
		ocr:  ocrRunner,
		wake: make(chan struct{}, 1),
	}
}

// newOCRRunner builds the OCR runner when OCR is enabled in configuration.
func newOCRRunner(cfg config.Config, log *slog.Logger) *ocr.Runner {
	if !cfg.OCRConfig.OCREnabled {
		return nil
	}
	return ocr.NewRunner(ocr.Config{
		PythonPath: cfg.OCRConfig.OCRPythonPath,
		PythonArgs: cfg.OCRConfig.OCRPythonArgs,
		WorkerPath: cfg.OCRConfig.OCRWorkerPath,
		Engine:     cfg.OCRConfig.OCREngine,
		Timeout:    cfg.OCRTimeout(),
	}, log)
}

// Start recovers interrupted work and launches workers plus the scheduler.
func (r *Runner) Start(ctx context.Context) error {
	r.ctx, r.cancel = context.WithCancel(ctx)

	requeued, failed, err := r.st.RecoverRunningJobs(r.ctx, r.cfg.MaxAttempts)
	if err != nil {
		return err
	}
	if err := r.st.FinishInterruptedScans(r.ctx); err != nil {
		return err
	}
	if r.playback != nil {
		if err := r.playback.CleanupInterrupted(r.ctx); err != nil {
			r.log.Warn("playback cleanup failed", "error", err)
		}
	}
	r.log.Info("job recovery complete", "requeued", requeued, "failed", failed)

	for i := 0; i < r.cfg.ScanConcurrency; i++ {
		r.wg.Add(1)
		go func() {
			defer r.wg.Done()
			r.worker([]string{"ingest"}, r.handleIngest)
		}()
	}
	r.wg.Add(1)
	go func() {
		defer r.wg.Done()
		r.worker([]string{"scan"}, r.handleScan)
	}()
	if r.playback != nil {
		r.wg.Add(1)
		go func() {
			defer r.wg.Done()
			r.worker([]string{"prepare"}, r.handlePrepare)
		}()
	}
	r.wg.Add(1)
	go func() {
		defer r.wg.Done()
		r.schedule()
	}()

	r.maybeStartupScan()
	return nil
}

// Stop cancels workers and waits for them. Interrupted jobs return to the
// queue.
func (r *Runner) Stop() {
	if r.cancel != nil {
		r.cancel()
	}
	r.wg.Wait()
}

// OCR returns the runner's OCR worker (nil when disabled in configuration);
// the ingester reads it to gate image-source processing.
func (r *Runner) OCR() *ocr.Runner {
	return r.ocr
}

// Wake nudges idle workers to poll the queue.
func (r *Runner) Wake() {
	select {
	case r.wake <- struct{}{}:
	default:
	}
}

// EnqueueScan queues a scan unless one is already queued/running.
func (r *Runner) EnqueueScan(ctx context.Context, trigger string, force bool) (bool, error) {
	active, err := r.st.HasActiveJob(ctx, "scan")
	if err != nil {
		return false, err
	}
	if active && !force {
		return false, nil
	}
	_, enqueued, err := r.st.EnqueueJob(ctx, "scan", "scan", nil, "", trigger, 0, force)
	if err == nil && enqueued {
		r.Wake()
	}
	return enqueued, err
}

// EnqueueReprocess forces re-ingestion of one file. The force intent is
// carried by the job's force flag, not by a throwaway input hash, so a normal
// scan that merges the same file cannot overwrite it. When a prior scan input
// hash exists it is reused, which keeps the stored identity equal to the
// scanner's so a completed forced run is not immediately re-enqueued.
func (r *Runner) EnqueueReprocess(ctx context.Context, file *store.File) error {
	key := "file:" + file.Path
	hash := ""
	if existing, err := r.st.JobByKey(ctx, "ingest", key); err == nil {
		hash = existing.InputHash
	}
	if hash == "" {
		hash = "force:" + time.Now().UTC().Format(time.RFC3339Nano)
	}
	_, _, err := r.st.EnqueueJob(ctx, "ingest", key, &file.ID, hash, "manual reprocess", 10, true)
	if err == nil {
		r.Wake()
	}
	return err
}

// EnqueuePrepare queues (or reuses) a playback remux job. Preparation is
// reused only when a ready artifact row still points at an existing file;
// a missing row (normal LRU eviction) or missing file both force a fresh
// preparation. An actively owned job is still protected by EnqueueJob.
func (r *Runner) EnqueuePrepare(ctx context.Context, fileID int64, profile string, audioIndex int) (int64, error) {
	file, err := r.st.GetFile(ctx, fileID)
	if err != nil {
		return 0, err
	}
	key := "playback:" + strconv.FormatInt(fileID, 10) + ":" + profile + ":" + strconv.Itoa(audioIndex)
	hash := strconv.FormatInt(file.Size, 10) + ":" + strconv.FormatInt(file.MtimeNS, 10)
	force := true
	if r.playback != nil {
		// Reuse only an artifact that is current for the media fingerprint and
		// output configuration. A completed job with a ready artifact built
		// under an old audio bitrate/downmix setting or stale media must be
		// re-prepared even though the job state says done.
		if _, ok := r.playback.CurrentArtifact(ctx, fileID, profile, audioIndex); ok {
			force = false
		}
	} else if artifact, err := r.st.GetArtifact(ctx, store.ArtifactKey{FileID: fileID, Profile: profile, AudioIndex: audioIndex}); err == nil && artifact.State == "ready" {
		if _, statErr := os.Stat(artifact.Path); statErr == nil {
			force = false
		}
	}
	id, enqueued, err := r.st.EnqueueJob(ctx, "prepare", key, &fileID, hash, profile, -10, force)
	if err != nil {
		return 0, err
	}
	if enqueued {
		r.Wake()
	}
	return id, nil
}

func (r *Runner) worker(kinds []string, handle func(context.Context, *store.Job) error) {
	for {
		if r.ctx.Err() != nil {
			return
		}
		job, err := r.st.ClaimJob(r.ctx, kinds)
		if err != nil {
			if r.ctx.Err() != nil {
				return
			}
			r.log.Warn("claim job failed", "error", err)
			r.sleep(2 * time.Second)
			continue
		}
		if job == nil {
			select {
			case <-r.wake:
			case <-time.After(2 * time.Second):
			case <-r.ctx.Done():
				return
			}
			continue
		}
		r.runJob(job, handle)
	}
}

func (r *Runner) runJob(job *store.Job, handle func(context.Context, *store.Job) error) {
	err := handle(r.ctx, job)
	if r.ctx.Err() != nil {
		if requeueErr := r.st.RequeueJob(context.Background(), job.ID); requeueErr != nil {
			r.log.Warn("requeue job failed", "job", job.ID, "error", requeueErr)
		}
		return
	}
	if err != nil {
		retry, ferr := r.st.FailJob(context.Background(), job.ID, job.Attempts, r.cfg.MaxAttempts, r.cfg.RetryBackoffSeconds, err.Error())
		if ferr != nil {
			r.log.Error("record job failure failed", "job", job.ID, "error", ferr)
		}
		r.log.Warn("job failed", "kind", job.Kind, "key", job.Key, "attempts", job.Attempts, "retry", retry, "error", err)
		return
	}
	if cerr := r.st.CompleteJob(context.Background(), job.ID, job.Detail); cerr != nil {
		r.log.Error("complete job failed", "job", job.ID, "error", cerr)
	}
}

func (r *Runner) handleIngest(ctx context.Context, job *store.Job) error {
	if job.FileID == nil {
		return errors.New("ingest job without file id")
	}
	detail, err := r.ingester.Run(ctx, *job.FileID, job.Force)
	if err != nil {
		return err
	}
	job.Detail = detail
	return nil
}

func (r *Runner) handleScan(ctx context.Context, job *store.Job) error {
	trigger := job.Detail
	if trigger == "" {
		trigger = "manual"
	}
	stats, err := r.scanner.Run(ctx, trigger)
	job.Detail = "seen=" + strconv.Itoa(stats.FilesSeen) +
		" added=" + strconv.Itoa(stats.FilesAdded) +
		" changed=" + strconv.Itoa(stats.FilesChanged) +
		" missing=" + strconv.Itoa(stats.FilesMissing) +
		" enqueued=" + strconv.Itoa(stats.Enqueued)
	if err != nil {
		return err
	}
	return nil
}

func (r *Runner) handlePrepare(ctx context.Context, job *store.Job) error {
	if job.FileID == nil {
		return errors.New("prepare job without file id")
	}
	audioIndex := -1
	// The validated profile/audio are immutable inputs encoded in the key.
	// Detail is mutable progress text ("remuxing") and must not be used as
	// the profile, or a retry after a progress write would silently fall back
	// to Chromium.
	profile := ""
	if parts := strings.Split(job.Key, ":"); len(parts) == 4 {
		profile = parts[2]
		if n, err := strconv.Atoi(parts[3]); err == nil {
			audioIndex = n
		}
	}
	if profile == "" {
		profile = job.Detail
	}
	if profile == "" {
		profile = "chromium"
	}
	err := r.playback.Prepare(ctx, job.ID, *job.FileID, profile, audioIndex, func(f float64, detail string) {
		_ = r.st.SetJobProgress(ctx, job.ID, f, detail)
	})
	if err != nil {
		return err
	}
	job.Detail = "ready (" + profile + ")"
	return nil
}

func (r *Runner) schedule() {
	interval := r.cfg.ScanInterval()
	if interval <= 0 {
		return
	}
	ticker := time.NewTicker(time.Minute)
	defer ticker.Stop()
	for {
		select {
		case <-ticker.C:
			r.tickScheduledScan()
		case <-r.ctx.Done():
			return
		}
	}
}

func (r *Runner) tickScheduledScan() {
	if len(r.cfg.Roots) == 0 {
		return
	}
	active, err := r.st.HasActiveJob(r.ctx, "scan")
	if err != nil || active {
		return
	}
	last, err := r.st.LastScan(r.ctx)
	if err == nil && last.FinishedAt != nil && time.Since(*last.FinishedAt) < r.cfg.ScanInterval() {
		return
	}
	if err != nil && !errors.Is(err, store.ErrNotFound) {
		return
	}
	if _, err := r.EnqueueScan(r.ctx, "scheduled", false); err != nil {
		r.log.Warn("scheduled scan enqueue failed", "error", err)
	}
}

func (r *Runner) maybeStartupScan() {
	if !r.cfg.ScanOnStart || len(r.cfg.Roots) == 0 {
		return
	}
	last, err := r.st.LastScan(r.ctx)
	if err == nil && last.FinishedAt != nil && time.Since(*last.FinishedAt) < r.cfg.ScanInterval() {
		return
	}
	if errors.Is(err, store.ErrNotFound) || (err == nil && last.FinishedAt == nil) {
		if _, err := r.EnqueueScan(r.ctx, "startup", false); err != nil {
			r.log.Warn("startup scan enqueue failed", "error", err)
		}
		return
	}
	if err != nil {
		r.log.Warn("startup scan check failed", "error", err)
		return
	}
	if _, err := r.EnqueueScan(r.ctx, "startup", false); err != nil {
		r.log.Warn("startup scan enqueue failed", "error", err)
	}
}

func (r *Runner) sleep(d time.Duration) {
	select {
	case <-time.After(d):
	case <-r.ctx.Done():
	}
}
