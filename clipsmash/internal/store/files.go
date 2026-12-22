package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"
)

// FileUpsert is the identity/stat information a scan knows about a file.
type FileUpsert struct {
	Root         string
	Kind         string
	RelPath      string
	Path         string
	Size         int64
	MtimeNS      int64
	Title        string
	Year         int
	ShowTitle    string
	Season       int
	Episode      int
	EpisodeEnd   int
	EpisodeTitle string
	ScanID       int64
}

// UpsertResult reports what happened to a file row.
type UpsertResult struct {
	ID      int64
	Created bool
	Changed bool
	Missing bool // file was previously marked missing and is back
}

// UpsertFile inserts or refreshes a media file. Changed is true when the
// size/mtime changed, which means the file needs reprocessing.
func (s *Store) UpsertFile(ctx context.Context, f FileUpsert) (UpsertResult, error) {
	var res UpsertResult
	var id, size, mtime int64
	var availability string
	err := s.db.QueryRowContext(ctx,
		`SELECT id, size, mtime_ns, availability FROM media_files WHERE path = ?`, f.Path).
		Scan(&id, &size, &mtime, &availability)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		r, err := s.db.ExecContext(ctx, `
			INSERT INTO media_files
				(root, kind, rel_path, path, size, mtime_ns, title, year, show_title, season, episode, episode_end, episode_title,
				 availability, probe_state, last_seen_scan_id, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'present', 'pending', ?, unixepoch())`,
			f.Root, f.Kind, f.RelPath, f.Path, f.Size, f.MtimeNS,
			f.Title, f.Year, f.ShowTitle, f.Season, f.Episode, f.EpisodeEnd, f.EpisodeTitle, f.ScanID)
		if err != nil {
			return res, fmt.Errorf("insert media file: %w", err)
		}
		id, err = r.LastInsertId()
		if err != nil {
			return res, err
		}
		return UpsertResult{ID: id, Created: true, Changed: true}, nil
	case err != nil:
		return res, fmt.Errorf("lookup media file: %w", err)
	}

	changed := size != f.Size || mtime != f.MtimeNS
	_, err = s.db.ExecContext(ctx, `
		UPDATE media_files SET
			root = ?, kind = ?, rel_path = ?, size = ?, mtime_ns = ?,
			title = ?, year = ?, show_title = ?, season = ?, episode = ?, episode_end = ?, episode_title = ?,
			availability = 'present',
			probe_state = CASE WHEN ? THEN 'pending' ELSE probe_state END,
			last_seen_scan_id = ?, updated_at = unixepoch()
		WHERE id = ?`,
		f.Root, f.Kind, f.RelPath, f.Size, f.MtimeNS,
		f.Title, f.Year, f.ShowTitle, f.Season, f.Episode, f.EpisodeEnd, f.EpisodeTitle,
		changed, f.ScanID, id)
	if err != nil {
		return res, fmt.Errorf("update media file: %w", err)
	}
	return UpsertResult{ID: id, Changed: changed, Missing: availability == "missing"}, nil
}

// MarkMissing marks files under root that were not seen by scanID as missing.
// It must only be called when the root was reachable during the scan.
func (s *Store) MarkMissing(ctx context.Context, root string, scanID int64) (int64, error) {
	r, err := s.db.ExecContext(ctx, `
		UPDATE media_files SET availability = 'missing', updated_at = unixepoch()
		WHERE root = ? AND availability != 'missing' AND last_seen_scan_id != ?`, root, scanID)
	if err != nil {
		return 0, err
	}
	n, _ := r.RowsAffected()
	return n, nil
}

// GetFile loads one media file by ID.
func (s *Store) GetFile(ctx context.Context, id int64) (*File, error) {
	row := s.db.QueryRowContext(ctx, fileSelect+` WHERE id = ?`, id)
	f, err := scanFile(row)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return f, nil
}

// FileByPath loads one media file by absolute path.
func (s *Store) FileByPath(ctx context.Context, path string) (*File, error) {
	row := s.db.QueryRowContext(ctx, fileSelect+` WHERE path = ?`, path)
	f, err := scanFile(row)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return f, nil
}

