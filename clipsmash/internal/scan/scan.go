// Package scan walks configured media roots, records files, matches sidecars,
// and enqueues ingestion jobs. It only detects changes; processing happens in
// the ingest package via the persistent job queue.
package scan

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io/fs"
	"log/slog"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"clipsmash/internal/config"
	"clipsmash/internal/scanmeta"
	"clipsmash/internal/store"
)

// ProcessVersion is bumped when extraction/parsing/passage/selection logic
// changes so unchanged files are reprocessed.
//
// 3: image subtitles (PGS/VobSub) become sources and the OCR worker can
// produce their searchable text.
const ProcessVersion = "3"

// ProcessingIdentity is the durable identity of the desired subtitle index.
// It combines the logic version with the passage/search policy that shapes
// passages, so changing either marks existing indexes stale and causes them
// to be rebuilt. It is independent of probe success: a crash after probing
// must not mark downstream work current.
//
// ocrReady reports whether the OCR worker is currently usable. When OCR is
// enabled it participates in the identity: a worker that becomes available
// (or unavailable) changes the identity, so the scanner enqueues affected
// files and their indexes rebuild. This is what lets a deployment recover
// automatically after installing/repairing the worker.
func ProcessingIdentity(cfg config.Config, ocrReady bool) string {
	ocr := "off"
	var readyPart string
	if cfg.OCRConfig.OCREnabled {
		ocr = cfg.OCRConfig.OCREngine
		readyPart = fmt.Sprintf("|ocr_ready=%d", boolInt(ocrReady))
	}
	h := sha256.New()
	fmt.Fprintf(h, "v%s|passage_tokens=%d|query_tokens=%d|gap_ms=%d|ocr=%s%s",
		ProcessVersion, cfg.PassageMaxTokens, cfg.MaxQueryTokens, cfg.MaxGapMS, ocr, readyPart)
	return hex.EncodeToString(h.Sum(nil))[:16]
}

func boolInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

// Scanner walks media roots.
type Scanner struct {
	st  *store.Store
	cfg config.Config
	log *slog.Logger
	// ocrReady reports whether the OCR worker is currently usable; it
	// participates in the processing identity so a worker that becomes
	// available or unavailable re-enqueues affected files. Nil means the
	// caller has not wired a worker (treated as not ready).
	ocrReady func() bool
}

// New creates a Scanner.
func New(st *store.Store, cfg config.Config, log *slog.Logger) *Scanner {
	if log == nil {
		log = slog.Default()
	}
	return &Scanner{st: st, cfg: cfg, log: log}
}

// SetOCRReady wires the OCR availability probe used by the processing
// identity. It must produce the same answer as the ingester's own probe so
// scanner input hashes and stored index identities agree.
func (sc *Scanner) SetOCRReady(fn func() bool) {
	sc.ocrReady = fn
}

func (sc *Scanner) ocrReadyNow() bool {
	return sc.ocrReady != nil && sc.ocrReady()
}

type dirEntry struct {
	path    string
	name    string
	size    int64
	mtimeNS int64
}

type fileMatch struct {
	video    dirEntry
	sidecars []dirEntry
	relPath  string
}

