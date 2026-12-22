package playback

import (
	"context"
	"crypto/sha1"
	"encoding/hex"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"strings"
	"time"

	"clipsmash/internal/config"
	"clipsmash/internal/store"
)

// Service prepares and serves playable artifacts. Direct-play requests need
// no artifact; remux requests produce an MP4 in the bounded LRU cache.
type Service struct {
	st  *store.Store
	cfg config.Config
	log *slog.Logger
	sem chan struct{}
}

// NewService creates a playback service.
func NewService(st *store.Store, cfg config.Config, log *slog.Logger) *Service {
	if log == nil {
		log = slog.Default()
	}
	n := cfg.RemuxConcurrency
	if n < 1 {
		n = 1
	}
	return &Service{st: st, cfg: cfg, log: log, sem: make(chan struct{}, n)}
}

// Plan computes the delivery plan for a file and profile.
func (s *Service) Plan(ctx context.Context, fileID int64, profileName string) (Plan, *store.File, error) {
	file, err := s.st.GetFile(ctx, fileID)
	if err != nil {
		return Plan{}, nil, err
	}
	streams, err := s.st.ListStreams(ctx, fileID)
	if err != nil {
		return Plan{}, nil, err
	}
	profile := ParseProfile(profileName)
	// ffprobe reports both Matroska and WebM as "matroska,webm"; only the
	// file extension distinguishes a genuinely WebM deliverable, so normalize
	// WebM files to their own container token.
	container := file.Container
	if strings.EqualFold(filepath.Ext(file.Path), ".webm") {
		container = "webm"
	}
	return PlanFor(container, toStreamInfos(streams), profile), file, nil
}

// DirectPath returns the original media path when the plan is direct play.
func (s *Service) DirectPath(ctx context.Context, fileID int64, profileName string) (string, Plan, error) {
	plan, file, err := s.Plan(ctx, fileID, profileName)
	if err != nil {
		return "", plan, err
	}
	if plan.Mode != "direct" {
		return "", plan, fmt.Errorf("direct playback not available: %s", plan.Reason)
	}
	if file.Availability == "missing" {
		return "", plan, fmt.Errorf("media file is currently unavailable")
	}
	if _, err := os.Stat(file.Path); err != nil {
		return "", plan, fmt.Errorf("media file unavailable: %w", err)
	}
	return file.Path, plan, nil
}