const fileSelect = `SELECT id, root, kind, rel_path, path, size, mtime_ns, duration_ms, container,
	title, year, show_title, season, episode, episode_end, episode_title,
	availability, probe_state, probe_error, last_seen_scan_id,
	index_version, index_size, index_mtime_ns FROM media_files`

type scanner interface{ Scan(dest ...any) error }

func scanFile(row scanner) (*File, error) {
	var f File
	err := row.Scan(&f.ID, &f.Root, &f.Kind, &f.RelPath, &f.Path, &f.Size, &f.MtimeNS, &f.DurationMS, &f.Container,
		&f.Title, &f.Year, &f.ShowTitle, &f.Season, &f.Episode, &f.EpisodeEnd, &f.EpisodeTitle,
		&f.Availability, &f.ProbeState, &f.ProbeError, &f.LastSeenScanID,
		&f.IndexVersion, &f.IndexSize, &f.IndexMtimeNS)
	if err != nil {
		return nil, err
	}
	return &f, nil
}

// MarkIndexDirty clears the recorded processing identity and fingerprint
// before an ingestion that is about to replace sources or passages. Once
// replacement work starts the old successful identity no longer describes the
// committed index, so it must not be trusted even if a later run reverts the
// configuration. An interruption leaves the file dirty and thus stale for any
// desired identity.
func (s *Store) MarkIndexDirty(ctx context.Context, fileID int64) error {
	_, err := s.db.ExecContext(ctx, `
		UPDATE media_files SET index_version = '', index_size = -1, index_mtime_ns = -1, updated_at = unixepoch()
		WHERE id = ?`, fileID)
	return err
}

// SetIndexState records the media fingerprint and processing identity that
// produced the current index. Called only after ingestion has committed its
// results so an interrupted run stays stale.
func (s *Store) SetIndexState(ctx context.Context, fileID int64, version string, size, mtimeNS int64) error {
	_, err := s.db.ExecContext(ctx, `
		UPDATE media_files SET index_version = ?, index_size = ?, index_mtime_ns = ?, updated_at = unixepoch()
		WHERE id = ?`, version, size, mtimeNS, fileID)
	return err
}

// ProbeUpdate is the result of inspecting a media file with FFprobe.
type ProbeUpdate struct {
	DurationMS int64
	Container  string
	Streams    []Stream
}

// ApplyProbe replaces the stream list and probe outcome for a file in one
// transaction.
func (s *Store) ApplyProbe(ctx context.Context, fileID int64, up ProbeUpdate) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `DELETE FROM streams WHERE file_id = ?`, fileID); err != nil {
		return err
	}
	for _, st := range up.Streams {
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO streams (file_id, stream_index, codec_type, codec_name, language, title,
				is_default, is_forced, is_commentary, channels, width, height)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			fileID, st.Index, st.CodecType, st.CodecName, st.Language, st.Title,
			boolInt(st.IsDefault), boolInt(st.IsForced), boolInt(st.IsCommentary),
			st.Channels, st.Width, st.Height); err != nil {
			return fmt.Errorf("insert stream: %w", err)
		}
	}
	if _, err := tx.ExecContext(ctx, `
		UPDATE media_files SET duration_ms = ?, container = ?, probe_state = 'ok', probe_error = '', updated_at = unixepoch()
		WHERE id = ?`, up.DurationMS, up.Container, fileID); err != nil {
		return err
	}
	return tx.Commit()
}

// SetProbeError records a failed inspection.
func (s *Store) SetProbeError(ctx context.Context, fileID int64, msg string) error {
	_, err := s.db.ExecContext(ctx, `
		UPDATE media_files SET probe_state = 'failed', probe_error = ?, updated_at = unixepoch() WHERE id = ?`,
		msg, fileID)
	return err
}