// Run performs one full scan and returns the accumulated stats.
func (sc *Scanner) Run(ctx context.Context, trigger string) (store.ScanStats, error) {
	var stats store.ScanStats
	rootsDesc := make([]string, 0, len(sc.cfg.Roots))
	for _, r := range sc.cfg.Roots {
		rootsDesc = append(rootsDesc, r.Kind+":"+r.Path)
	}
	scanID, err := sc.st.StartScan(ctx, trigger, strings.Join(rootsDesc, ","))
	if err != nil {
		return stats, err
	}
	var errs []string
	addErr := func(format string, args ...any) {
		msg := fmt.Sprintf(format, args...)
		sc.log.Warn("scan", "error", msg)
		if len(errs) < 100 {
			errs = append(errs, msg)
		}
	}

	// Existing sidecar fingerprints per root, for change detection.
	knownSidecars := map[string][]store.SidecarFingerprint{}
	for _, root := range sc.cfg.Roots {
		fps, err := sc.st.SidecarFingerprints(ctx, root.Path)
		if err != nil {
			addErr("load sidecar fingerprints for %s: %v", root.Path, err)
		}
		knownSidecars[root.Path] = fps
	}

	for _, root := range sc.cfg.Roots {
		if err := ctx.Err(); err != nil {
			addErr("scan canceled: %v", err)
			break
		}
		info, err := os.Stat(root.Path)
		if err != nil {
			addErr("root unavailable: %s: %v", root.Path, err)
			continue
		}
		if !info.IsDir() {
			addErr("root is not a directory: %s", root.Path)
			continue
		}
		seenSidecars := map[string]bool{}
		seenVideos := map[string]bool{}
		matches, complete, walkErr := sc.walkRoot(ctx, root, addErr)
		if walkErr != nil {
			addErr("walk %s: %v", root.Path, walkErr)
			complete = false
		}
		for _, m := range matches {
			seenVideos[m.video.path] = true
			for _, s := range m.sidecars {
				seenSidecars[s.path] = true
			}
			stats.FilesSeen++
			stats.SidecarsSeen += len(m.sidecars)
			id, res, err := sc.upsert(ctx, root, m, scanID)
			if err != nil {
				addErr("catalog %s: %v", m.video.path, err)
				continue
			}
			if res.Created {
				stats.FilesAdded++
			}
			if res.Changed {
				stats.FilesChanged++
			}
			hash := sc.inputHash(sc.cfg, m)
			_, enqueued, err := sc.st.EnqueueJob(ctx, "ingest", "file:"+m.video.path, &id, hash, "", 0, false)
			if err != nil {
				addErr("enqueue ingest %s: %v", m.video.path, err)
				continue
			}
			if enqueued {
				stats.Enqueued++
			}
		}
		// Sidecars that disappeared or changed: reprocess their file. Only
		// when the walk was complete; an unreadable subtree cannot prove a
		// sidecar was removed.
		if complete {
			for _, fp := range knownSidecars[root.Path] {
				if seenSidecars[fp.Path] {
					continue
				}
				file, err := sc.st.GetFile(ctx, fp.FileID)
				if err != nil {
					continue
				}
				if !seenVideos[file.Path] {
					continue // media itself is gone; missing detection handles it
				}
				hash := sc.inputHash(sc.cfg, fileMatch{
					video: dirEntry{path: file.Path, size: file.Size, mtimeNS: file.MtimeNS},
				})
				_, enqueued, err := sc.st.EnqueueJob(ctx, "ingest", "file:"+file.Path, &file.ID, hash, "sidecar changed", 0, false)
				if err != nil {
					addErr("enqueue sidecar removal %s: %v", file.Path, err)
					continue
				}
				if enqueued {
					stats.Enqueued++
				}
			}
		}
		if !complete {
			// Do not confirm removals from an incomplete traversal: a NAS
			// can fail an individual directory read after the root was
			// reached, and those files are simply unobserved, not gone.
			addErr("scan of %s was incomplete; skipped missing-file confirmation", root.Path)
			continue
		}
		missing, err := sc.st.MarkMissing(ctx, root.Path, scanID)
		if err != nil {
			addErr("mark missing for %s: %v", root.Path, err)
		}
		stats.FilesMissing += int(missing)
	}

	state := "done"
	if ctx.Err() != nil {
		state = "failed"
	}
	stats.Errors = strings.Join(errs, "\n")
	if err := sc.st.FinishScan(ctx, scanID, state, stats); err != nil {
		return stats, err
	}
	return stats, nil
}

