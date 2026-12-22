// Package ingest inspects one media file with FFprobe, discovers subtitle
// sources, selects one, extracts/parses cues, and builds the searchable
// passage index. It runs inside persistent jobs.
package ingest

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"os/exec"
	"path/filepath"
	"strings"

	"clipsmash/internal/config"
	"clipsmash/internal/lang"
	"clipsmash/internal/ocr"
	"clipsmash/internal/playback"
	"clipsmash/internal/probe"
	"clipsmash/internal/scan"
	"clipsmash/internal/scanmeta"
	"clipsmash/internal/search"
	"clipsmash/internal/store"
	"clipsmash/internal/subtitle"
)

// Ingester processes one media file.
type Ingester struct {
	st  *store.Store
	cfg config.Config
	log *slog.Logger
	// OCR executes the Python worker for image subtitles; nil disables OCR
	// (image-only files stay in the image_only coverage state).
	OCR *ocr.Runner
}

// New creates an Ingester.
func New(st *store.Store, cfg config.Config, log *slog.Logger) *Ingester {
	if log == nil {
		log = slog.Default()
	}
	return &Ingester{st: st, cfg: cfg, log: log}
}

var textSubtitleCodecs = map[string]bool{
	"subrip":   true,
	"srt":      true,
	"ass":      true,
	"ssa":      true,
	"mov_text": true,
	"webvtt":   true,
	"text":     true,
	"microdvd": true,
}

// ImageSubtitleCodecs are bitmap subtitle codecs that the OCR worker can
// turn into searchable text when OCR is configured. Exported for the
// store's coverage classification, which must count the same set.
var ImageSubtitleCodecs = map[string]bool{
	"hdmv_pgs_subtitle": true,
	"dvd_subtitle":      true,
}

const (
	maxCuesPerSource = 200_000
	maxExtractBytes  = 64 << 20
	maxSidecarBytes  = 32 << 20
)

