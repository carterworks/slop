package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
)

// UpsertSubtitleSource inserts or updates a subtitle source keyed by
// (file_id, identity). A fingerprint change resets the source to "new" so a
// rescan reprocesses it.
func (s *Store) UpsertSubtitleSource(ctx context.Context, src SubtitleSource) (int64, error) {
	var id int64
	var size, mtime int64
	var status string
	err := s.db.QueryRowContext(ctx,
		`SELECT id, size, mtime_ns, status FROM subtitle_sources WHERE file_id = ? AND identity = ?`,
		src.FileID, src.Identity).Scan(&id, &size, &mtime, &status)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		var streamIndex any
		if src.StreamIndex != nil {
			streamIndex = *src.StreamIndex
		}
		r, err := s.db.ExecContext(ctx, `
			INSERT INTO subtitle_sources
				(file_id, identity, kind, stream_index, path, format, language, title,
				 is_default, is_forced, is_commentary, is_sdh, candidate, status, size, mtime_ns)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?)`,
			src.FileID, src.Identity, src.Kind, streamIndex, src.Path, src.Format, src.Language, src.Title,
			boolInt(src.IsDefault), boolInt(src.IsForced), boolInt(src.IsCommentary), boolInt(src.IsSDH),
			boolInt(src.Candidate), src.Size, src.MtimeNS)
		if err != nil {
			return 0, fmt.Errorf("insert subtitle source: %w", err)
		}
		return r.LastInsertId()
	case err != nil:
		return 0, err
	}
	changed := size != src.Size || mtime != src.MtimeNS
	newStatus := status
	if changed {
		newStatus = "new"
	}
	_, err = s.db.ExecContext(ctx, `
		UPDATE subtitle_sources SET
			kind = ?, stream_index = ?, path = ?, format = ?, language = ?, title = ?,
			is_default = ?, is_forced = ?, is_commentary = ?, is_sdh = ?, candidate = ?,
			status = ?, size = ?, mtime_ns = ?,
			error = CASE WHEN ? THEN '' ELSE error END
		WHERE id = ?`,
		src.Kind, src.StreamIndex, src.Path, src.Format, src.Language, src.Title,
		boolInt(src.IsDefault), boolInt(src.IsForced), boolInt(src.IsCommentary), boolInt(src.IsSDH), boolInt(src.Candidate),
		newStatus, src.Size, src.MtimeNS, changed, id)
	if err != nil {
		return 0, err
	}
	return id, nil
}