func (sc *Scanner) upsert(ctx context.Context, root config.Root, m fileMatch, scanID int64) (int64, store.UpsertResult, error) {
	identity := scanmeta.ParsePath(root.Kind, m.relPath)
	res, err := sc.st.UpsertFile(ctx, store.FileUpsert{
		Root:         root.Path,
		Kind:         root.Kind,
		RelPath:      m.relPath,
		Path:         m.video.path,
		Size:         m.video.size,
		MtimeNS:      m.video.mtimeNS,
		Title:        identity.Title,
		Year:         identity.Year,
		ShowTitle:    identity.Show,
		Season:       identity.Season,
		Episode:      identity.Episode,
		EpisodeEnd:   identity.EpisodeEnd,
		EpisodeTitle: identity.EpisodeTitle,
		ScanID:       scanID,
	})
	return res.ID, res, err
}

// walkRoot collects media files with their matched sidecars. complete reports
// whether every directory and entry under the root was observed; false means
// some subtree failed (permission error, transient I/O) and the catalog must
// not treat unobserved files as removed.
func (sc *Scanner) walkRoot(ctx context.Context, root config.Root, addErr func(string, ...any)) ([]fileMatch, bool, error) {
	videosByDir := map[string][]dirEntry{}
	sidecarsByDir := map[string][]dirEntry{}
	complete := true
	err := filepath.WalkDir(root.Path, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			addErr("walk %s: %v", path, err)
			complete = false
			if d != nil && d.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		if d.IsDir() {
			if path != root.Path && skipDir(d.Name()) {
				return fs.SkipDir
			}
			return nil
		}
		if skipFile(d.Name()) {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			addErr("stat %s: %v", path, err)
			complete = false
			return nil
		}
		e := dirEntry{path: path, name: d.Name(), size: info.Size(), mtimeNS: info.ModTime().UnixNano()}
		dir := filepath.Dir(path)
		switch {
		case scanmeta.IsVideoFile(d.Name()):
			videosByDir[dir] = append(videosByDir[dir], e)
		case scanmeta.IsTextSubtitle(d.Name()):
			sidecarsByDir[dir] = append(sidecarsByDir[dir], e)
		}
		return nil
	})
	if err != nil {
		return nil, false, err
	}
	var out []fileMatch
	for dir, videos := range videosByDir {
		sidecars := sidecarsByDir[dir]
		for _, v := range videos {
			rel, relErr := filepath.Rel(root.Path, v.path)
			if relErr != nil {
				rel = v.path
			}
			m := fileMatch{video: v, relPath: filepath.ToSlash(rel)}
			stem := scanmeta.SidecarStem(v.name)
			for _, s := range sidecars {
				if scanmeta.MatchSidecar(stem, s.name) {
					m.sidecars = append(m.sidecars, s)
				}
			}
			out = append(out, m)
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].video.path < out[j].video.path })
	return out, complete, nil
}

func skipDir(name string) bool {
	if strings.HasPrefix(name, ".") {
		return true
	}
	switch name {
	case "@eaDir", "#recycle", "lost+found", "System Volume Information", "$RECYCLE.BIN":
		return true
	}
	return false
}

func skipFile(name string) bool {
	if strings.HasPrefix(name, ".") {
		return true
	}
	return strings.HasSuffix(name, ".part")
}

// inputHash captures everything that determines an ingest result: the
// processing identity (logic version plus passage policy plus OCR
// availability), the media fingerprint, and the matched sidecar
// fingerprints.
func (sc *Scanner) inputHash(cfg config.Config, m fileMatch) string {
	sidecars := append([]dirEntry(nil), m.sidecars...)
	sort.Slice(sidecars, func(i, j int) bool { return sidecars[i].path < sidecars[j].path })
	h := sha256.New()
	fmt.Fprintf(h, "%s|%s|%d|%d", ProcessingIdentity(cfg, sc.ocrReadyNow()), m.video.path, m.video.size, m.video.mtimeNS)
	for _, s := range sidecars {
		fmt.Fprintf(h, "|%s|%d|%d", s.path, s.size, s.mtimeNS)
	}
	return hex.EncodeToString(h.Sum(nil))[:32]
}