// Prepare runs (or reuses) the remux for a file/profile/audio selection. It is
// called from the prepare job handler. Progress is reported through the
// callback.
func (s *Service) Prepare(ctx context.Context, jobID, fileID int64, profileName string, audioIndex int, progress func(fraction float64, detail string)) error {
	plan, file, err := s.Plan(ctx, fileID, profileName)
	if err != nil {
		return err
	}
	if plan.Mode == "unsupported" {
		return fmt.Errorf("unsupported playback: %s", plan.Reason)
	}
	if plan.Mode == "direct" {
		return nil
	}
	// Plan.AudioIndex is the global ffprobe stream index; ffmpeg needs the
	// audio-relative position for "-map 0:a:N". A silent video has no audio
	// stream: remux it video-only rather than failing.
	relAudio := -1
	if plan.AudioIndex >= 0 {
		streams, err := s.st.ListStreams(ctx, fileID)
		if err != nil {
			return err
		}
		relAudio = AudioRelativeIndex(toStreamInfos(streams), plan.AudioIndex)
		if relAudio < 0 {
			return fmt.Errorf("selected audio stream %d not found", plan.AudioIndex)
		}
	}
	profile := ParseProfile(profileName)
	key := store.ArtifactKey{FileID: fileID, Profile: string(profile), AudioIndex: plan.AudioIndex}
	outPath := s.CachePath(file, string(profile), plan.AudioIndex, plan.AudioLanguage)

	if artifact, err := s.st.GetArtifact(ctx, key); err == nil {
		// Reuse only an artifact produced from the current media fingerprint
		// and output configuration at the current deterministic path. A
		// changed input (or a cache path that moved because the profile/config
		// changed) must be rebuilt; a stale file is removed so it cannot be
		// served later.
		if s.ArtifactUsable(file, plan, artifact) {
			_ = s.st.TouchArtifact(ctx, artifact.ID)
			if progress != nil {
				progress(1, "ready")
			}
			return nil
		}
		if artifact.State == "ready" {
			_ = os.Remove(artifact.Path)
		}
	}

	artifactID, err := s.st.UpsertArtifact(ctx, key, outPath, file.Size, file.MtimeNS)
	if err != nil {
		return err
	}
	if err := s.st.SetArtifactState(ctx, artifactID, "running", "", 0, 0); err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(outPath), 0o755); err != nil {
		s.failArtifact(ctx, artifactID, err)
		return err
	}

	select {
	case s.sem <- struct{}{}:
		defer func() { <-s.sem }()
	case <-ctx.Done():
		s.failArtifact(ctx, artifactID, ctx.Err())
		return ctx.Err()
	}

	copyAudio := plan.AudioIndex >= 0 && (plan.AudioCodec == "aac" || plan.AudioCodec == "mp3")
	lastReport := time.Now()
	err = Remux(ctx, RemuxOptions{
		FFmpegPath:      s.cfg.FFmpegPath,
		Input:           file.Path,
		Output:          outPath,
		AudioIndex:      relAudio,
		CopyAudio:       copyAudio,
		AudioBitrate:    s.cfg.AudioBitrate,
		DownmixToStereo: s.cfg.DownmixToStereo && !copyAudio,
		DurationMS:      file.DurationMS,
		Progress: func(f float64) {
			if time.Since(lastReport) < time.Second && f < 1 {
				return
			}
			lastReport = time.Now()
			if progress != nil {
				progress(f, "remuxing")
			}
			_ = s.st.SetArtifactState(ctx, artifactID, "running", "", f, 0)
			if jobID > 0 {
				_ = s.st.SetJobProgress(ctx, jobID, f, "remuxing")
			}
		},
	})
	if err != nil {
		s.failArtifact(ctx, artifactID, err)
		return err
	}
	var size int64
	if info, statErr := os.Stat(outPath); statErr == nil {
		size = info.Size()
	}
	// A single artifact larger than the whole cache budget can never be
	// retained: eviction would immediately delete it while Prepare reported
	// success. Fail explicitly and remove the result instead of looping.
	if s.cfg.CacheMaxBytes > 0 && size > s.cfg.CacheMaxBytes {
		_ = os.Remove(outPath)
		err := fmt.Errorf("prepared artifact is %d bytes and exceeds the playback cache budget of %d bytes", size, s.cfg.CacheMaxBytes)
		s.failArtifact(ctx, artifactID, err)
		return err
	}
	// Publication must confirm the row still describes this preparation AND
	// that this input generation is still the file's current generation.
	// Invalidation (a stale/forced reindex or a media change) may have
	// removed, superseded, or preserved-but-obsoleted the row while ffmpeg
	// was running; reporting success then would advertise an obsolete media
	// generation as ready and strand the waiting player.
	owned, err := s.st.PublishArtifact(ctx, artifactID, fileID, outPath, file.Size, file.MtimeNS, size)
	if err != nil {
		return err
	}
	if !owned {
		_ = os.Remove(outPath)
		return fmt.Errorf("playback preparation was invalidated while remuxing (media was replaced or the row was superseded); the current generation will be retried")
	}
	if err := s.Evict(ctx); err != nil {
		s.log.Warn("playback cache eviction failed", "error", err)
	}
	if progress != nil {
		progress(1, "ready")
	}
	return nil
}

// ArtifactUsable is the single currentness predicate for a prepared artifact.
// It is shared by preparation reuse, status reporting, prepare-enqueue reuse,
// and artifact serving so a stale output cannot be advertised or served on any
// path. The row must be ready, identify the current plan's profile/audio
// selection, point at the deterministic path for the current media fingerprint
// and output configuration, and have an existing file.
func (s *Service) ArtifactUsable(file *store.File, plan Plan, a *store.PlaybackArtifact) bool {
	if a == nil || a.State != "ready" {
		return false
	}
	profile := ParseProfile(string(plan.Profile))
	if a.FileID != file.ID || a.Profile != string(profile) || a.AudioIndex != plan.AudioIndex {
		return false
	}
	wantPath := s.CachePath(file, string(profile), plan.AudioIndex, plan.AudioLanguage)
	if a.Path != wantPath || a.InputSize != file.Size || a.InputMtimeNS != file.MtimeNS {
		return false
	}
	if _, err := os.Stat(a.Path); err != nil {
		return false
	}
	return true
}