// Run processes a file. Probe failures are returned as errors so the job
// retries; per-source indexing failures are recorded on the source rows and
// the job still completes with a diagnostic detail.
//
// force rebuilds every source even when the recorded processing identity and
// media fingerprint already match (manual reprocess).
func (ing *Ingester) Run(ctx context.Context, fileID int64, force bool) (string, error) {
	file, err := ing.st.GetFile(ctx, fileID)
	if err != nil {
		return "", fmt.Errorf("load file %d: %w", fileID, err)
	}
	// The desired identity includes the OCR availability probe (cached per
	// process with a short TTL): when the worker becomes available or
	// unavailable the identity changes, so the scanner's input hash changes
	// and affected files are re-enqueued and rebuilt. This is what lets a
	// deployment recover automatically after installing or repairing the
	// worker, instead of files staying image_only until manually reprocessed.
	ocrReady := ing.ocrReadyNow(ctx)
	want := scan.ProcessingIdentity(ing.cfg, ocrReady)
	// stale is derived from durable state, not from this attempt's probe
	// outcome: a crash after probing must not make existing embedded sources
	// look current, and a policy/config change must rebuild passages.
	stale := force ||
		file.ProbeState != "ok" ||
		file.IndexVersion != want ||
		file.IndexSize != file.Size ||
		file.IndexMtimeNS != file.MtimeNS

	if _, err := os.Stat(file.Path); err != nil {
		return "", fmt.Errorf("media unavailable: %w", err)
	}

	// Discover sidecars before touching any stored source. If the directory
	// cannot be enumerated completely we must not prune: an unobserved
	// sidecar is not a removed sidecar. Return a retryable error so the
	// previous inventory and search index stay intact.
	sidecars, err := ing.discoverSidecars(file)
	if err != nil {
		return "", err
	}

	// The old successful identity stops being valid the moment we begin
	// replacing probe/source/passage state. Persist that before any mutation
	// so an interruption (or a later configuration rollback) cannot make the
	// partially replaced index look current.
	if stale {
		if err := ing.st.MarkIndexDirty(ctx, fileID); err != nil {
			return "", fmt.Errorf("mark index dirty: %w", err)
		}
	}

	probeCtx, cancel := context.WithTimeout(ctx, ing.cfg.SubprocessTimeout())
	defer cancel()
	result, err := probe.Probe(probeCtx, ing.cfg.FFprobePath, file.Path)
	if err != nil {
		_ = ing.st.SetProbeError(ctx, fileID, err.Error())
		return "", err
	}

	streams := make([]store.Stream, 0, len(result.Streams))
	for _, s := range result.Streams {
		streams = append(streams, store.Stream{
			FileID:       fileID,
			Index:        s.Index,
			CodecType:    s.CodecType,
			CodecName:    s.CodecName,
			Language:     s.Language,
			Title:        s.Title,
			IsDefault:    s.IsDefault,
			IsForced:     s.IsForced,
			IsCommentary: s.IsCommentary,
			Channels:     s.Channels,
			Width:        s.Width,
			Height:       s.Height,
		})
	}
	if err := ing.st.ApplyProbe(ctx, fileID, store.ProbeUpdate{
		DurationMS: result.DurationMS,
		Container:  playback.NormalizeContainer(result.FormatName),
		Streams:    streams,
	}); err != nil {
		return "", fmt.Errorf("store probe: %w", err)
	}

	// Upsert subtitle sources: embedded text streams, sidecars, and (when
	// OCR is configured) embedded image streams. Image sources are created
	// whenever a runner exists — even when the worker is currently
	// unavailable, so a probe failure surfaces as a retryable source
	// failure (visible in the UI) instead of silently pruning a track that
	// will be OCR-able once the worker is repaired.
	ocrConfigured := ing.OCR != nil
	var keep []string
	byIdentity := map[string]*store.SubtitleSource{}
	for _, s := range result.Streams {
		if s.CodecType != "subtitle" {
			continue
		}
		var src *store.SubtitleSource
		if textSubtitleCodecs[s.CodecName] {
			rawLang := strings.ToLower(strings.TrimSpace(s.Language))
			canonical := canonicalLanguage(rawLang)
			src = &store.SubtitleSource{
				FileID:       fileID,
				Identity:     fmt.Sprintf("embedded:%d", s.Index),
				Kind:         "embedded",
				StreamIndex:  intPtr(s.Index),
				Format:       s.CodecName,
				Language:     canonical,
				Title:        s.Title,
				IsDefault:    s.IsDefault,
				IsForced:     s.IsForced,
				IsCommentary: s.IsCommentary || titleHas(s.Title, "commentary"),
				IsSDH:        s.IsHearingImpaired || titleHas(s.Title, "sdh") || titleHas(s.Title, "hearing impaired"),
				Candidate:    isCandidateLanguage(canonical) && !(s.IsCommentary || titleHas(s.Title, "commentary")),
			}
		} else if imageSubtitleCodecs[s.CodecName] && ocrConfigured && isCandidateLanguage(canonicalLanguage(s.Language)) {
			// Image sources keep the identity namespace distinct from text
			// sources so a codec that changes family (e.g. subrip -> PGS)
			// cannot alias an existing source.
			rawLang := strings.ToLower(strings.TrimSpace(s.Language))
			canonical := canonicalLanguage(rawLang)
			src = &store.SubtitleSource{
				FileID:       fileID,
				Identity:     fmt.Sprintf("embedded_image:%d", s.Index),
				Kind:         "embedded_image",
				StreamIndex:  intPtr(s.Index),
				Format:       s.CodecName,
				Language:     canonical,
				Title:        s.Title,
				IsDefault:    s.IsDefault,
				IsForced:     s.IsForced,
				IsCommentary: s.IsCommentary || titleHas(s.Title, "commentary"),
				IsSDH:        s.IsHearingImpaired || titleHas(s.Title, "sdh") || titleHas(s.Title, "hearing impaired"),
				Candidate:    isCandidateLanguage(canonical) && !(s.IsCommentary || titleHas(s.Title, "commentary")),
			}
		} else {
			continue
		}
		id, err := ing.st.UpsertSubtitleSource(ctx, *src)
		if err != nil {
			return "", err
		}
		got, err := ing.st.GetSubtitleSource(ctx, id)
		if err != nil {
			return "", err
		}
		keep = append(keep, src.Identity)
		byIdentity[src.Identity] = got
	}
	for _, sc := range sidecars {
		langCode := scanmeta.SidecarLanguage(sc.name)
		forced, sdh, commentary := scanmeta.SidecarFlags(sc.name)
		src := store.SubtitleSource{
			FileID:       fileID,
			Identity:     sc.identity,
			Kind:         "sidecar",
			Path:         sc.path,
			Format:       sc.format,
			Language:     langCode,
			IsForced:     forced,
			IsSDH:        sdh,
			IsCommentary: commentary,
			Candidate:    isCandidateLanguage(langCode) && !commentary,
			Size:         sc.size,
			MtimeNS:      sc.mtimeNS,
		}
		id, err := ing.st.UpsertSubtitleSource(ctx, src)
		if err != nil {
			return "", err
		}
		got, err := ing.st.GetSubtitleSource(ctx, id)
		if err != nil {
			return "", err
		}
		keep = append(keep, src.Identity)
		byIdentity[src.Identity] = got
	}

	pruned, err := ing.st.PruneSubtitleSources(ctx, fileID, keep)
	if err != nil {
		return "", fmt.Errorf("prune sources: %w", err)
	}

	sources := make([]store.SubtitleSource, 0, len(byIdentity))
	for _, s := range byIdentity {
		sources = append(sources, *s)
	}

	// Preserve a manual selection when it still points at a usable source.
	selection, err := ing.st.GetSelection(ctx, fileID)
	if err != nil {
		return "", err
	}
	if selection.Mode == "manual" && selection.SourceID != nil {
		if _, ok := byIdentity[identityForSource(sources, *selection.SourceID)]; ok {
			// still present; leave selection untouched
		} else {
			selection.Mode = "auto"
		}
	}

	if selection.Mode != "manual" || selection.SourceID == nil {
		chosen, reason := ChooseSource(sources)
		var sid *int64
		if chosen != nil {
			sid = &chosen.ID
		}
		if err := ing.st.SetSelection(ctx, fileID, sid, "auto", reason); err != nil {
			return "", err
		}
		selection.SourceID = sid
		selection.Mode = "auto"
		selection.Reason = reason
	}

	// Index candidate sources that are new, changed, or affected by a media
	// change. Embedded tracks are batched into one FFmpeg pass so a file is
	// read from the share only once even with several English tracks.
	// OCR'd image sources are indexed last (after text) so a file with
	// both kinds is searchable from text as early as possible.
	failures := 0
	indexedSet := map[int64]bool{}
	var embeddedToIndex []store.SubtitleSource
	var imageToIndex []store.SubtitleSource
	for i := range sources {
		src := &sources[i]
		if !src.Candidate {
			continue
		}
		needs := src.Status != "indexed" || stale
		if !needs {
			indexedSet[src.ID] = true
			continue
		}
		switch src.Kind {
		case "embedded":
			embeddedToIndex = append(embeddedToIndex, *src)
		case "embedded_image":
			imageToIndex = append(imageToIndex, *src)
		default:
			if _, err := ing.indexSource(ctx, file, src); err != nil {
				ing.log.Warn("index source failed", "file", file.Path, "source", src.Identity, "error", err)
				_ = ing.st.SetSourceStatus(ctx, src.ID, "failed", err.Error(), 0)
				failures++
				continue
			}
			indexedSet[src.ID] = true
		}
	}
	if len(embeddedToIndex) > 0 {
		results := ing.indexEmbeddedBatch(ctx, file, embeddedToIndex)
		for i := range embeddedToIndex {
			src := &embeddedToIndex[i]
			res, ok := results[src.ID]
			if !ok || res.err != nil {
				msg := "no extraction result"
				if ok && res.err != nil {
					msg = res.err.Error()
				}
				ing.log.Warn("index source failed", "file", file.Path, "source", src.Identity, "error", msg)
				_ = ing.st.SetSourceStatus(ctx, src.ID, "failed", msg, 0)
				failures++
				continue
			}
			indexedSet[src.ID] = true
		}
	}

	ocrFailures := 0
	for _, img := range imageToIndex {
		src := img
		cues, err := ing.ocrSource(ctx, file, &src)
		if err != nil {
			ing.log.Warn("image source OCR failed", "file", file.Path, "source", src.Identity, "error", err)
			_ = ing.st.SetSourceStatus(ctx, src.ID, "failed", err.Error(), 0)
			failures++
			ocrFailures++
			continue
		}
		if err := ing.replaceIndex(ctx, &src, cues); err != nil {
			ing.log.Warn("image source index failed", "file", file.Path, "source", src.Identity, "error", err)
			_ = ing.st.SetSourceStatus(ctx, src.ID, "failed", err.Error(), 0)
			failures++
			ocrFailures++
			continue
		}
		indexedSet[src.ID] = true
	}

	// If the best source failed to index, fall back to the next best that
	// did index.
	if selection.SourceID == nil || !indexedSet[*selection.SourceID] {
		var okSources []store.SubtitleSource
		for _, s := range sources {
			if indexedSet[s.ID] && s.Candidate && !s.IsForced && !s.IsCommentary {
				okSources = append(okSources, s)
			}
		}
		chosen, reason := ChooseSource(okSources)
		if chosen != nil {
			if err := ing.st.SetSelection(ctx, fileID, &chosen.ID, "auto", reason+" (fallback after indexing failure)"); err != nil {
				return "", err
			}
			selection.SourceID = &chosen.ID
			selection.Mode = "auto"
		}
	}

	if stale {
		if paths, err := ing.st.DeleteArtifactsForFile(ctx, fileID); err == nil {
			for _, p := range paths {
				_ = os.Remove(p)
			}
		}
	}

	indexedCandidates := 0
	selectableFailed := 0
	usableSelection := selection.SourceID != nil && indexedSet[*selection.SourceID]
	for _, s := range sources {
		if s.Candidate && indexedSet[s.ID] {
			indexedCandidates++
		}
		// A selectable source is one ChooseSource could auto-select: an
		// English/undetermined full-dialogue or SDH track, not forced or
		// commentary. If any failed to index, the automatic index is
		// incomplete even when a different (forced) track succeeded.
		if s.Candidate && !s.IsForced && !s.IsCommentary && !indexedSet[s.ID] {
			selectableFailed++
		}
	}
	detail := fmt.Sprintf("indexed %d/%d candidate sources; %d failed; %d sources pruned",
		countIndexed(sources, indexedSet), countCandidates(sources), failures, pruned)
	if failures > 0 {
		detail += "; see subtitle source errors"
	}
	// A file whose only candidate sources are forced/partial has no
	// automatically selectable full-dialogue track. That is a settled state,
	// not a processing failure: the indexed track stays available through a
	// manual override.
	if !usableSelection && selectableFailed == 0 && indexedCandidates > 0 {
		detail += "; no full-dialogue source; select a track manually"
	}
	// If candidates existed but none produced a usable index, let the job
	// retry: extraction can fail transiently (network share hiccups, process
	// interruption) and the UI surfaces the final failure.
	if countCandidates(sources) > 0 && indexedCandidates == 0 {
		return detail, fmt.Errorf("no candidate subtitle source could be indexed (%d failed)", failures)
	}
	// A successful forced-only track must not settle a file whose selectable
	// full-dialogue source failed transiently: there is then no automatically
	// searchable index and the job stays retryable.
	if !usableSelection && selectableFailed > 0 {
		return detail, fmt.Errorf("no selectable full-dialogue subtitle source could be indexed (%d failed)", failures)
	}
	// A failed OCR source must not settle the whole file either: even when
	// a text track keeps the file searchable, marking the OCR generation
	// current would let future scans reuse the completed input hash and
	// never retry the image track — leaving it permanently failed and
	// unavailable for manual selection. Return a retryable error instead;
	// the previous index survives and the job retries with backoff.
	if ocrFailures > 0 {
		detail += "; OCR pending"
		return detail, fmt.Errorf("%d image subtitle source(s) failed OCR (%d failed)", ocrFailures, failures)
	}
	if err := ing.st.SetIndexState(ctx, fileID, want, file.Size, file.MtimeNS); err != nil {
		return detail, err
	}
	return detail, nil
}