// ListStreams returns the streams of a file ordered by stream index.
func (s *Store) ListStreams(ctx context.Context, fileID int64) ([]Stream, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, file_id, stream_index, codec_type, codec_name, language, title,
			is_default, is_forced, is_commentary, channels, width, height
		FROM streams WHERE file_id = ? ORDER BY stream_index`, fileID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Stream
	for rows.Next() {
		var st Stream
		var def, forced, comm int
		if err := rows.Scan(&st.ID, &st.FileID, &st.Index, &st.CodecType, &st.CodecName, &st.Language, &st.Title,
			&def, &forced, &comm, &st.Channels, &st.Width, &st.Height); err != nil {
			return nil, err
		}
		st.IsDefault, st.IsForced, st.IsCommentary = def != 0, forced != 0, comm != 0
		out = append(out, st)
	}
	return out, rows.Err()
}

// FileStatus is a file plus aggregated coverage information for the UI.
type FileStatus struct {
	File             *File
	SelectedSourceID *int64
	SelectedStatus   string
	SelectedCues     int
	SelectedLanguage string
	TextSourceCount  int
	CandidateCount   int
	PendingSources   int
	FailedSources    int
	ImageStreamCount int
	IndexedSources   int
	Status           string // searchable|indexing|image_only|no_text|text_unavailable|failed|missing|pending
}

// FilesWithStatus loads every catalogued file with the aggregates the library
// and coverage views need.
func (s *Store) FilesWithStatus(ctx context.Context) ([]FileStatus, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT mf.id, mf.root, mf.kind, mf.rel_path, mf.path, mf.size, mf.mtime_ns, mf.duration_ms, mf.container,
			mf.title, mf.year, mf.show_title, mf.season, mf.episode, mf.episode_end, mf.episode_title,
			mf.availability, mf.probe_state, mf.probe_error, mf.last_seen_scan_id,
			mf.index_version, mf.index_size, mf.index_mtime_ns,
			sel.source_id, COALESCE(ss.status, ''), COALESCE(ss.cue_count, 0), COALESCE(ss.language, ''),
			(SELECT COUNT(*) FROM subtitle_sources x WHERE x.file_id = mf.id AND x.kind = 'embedded') +
				(SELECT COUNT(*) FROM subtitle_sources x WHERE x.file_id = mf.id AND x.kind = 'sidecar') +
				(SELECT COUNT(*) FROM subtitle_sources x WHERE x.file_id = mf.id AND x.kind = 'embedded_image'),
			(SELECT COUNT(*) FROM subtitle_sources x WHERE x.file_id = mf.id AND x.candidate = 1),
			(SELECT COUNT(*) FROM subtitle_sources x WHERE x.file_id = mf.id AND x.candidate = 1 AND x.status = 'indexed'),
			(SELECT COUNT(*) FROM subtitle_sources x WHERE x.file_id = mf.id AND x.candidate = 1 AND x.status = 'new'),
			(SELECT COUNT(*) FROM subtitle_sources x WHERE x.file_id = mf.id AND x.candidate = 1 AND x.status = 'failed'),
			(SELECT COUNT(*) FROM streams st WHERE st.file_id = mf.id AND st.codec_type = 'subtitle'
				AND st.codec_name NOT IN ('subrip','srt','ass','ssa','mov_text','webvtt','text','microdvd')
				AND NOT EXISTS (SELECT 1 FROM subtitle_sources x WHERE x.file_id = mf.id
					AND x.kind = 'embedded_image' AND x.stream_index = st.stream_index))
		FROM media_files mf
		LEFT JOIN subtitle_selection sel ON sel.file_id = mf.id
		LEFT JOIN subtitle_sources ss ON ss.id = sel.source_id
		ORDER BY mf.kind, mf.show_title, mf.title, mf.season, mf.episode, mf.path`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []FileStatus
	for rows.Next() {
		var st FileStatus
		var f File
		var selID sql.NullInt64
		if err := rows.Scan(&f.ID, &f.Root, &f.Kind, &f.RelPath, &f.Path, &f.Size, &f.MtimeNS, &f.DurationMS, &f.Container,
			&f.Title, &f.Year, &f.ShowTitle, &f.Season, &f.Episode, &f.EpisodeEnd, &f.EpisodeTitle,
			&f.Availability, &f.ProbeState, &f.ProbeError, &f.LastSeenScanID,
			&f.IndexVersion, &f.IndexSize, &f.IndexMtimeNS,
			&selID, &st.SelectedStatus, &st.SelectedCues, &st.SelectedLanguage,
			&st.TextSourceCount, &st.CandidateCount, &st.IndexedSources, &st.PendingSources, &st.FailedSources, &st.ImageStreamCount); err != nil {
			return nil, err
		}
		if selID.Valid {
			v := selID.Int64
			st.SelectedSourceID = &v
		}
		st.File = &f
		st.Status = classifyStatus(&st)
		out = append(out, st)
	}
	return out, rows.Err()
}