// CurrentArtifact loads the artifact for a file/profile/audio selection and
// reports whether it is usable now. It is used by enqueue/reuse decisions so a
// completed job built under an old media fingerprint or output configuration
// is not mistaken for current work.
func (s *Service) CurrentArtifact(ctx context.Context, fileID int64, profileName string, audioIndex int) (*store.PlaybackArtifact, bool) {
	file, err := s.st.GetFile(ctx, fileID)
	if err != nil {
		return nil, false
	}
	plan, _, err := s.Plan(ctx, fileID, profileName)
	if err != nil || plan.Mode != "remux" {
		return nil, false
	}
	if audioIndex != plan.AudioIndex {
		return nil, false
	}
	a, err := s.st.GetArtifact(ctx, store.ArtifactKey{
		FileID: fileID, Profile: string(ParseProfile(profileName)), AudioIndex: audioIndex,
	})
	if err != nil {
		return nil, false
	}
	if !s.ArtifactUsable(file, plan, a) {
		return nil, false
	}
	return a, true
}

func (s *Service) failArtifact(ctx context.Context, id int64, cause error) {
	msg := cause.Error()
	if len(msg) > 1500 {
		msg = msg[:1500]
	}
	_ = s.st.SetArtifactState(ctx, id, "failed", msg, 0, 0)
}

// CachePath derives the deterministic cache location for a remux. The
// profile is part of the path so independently owned per-profile artifacts
// never share a physical file: shared paths would double-count bytes in LRU
// accounting and deleting one row's file would invalidate the other profile.
func (s *Service) CachePath(file *store.File, profile string, audioIndex int, audioLanguage string) string {
	h := sha1.New()
	fmt.Fprintf(h, "%s|%d|%d|%s|%s|%d|%s|%v|%s",
		file.Path, file.Size, file.MtimeNS, file.Container, profile, audioIndex, s.cfg.AudioBitrate, s.cfg.DownmixToStereo, audioLanguage)
	sum := hex.EncodeToString(h.Sum(nil))[:12]
	name := fmt.Sprintf("%d-%s-remux-%d-%s.mp4", file.ID, profile, audioIndex, sum)
	return filepath.Join(s.cfg.DataDir, "playback", name)
}

// Evict removes least-recently-used ready artifacts until the cache fits the
// configured budget.
func (s *Service) Evict(ctx context.Context) error {
	if s.cfg.CacheMaxBytes <= 0 {
		return nil
	}
	artifacts, err := s.st.LRUArtifacts(ctx)
	if err != nil {
		return err
	}
	var total int64
	for _, a := range artifacts {
		total += a.Bytes
	}
	for _, a := range artifacts {
		if total <= s.cfg.CacheMaxBytes {
			break
		}
		if err := os.Remove(a.Path); err != nil && !os.IsNotExist(err) {
			s.log.Warn("remove artifact file failed", "path", a.Path, "error", err)
			continue
		}
		if err := s.st.DeleteArtifact(ctx, a.ID); err != nil {
			return err
		}
		total -= a.Bytes
	}
	return nil
}

// CleanupInterrupted removes artifact rows and files left in transient states
// by a previous process.
func (s *Service) CleanupInterrupted(ctx context.Context) error {
	rows, err := s.st.ListArtifactsByState(ctx, "running", 1000)
	if err != nil {
		return err
	}
	for _, a := range rows {
		_ = os.Remove(a.Path)
		_ = os.Remove(a.Path + ".part")
		_ = s.st.DeleteArtifact(ctx, a.ID)
	}
	_, err = s.st.ResetBusyArtifacts(ctx)
	return err
}

func toStreamInfos(streams []store.Stream) []StreamInfo {
	out := make([]StreamInfo, 0, len(streams))
	for _, st := range streams {
		out = append(out, StreamInfo{
			Index:     st.Index,
			CodecType: st.CodecType,
			CodecName: st.CodecName,
			Language:  st.Language,
			Title:     st.Title,
			IsDefault: st.IsDefault,
		})
	}
	return out
}