func countIndexed(sources []store.SubtitleSource, indexed map[int64]bool) int {
	n := 0
	for _, s := range sources {
		if indexed[s.ID] {
			n++
		}
	}
	return n
}

func countCandidates(sources []store.SubtitleSource) int {
	n := 0
	for _, s := range sources {
		if s.Candidate {
			n++
		}
	}
	return n
}

func identityForSource(sources []store.SubtitleSource, id int64) string {
	for _, s := range sources {
		if s.ID == id {
			return s.Identity
		}
	}
	return ""
}

// indexSource extracts, parses, and indexes one sidecar (or a single
// embedded track) atomically.
func (ing *Ingester) indexSource(ctx context.Context, file *store.File, src *store.SubtitleSource) (int, error) {
	parsed, err := ing.extractCues(ctx, file, src)
	if err != nil {
		return 0, err
	}
	if err := ing.replaceIndex(ctx, src, parsed); err != nil {
		return 0, err
	}
	return len(parsed), nil
}

func (ing *Ingester) extractCues(ctx context.Context, file *store.File, src *store.SubtitleSource) ([]subtitle.Cue, error) {
	switch src.Kind {
	case "sidecar":
		return ing.parseSidecar(src)
	case "embedded":
		if src.StreamIndex == nil {
			return nil, errors.New("embedded source without stream index")
		}
		return ing.extractEmbedded(ctx, file, *src.StreamIndex)
	case "embedded_image":
		if src.StreamIndex == nil {
			return nil, errors.New("embedded image source without stream index")
		}
		return ing.ocrSource(ctx, file, src)
	default:
		return nil, fmt.Errorf("unknown source kind %q", src.Kind)
	}
}