// ListSubtitleSources returns all subtitle sources for a file.
func (s *Store) ListSubtitleSources(ctx context.Context, fileID int64) ([]SubtitleSource, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, file_id, identity, kind, stream_index, path, format, language, title,
			is_default, is_forced, is_commentary, is_sdh, candidate, status, cue_count, error, size, mtime_ns, indexed_at
		FROM subtitle_sources WHERE file_id = ?
		ORDER BY CASE kind WHEN 'embedded' THEN 0 ELSE 1 END, stream_index, path, id`, fileID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []SubtitleSource
	for rows.Next() {
		src, err := scanSource(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *src)
	}
	return out, rows.Err()
}

// GetSubtitleSource loads one source.
func (s *Store) GetSubtitleSource(ctx context.Context, id int64) (*SubtitleSource, error) {
	row := s.db.QueryRowContext(ctx, `
		SELECT id, file_id, identity, kind, stream_index, path, format, language, title,
			is_default, is_forced, is_commentary, is_sdh, candidate, status, cue_count, error, size, mtime_ns, indexed_at
		FROM subtitle_sources WHERE id = ?`, id)
	src, err := scanSource(row)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return src, nil
}

func scanSource(row scanner) (*SubtitleSource, error) {
	var src SubtitleSource
	var streamIndex sql.NullInt64
	var def, forced, comm, sdh, cand int
	var indexedAt sql.NullInt64
	err := row.Scan(&src.ID, &src.FileID, &src.Identity, &src.Kind, &streamIndex, &src.Path, &src.Format, &src.Language, &src.Title,
		&def, &forced, &comm, &sdh, &cand, &src.Status, &src.CueCount, &src.Error, &src.Size, &src.MtimeNS, &indexedAt)
	if err != nil {
		return nil, err
	}
	if streamIndex.Valid {
		v := int(streamIndex.Int64)
		src.StreamIndex = &v
	}
	src.IsDefault, src.IsForced, src.IsCommentary, src.IsSDH, src.Candidate = def != 0, forced != 0, comm != 0, sdh != 0, cand != 0
	if indexedAt.Valid {
		t := TimeFromUnix(indexedAt.Int64)
		src.IndexedAt = &t
	}
	return &src, nil
}

// PruneSubtitleSources deletes sources whose identity is not in keep,
// including their passages and FTS rows.
func (s *Store) PruneSubtitleSources(ctx context.Context, fileID int64, keep []string) (int, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback()

	keepSet := make(map[string]bool, len(keep))
	for _, k := range keep {
		keepSet[k] = true
	}
	rows, err := tx.QueryContext(ctx, `SELECT id, identity FROM subtitle_sources WHERE file_id = ?`, fileID)
	if err != nil {
		return 0, err
	}
	var remove []int64
	for rows.Next() {
		var id int64
		var identity string
		if err := rows.Scan(&id, &identity); err != nil {
			rows.Close()
			return 0, err
		}
		if !keepSet[identity] {
			remove = append(remove, id)
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return 0, err
	}
	for _, id := range remove {
		if _, err := tx.ExecContext(ctx, `DELETE FROM passage_fts WHERE rowid IN (SELECT id FROM passages WHERE source_id = ?)`, id); err != nil {
			return 0, err
		}
		if _, err := tx.ExecContext(ctx, `DELETE FROM subtitle_sources WHERE id = ?`, id); err != nil {
			return 0, err
		}
	}
	if err := tx.Commit(); err != nil {
		return 0, err
	}
	return len(remove), nil
}

// SetSourceStatus records the outcome of indexing a source.
func (s *Store) SetSourceStatus(ctx context.Context, sourceID int64, status, errMsg string, cueCount int) error {
	if status == "indexed" {
		_, err := s.db.ExecContext(ctx, `
			UPDATE subtitle_sources SET status = ?, error = ?, cue_count = ?, indexed_at = unixepoch()
			WHERE id = ?`, status, errMsg, cueCount, sourceID)
		return err
	}
	_, err := s.db.ExecContext(ctx, `
		UPDATE subtitle_sources SET status = ?, error = ?, cue_count = ?, indexed_at = NULL
		WHERE id = ?`, status, errMsg, cueCount, sourceID)
	return err
}

// SetSelection writes the selected subtitle source for a file.
func (s *Store) SetSelection(ctx context.Context, fileID int64, sourceID *int64, mode, reason string) error {
	_, err := s.db.ExecContext(ctx, `
		INSERT INTO subtitle_selection (file_id, source_id, mode, reason, updated_at)
		VALUES (?, ?, ?, ?, unixepoch())
		ON CONFLICT(file_id) DO UPDATE SET
			source_id = excluded.source_id, mode = excluded.mode, reason = excluded.reason, updated_at = unixepoch()`,
		fileID, sourceID, mode, reason)
	return err
}

// GetSelection returns the selection for a file; a zero Selection with nil
// SourceID means none.
func (s *Store) GetSelection(ctx context.Context, fileID int64) (Selection, error) {
	var sel Selection
	var src sql.NullInt64
	err := s.db.QueryRowContext(ctx, `SELECT file_id, source_id, mode, reason FROM subtitle_selection WHERE file_id = ?`, fileID).
		Scan(&sel.FileID, &src, &sel.Mode, &sel.Reason)
	if errors.Is(err, sql.ErrNoRows) {
		return Selection{FileID: fileID}, nil
	}
	if err != nil {
		return sel, err
	}
	if src.Valid {
		v := src.Int64
		sel.SourceID = &v
	}
	return sel, nil
}

// ReplaceSourceIndex atomically replaces all cues and passages (and their FTS
// rows) for a source. Searches never observe a partially replaced track.
func (s *Store) ReplaceSourceIndex(ctx context.Context, sourceID int64, cues []Cue, passages []Passage) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	if _, err := tx.ExecContext(ctx, `DELETE FROM passage_fts WHERE rowid IN (SELECT id FROM passages WHERE source_id = ?)`, sourceID); err != nil {
		return fmt.Errorf("clear passages fts: %w", err)
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM passages WHERE source_id = ?`, sourceID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM cues WHERE source_id = ?`, sourceID); err != nil {
		return err
	}

	cueStmt, err := tx.PrepareContext(ctx, `INSERT INTO cues (source_id, ord, start_ms, end_ms, text, norm) VALUES (?, ?, ?, ?, ?, ?)`)
	if err != nil {
		return err
	}
	defer cueStmt.Close()
	for _, c := range cues {
		if _, err := cueStmt.ExecContext(ctx, sourceID, c.Ord, c.StartMS, c.EndMS, c.Text, c.Norm); err != nil {
			return fmt.Errorf("insert cue %d: %w", c.Ord, err)
		}
	}

	passStmt, err := tx.PrepareContext(ctx, `INSERT INTO passages (source_id, cue_start, cue_end, start_ms, end_ms, norm, window) VALUES (?, ?, ?, ?, ?, ?, ?)`)
	if err != nil {
		return err
	}
	defer passStmt.Close()
	ftsStmt, err := tx.PrepareContext(ctx, `INSERT INTO passage_fts (rowid, norm) VALUES (?, ?)`)
	if err != nil {
		return err
	}
	defer ftsStmt.Close()
	for _, p := range passages {
		r, err := passStmt.ExecContext(ctx, sourceID, p.CueStart, p.CueEnd, p.StartMS, p.EndMS, p.Norm, p.Window)
		if err != nil {
			return fmt.Errorf("insert passage: %w", err)
		}
		id, err := r.LastInsertId()
		if err != nil {
			return err
		}
		if _, err := ftsStmt.ExecContext(ctx, id, p.Norm); err != nil {
			return fmt.Errorf("index passage: %w", err)
		}
	}

	if _, err := tx.ExecContext(ctx, `
		UPDATE subtitle_sources SET status = 'indexed', error = '', cue_count = ?, indexed_at = unixepoch()
		WHERE id = ?`, len(cues), sourceID); err != nil {
		return err
	}
	return tx.Commit()
}

// CuesInRange returns cues with ord in [start, end] inclusive.
func (s *Store) CuesInRange(ctx context.Context, sourceID int64, start, end int) ([]Cue, error) {
	if end < start {
		return nil, nil
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT ord, start_ms, end_ms, text, norm FROM cues
		WHERE source_id = ? AND ord BETWEEN ? AND ? ORDER BY ord`, sourceID, start, end)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Cue
	for rows.Next() {
		var c Cue
		if err := rows.Scan(&c.Ord, &c.StartMS, &c.EndMS, &c.Text, &c.Norm); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// CuesAroundTime returns up to before cues starting at or before ms and up to
// after cues starting after ms, ordered by ord.
func (s *Store) CuesAroundTime(ctx context.Context, sourceID int64, ms int64, before, after int) ([]Cue, error) {
	if before < 0 {
		before = 0
	}
	if after < 0 {
		after = 0
	}
	pre, err := s.queryCues(ctx, `
		SELECT ord, start_ms, end_ms, text, norm FROM cues
		WHERE source_id = ? AND start_ms <= ? ORDER BY start_ms DESC, ord DESC LIMIT ?`,
		sourceID, ms, before)
	if err != nil {
		return nil, err
	}
	post, err := s.queryCues(ctx, `
		SELECT ord, start_ms, end_ms, text, norm FROM cues
		WHERE source_id = ? AND start_ms > ? ORDER BY start_ms ASC, ord ASC LIMIT ?`,
		sourceID, ms, after)
	if err != nil {
		return nil, err
	}
	out := make([]Cue, 0, len(pre)+len(post))
	for i := len(pre) - 1; i >= 0; i-- {
		out = append(out, pre[i])
	}
	out = append(out, post...)
	return out, nil
}

func (s *Store) queryCues(ctx context.Context, query string, args ...any) ([]Cue, error) {
	rows, err := s.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Cue
	for rows.Next() {
		var c Cue
		if err := rows.Scan(&c.Ord, &c.StartMS, &c.EndMS, &c.Text, &c.Norm); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}

// CueCountForSource returns the stored cue count.
func (s *Store) CueCountForSource(ctx context.Context, sourceID int64) (int, error) {
	var n int
	err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM cues WHERE source_id = ?`, sourceID).Scan(&n)
	return n, err
}

// SearchCandidateLimit is a hard cap on candidate passages returned.
type CandidateQuery struct {
	FTSQuery string
	Limit    int
}

// SearchCandidates returns FTS-ranked passages for a MATCH query, restricted
// to the selected subtitle source per file before the candidate limit is
// applied. The FTS query string is built by the search package from user
// input. Applying the selection join before LIMIT keeps an unselected track
// from crowding out a selected match at the cap.
func (s *Store) SearchCandidates(ctx context.Context, ftsQuery string, limit int) ([]SearchCandidate, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT p.id, p.source_id, p.cue_start, p.cue_end, p.start_ms, p.end_ms, p.norm, p.window, passage_fts.rank, ss.file_id
		FROM passage_fts
		JOIN passages p ON p.id = passage_fts.rowid
		JOIN subtitle_sources ss ON ss.id = p.source_id
		JOIN subtitle_selection sel ON sel.file_id = ss.file_id AND sel.source_id = ss.id
		WHERE passage_fts MATCH ?
		ORDER BY passage_fts.rank
		LIMIT ?`, ftsQuery, limit)
	if err != nil {
		return nil, fmt.Errorf("search candidates: %w", err)
	}
	defer rows.Close()
	var out []SearchCandidate
	for rows.Next() {
		var c SearchCandidate
		if err := rows.Scan(&c.Passage.ID, &c.SourceID, &c.Passage.CueStart, &c.Passage.CueEnd,
			&c.Passage.StartMS, &c.Passage.EndMS, &c.Passage.Norm, &c.Passage.Window, &c.Score, &c.FileID); err != nil {
			return nil, err
		}
		c.Passage.SourceID = c.SourceID
		out = append(out, c)
	}
	return out, rows.Err()
}

// SidecarFingerprint describes a stored sidecar source for change detection.
type SidecarFingerprint struct {
	SourceID int64
	FileID   int64
	Path     string
	Size     int64
	MtimeNS  int64
}

// SidecarFingerprints returns stored sidecar sources for files under a root.
func (s *Store) SidecarFingerprints(ctx context.Context, root string) ([]SidecarFingerprint, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT ss.id, ss.file_id, ss.path, ss.size, ss.mtime_ns
		FROM subtitle_sources ss
		JOIN media_files mf ON mf.id = ss.file_id
		WHERE mf.root = ? AND ss.kind = 'sidecar'`, root)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []SidecarFingerprint
	for rows.Next() {
		var f SidecarFingerprint
		if err := rows.Scan(&f.SourceID, &f.FileID, &f.Path, &f.Size, &f.MtimeNS); err != nil {
			return nil, err
		}
		out = append(out, f)
	}
	return out, rows.Err()
}

// SourcesForFiles returns the source rows for the given file IDs.
func (s *Store) SourcesForFiles(ctx context.Context, fileIDs []int64) (map[int64][]SubtitleSource, error) {
	out := map[int64][]SubtitleSource{}
	if len(fileIDs) == 0 {
		return out, nil
	}
	placeholders := make([]string, len(fileIDs))
	args := make([]any, len(fileIDs))
	for i, id := range fileIDs {
		placeholders[i] = "?"
		args[i] = id
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, file_id, identity, kind, stream_index, path, format, language, title,
			is_default, is_forced, is_commentary, is_sdh, candidate, status, cue_count, error, size, mtime_ns, indexed_at
		FROM subtitle_sources WHERE file_id IN (`+strings.Join(placeholders, ",")+`)
		ORDER BY file_id, id`, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		src, err := scanSource(rows)
		if err != nil {
			return nil, err
		}
		out[src.FileID] = append(out[src.FileID], *src)
	}
	return out, rows.Err()
}