func classifyStatus(st *FileStatus) string {
	f := st.File
	if f.Availability == "missing" {
		return "missing"
	}
	if f.ProbeState == "failed" {
		return "failed"
	}
	if st.SelectedSourceID != nil && st.SelectedStatus == "indexed" && st.SelectedCues > 0 {
		return "searchable"
	}
	if st.CandidateCount > 0 {
		if f.ProbeState == "pending" {
			return "pending"
		}
		if st.PendingSources > 0 {
			return "indexing"
		}
		if st.FailedSources > 0 {
			return "failed"
		}
		if st.IndexedSources >= st.CandidateCount {
			// Everything a forced/partial-only file can index is indexed;
			// automatic full-dialogue selection simply had no candidate.
			return "no_dialogue"
		}
		return "indexing"
	}
	if st.TextSourceCount > 0 {
		return "text_unavailable"
	}
	if st.ImageStreamCount > 0 {
		return "image_only"
	}
	if f.ProbeState == "pending" {
		return "pending"
	}
	return "no_text"
}

// Coverage summarizes file statuses.
type Coverage struct {
	Total           int
	Present         int
	Missing         int
	Searchable      int
	Indexing        int
	Pending         int
	TextUnavailable int
	ImageOnly       int
	NoText          int
	ProbeFailed     int
	NoDialogue      int
}

// Summarize counts statuses.
func Summarize(files []FileStatus) Coverage {
	c := Coverage{Total: len(files)}
	for _, f := range files {
		if f.File.Availability == "missing" {
			c.Missing++
			continue
		}
		c.Present++
		switch f.Status {
		case "searchable":
			c.Searchable++
		case "indexing":
			c.Indexing++
		case "pending":
			c.Pending++
		case "text_unavailable":
			c.TextUnavailable++
		case "image_only":
			c.ImageOnly++
		case "no_text":
			c.NoText++
		case "failed":
			c.ProbeFailed++
		case "no_dialogue":
			c.NoDialogue++
		}
	}
	return c
}

// FileCount returns the number of catalogued files.
func (s *Store) FileCount(ctx context.Context) (int, error) {
	var n int
	err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM media_files`).Scan(&n)
	return n, err
}

// AudioLanguages returns the distinct known language codes of audio streams.
func (s *Store) AudioLanguages(ctx context.Context, fileID int64) ([]string, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT DISTINCT language FROM streams WHERE file_id = ? AND codec_type = 'audio' AND language != '' ORDER BY language`, fileID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []string
	for rows.Next() {
		var l string
		if err := rows.Scan(&l); err != nil {
			return nil, err
		}
		out = append(out, l)
	}
	return out, rows.Err()
}

// FilterFiles applies UI filters to a status list.
func FilterFiles(files []FileStatus, status, kind, query string) []FileStatus {
	query = strings.ToLower(strings.TrimSpace(query))
	var out []FileStatus
	for _, f := range files {
		if status != "" && status != "all" && f.Status != status {
			continue
		}
		if kind != "" && kind != "all" && f.File.Kind != kind {
			continue
		}
		if query != "" {
			hay := strings.ToLower(f.File.Title + " " + f.File.ShowTitle + " " + f.File.EpisodeTitle + " " + f.File.RelPath)
			if !strings.Contains(hay, query) {
				continue
			}
		}
		out = append(out, f)
	}
	sort.SliceStable(out, func(i, j int) bool {
		a, b := out[i].File, out[j].File
		if a.ShowTitle != b.ShowTitle {
			return a.ShowTitle < b.ShowTitle
		}
		if a.Season != b.Season {
			return a.Season < b.Season
		}
		if a.Episode != b.Episode {
			return a.Episode < b.Episode
		}
		if a.Title != b.Title {
			return a.Title < b.Title
		}
		return a.Path < b.Path
	})
	return out
}

func boolInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

// TimeFromUnix converts stored seconds to time.Time (zero for NULL/0).
func TimeFromUnix(sec int64) time.Time {
	if sec == 0 {
		return time.Time{}
	}
	return time.Unix(sec, 0).UTC()
}