// replaceIndex validates parsed cues, normalizes them, derives passages, and
// commits the replacement index.
func (ing *Ingester) replaceIndex(ctx context.Context, src *store.SubtitleSource, parsed []subtitle.Cue) error {
	if len(parsed) == 0 {
		return errors.New("no cues parsed")
	}
	if len(parsed) > maxCuesPerSource {
		return fmt.Errorf("too many cues: %d", len(parsed))
	}
	cues := make([]store.Cue, 0, len(parsed))
	for i, c := range parsed {
		norm := subtitle.NormalizeText(c.Text)
		cues = append(cues, store.Cue{Ord: i, StartMS: c.StartMS, EndMS: c.EndMS, Text: c.Text, Norm: norm})
	}
	passages := search.BuildPassages(cues, search.PassageConfig{
		MaxTokens:      ing.cfg.PassageMaxTokens,
		MaxQueryTokens: ing.cfg.MaxQueryTokens,
		MaxGapMS:       ing.cfg.MaxGapMS,
	})
	return ing.st.ReplaceSourceIndex(ctx, src.ID, cues, passages)
}

// embedResult is the per-source outcome of a batched extraction.
type embedResult struct {
	cues []subtitle.Cue
	err  error
}

// indexEmbeddedBatch extracts all needed embedded tracks in one FFmpeg pass
// (the container is read once regardless of track count), falling back to
// per-track extraction if the batch invocation fails.
func (ing *Ingester) indexEmbeddedBatch(ctx context.Context, file *store.File, sources []store.SubtitleSource) map[int64]embedResult {
	results := make(map[int64]embedResult, len(sources))
	fallback := func(err error) map[int64]embedResult {
		for i := range sources {
			src := &sources[i]
			if _, ok := results[src.ID]; ok {
				continue
			}
			cues, perr := ing.extractEmbedded(ctx, file, *src.StreamIndex)
			if perr == nil {
				perr = ing.replaceIndex(ctx, src, cues)
			}
			results[src.ID] = embedResult{err: perr}
		}
		return results
	}
	if len(sources) == 1 {
		src := &sources[0]
		cues, err := ing.extractEmbedded(ctx, file, *src.StreamIndex)
		if err == nil {
			err = ing.replaceIndex(ctx, src, cues)
		}
		results[src.ID] = embedResult{err: err}
		return results
	}

	tmpRoot := filepath.Join(ing.cfg.DataDir, "tmp")
	if err := os.MkdirAll(tmpRoot, 0o755); err != nil {
		return fallback(err)
	}
	dir, err := os.MkdirTemp(tmpRoot, "extract-*")
	if err != nil {
		return fallback(err)
	}
	defer os.RemoveAll(dir)
	args := []string{"-v", "error", "-nostdin", "-i", file.Path}
	outs := make([]string, len(sources))
	for i := range sources {
		src := &sources[i]
		if src.StreamIndex == nil {
			results[src.ID] = embedResult{err: errors.New("embedded source without stream index")}
			continue
		}
		out := filepath.Join(dir, fmt.Sprintf("s%d.srt", i))
		outs[i] = out
		args = append(args, "-map", fmt.Sprintf("0:%d", *src.StreamIndex), "-c:s", "srt", "-f", "srt", out)
	}
	runCtx, cancel := context.WithTimeout(ctx, ing.cfg.ExtractionTimeout())
	defer cancel()
	cmd := exec.CommandContext(runCtx, ing.cfg.FFmpegPath, args...)
	var stderr bytes.Buffer
	cmd.Stderr = &limitedBuffer{buf: &stderr, remaining: 16 << 10}
	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(stderr.String())
		if msg == "" {
			msg = err.Error()
		}
		ing.log.Warn("batch subtitle extraction failed; falling back per track",
			"file", file.Path, "error", truncate(msg, 400))
		return fallback(fmt.Errorf("batch extraction: %s", truncate(msg, 800)))
	}
	for i := range sources {
		src := &sources[i]
		if _, ok := results[src.ID]; ok {
			continue
		}
		f, err := os.Open(outs[i])
		if err != nil {
			results[src.ID] = embedResult{err: err}
			continue
		}
		cues, perr := subtitle.ParseSRT(f)
		f.Close()
		if perr == nil {
			perr = ing.replaceIndex(ctx, src, cues)
		}
		results[src.ID] = embedResult{err: perr}
	}
	return results
}

func (ing *Ingester) parseSidecar(src *store.SubtitleSource) ([]subtitle.Cue, error) {
	info, err := os.Stat(src.Path)
	if err != nil {
		return nil, err
	}
	if info.Size() > maxSidecarBytes {
		return nil, fmt.Errorf("sidecar too large: %d bytes (limit %d)", info.Size(), maxSidecarBytes)
	}
	f, err := os.Open(src.Path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	format := src.Format
	if format == "" {
		format = strings.TrimPrefix(filepath.Ext(src.Path), ".")
	}
	return subtitle.Parse(format, f)
}

func (ing *Ingester) extractEmbedded(ctx context.Context, file *store.File, streamIndex int) ([]subtitle.Cue, error) {
	ctx, cancel := context.WithTimeout(ctx, ing.cfg.ExtractionTimeout())
	defer cancel()
	cmd := exec.CommandContext(ctx, ing.cfg.FFmpegPath,
		"-v", "error", "-nostdin",
		"-i", file.Path,
		"-map", fmt.Sprintf("0:%d", streamIndex),
		"-c:s", "srt",
		"-f", "srt",
		"-",
	)
	var stdout, stderr bytes.Buffer
	cmd.Stdout = &limitedBuffer{buf: &stdout, remaining: maxExtractBytes}
	cmd.Stderr = &limitedBuffer{buf: &stderr, remaining: 16 << 10}
	if err := cmd.Run(); err != nil {
		msg := strings.TrimSpace(stderr.String())
		if msg == "" {
			msg = err.Error()
		}
		return nil, fmt.Errorf("extract stream %d: %s", streamIndex, truncate(msg, 1200))
	}
	return subtitle.ParseSRT(bytes.NewReader(stdout.Bytes()))
}

type sidecarFile struct {
	path     string
	name     string
	identity string
	format   string
	size     int64
	mtimeNS  int64
}

// discoverSidecars lists matching text sidecars next to the media file. It
// returns an error when the directory cannot be read or an entry cannot be
// statted: a partial list must never be treated as authoritative, or pruning
// would delete sources that were merely unobserved.
func (ing *Ingester) discoverSidecars(file *store.File) ([]sidecarFile, error) {
	dir := filepath.Dir(file.Path)
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil, fmt.Errorf("read sidecar directory %s: %w", dir, err)
	}
	mediaStem := scanmeta.SidecarStem(filepath.Base(file.Path))
	var out []sidecarFile
	for _, e := range entries {
		if e.IsDir() || !scanmeta.IsTextSubtitle(e.Name()) || !scanmeta.MatchSidecar(mediaStem, e.Name()) {
			continue
		}
		info, err := e.Info()
		if err != nil {
			return nil, fmt.Errorf("stat sidecar %s: %w", filepath.Join(dir, e.Name()), err)
		}
		rel, err := filepath.Rel(file.Root, filepath.Join(dir, e.Name()))
		if err != nil {
			rel = filepath.Join(dir, e.Name())
		}
		ext := strings.TrimPrefix(strings.ToLower(filepath.Ext(e.Name())), ".")
		out = append(out, sidecarFile{
			path:     filepath.Join(dir, e.Name()),
			name:     e.Name(),
			identity: "sidecar:" + filepath.ToSlash(rel),
			format:   ext,
			size:     info.Size(),
			mtimeNS:  info.ModTime().UnixNano(),
		})
	}
	return out, nil
}

// ChooseSource implements the deterministic subtitle preference:
// full non-commentary English dialogue first, SDH when needed, text
// sources (embedded before sidecar) before OCR-derived image sources.
// Forced-only tracks and commentary are excluded.
func ChooseSource(sources []store.SubtitleSource) (*store.SubtitleSource, string) {
	type scored struct {
		src    *store.SubtitleSource
		score  int
		reason string
	}
	var candidates []scored
	for i := range sources {
		s := &sources[i]
		if !s.Candidate || s.IsForced || s.IsCommentary {
			continue
		}
		score := 0
		var parts []string
		if s.Language == "en" {
			score += 8
			parts = append(parts, "English")
		} else if s.Language == "" {
			score += 1
			parts = append(parts, "undetermined language")
		}
		if !s.IsSDH {
			score += 4
			parts = append(parts, "full dialogue")
		} else {
			parts = append(parts, "SDH")
		}
		switch s.Kind {
		case "embedded":
			score += 2
			parts = append(parts, "embedded")
		case "sidecar":
			score += 2
			parts = append(parts, "sidecar")
		case "embedded_image":
			// OCR-derived text ranks below any real text track: subtitle
			// images can lose italics, formatting, and exact wording.
			parts = append(parts, "embedded image (OCR)")
		default:
			parts = append(parts, s.Kind)
		}
		if s.IsDefault {
			score++
			parts = append(parts, "default flag")
		}
		candidates = append(candidates, scored{src: s, score: score, reason: strings.Join(parts, ", ")})
	}
	if len(candidates) == 0 {
		return nil, "no full-dialogue English subtitle source"
	}
	kindClass := func(k string) int {
		if k == "embedded_image" {
			return 1 // OCR-derived text ranks below any real text track
		}
		return 0
	}
	kindRank := func(k string) int {
		switch k {
		case "embedded":
			return 0
		case "sidecar":
			return 1
		default:
			return 2
		}
	}
	less := func(a, b scored) bool {
		// Real text outranks OCR-derived text regardless of the other
		// preference dimensions: an English non-SDH image track must not
		// beat an undetermined-language text track, nor an English SDH
		// text track. Within the same class the accumulated score decides.
		ac, bc := kindClass(a.src.Kind), kindClass(b.src.Kind)
		if ac != bc {
			return ac < bc
		}
		if a.score != b.score {
			return a.score > b.score
		}
		ak, bk := kindRank(a.src.Kind), kindRank(b.src.Kind)
		if ak != bk {
			return ak < bk
		}
		ai, bi := 1<<30, 1<<30
		if a.src.StreamIndex != nil {
			ai = *a.src.StreamIndex
		}
		if b.src.StreamIndex != nil {
			bi = *b.src.StreamIndex
		}
		if ai != bi {
			return ai < bi
		}
		return a.src.Identity < b.src.Identity
	}
	best := candidates[0]
	for _, c := range candidates[1:] {
		if less(c, best) {
			best = c
		}
	}
	return best.src, fmt.Sprintf("%s %s selected: %s", best.src.Kind, best.src.Identity, best.reason)
}

func canonicalLanguage(raw string) string {
	raw = strings.ToLower(strings.TrimSpace(raw))
	switch raw {
	case "", "und", "unknown":
		return ""
	}
	if n := lang.Normalize(raw); n != "" {
		return n
	}
	return raw
}

func isCandidateLanguage(canonical string) bool {
	return canonical == "" || canonical == "en"
}

func titleHas(title, needle string) bool {
	return strings.Contains(strings.ToLower(title), needle)
}

func intPtr(v int) *int { return &v }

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
