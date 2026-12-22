package store

import (
	"context"
	"database/sql"
	"errors"
)

// StartScan inserts a running scan record.
func (s *Store) StartScan(ctx context.Context, trigger, roots string) (int64, error) {
	r, err := s.db.ExecContext(ctx, `INSERT INTO scans (trigger, state, roots) VALUES (?, 'running', ?)`, trigger, roots)
	if err != nil {
		return 0, err
	}
	return r.LastInsertId()
}

// ScanStats accumulates scan outcomes.
type ScanStats struct {
	FilesSeen    int
	FilesAdded   int
	FilesChanged int
	FilesMissing int
	SidecarsSeen int
	Enqueued     int
	Errors       string
}

// FinishScan completes a scan record.
func (s *Store) FinishScan(ctx context.Context, id int64, state string, st ScanStats) error {
	_, err := s.db.ExecContext(ctx, `
		UPDATE scans SET state = ?, finished_at = unixepoch(),
			files_seen = ?, files_added = ?, files_changed = ?, files_missing = ?, sidecars_seen = ?, enqueued = ?, errors = ?
		WHERE id = ?`,
		state, st.FilesSeen, st.FilesAdded, st.FilesChanged, st.FilesMissing, st.SidecarsSeen, st.Enqueued, st.Errors, id)
	return err
}

// LastScan returns the most recent scan, if any.
func (s *Store) LastScan(ctx context.Context) (*Scan, error) {
	row := s.db.QueryRowContext(ctx, `
		SELECT id, trigger, state, roots, started_at, finished_at, files_seen, files_added, files_changed,
			files_missing, sidecars_seen, enqueued, errors
		FROM scans ORDER BY id DESC LIMIT 1`)
	sc, err := scanScan(row)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return sc, err
}

// ListScans returns the most recent scans.
func (s *Store) ListScans(ctx context.Context, limit int) ([]Scan, error) {
	if limit <= 0 {
		limit = 20
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, trigger, state, roots, started_at, finished_at, files_seen, files_added, files_changed,
			files_missing, sidecars_seen, enqueued, errors
		FROM scans ORDER BY id DESC LIMIT ?`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Scan
	for rows.Next() {
		sc, err := scanScan(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *sc)
	}
	return out, rows.Err()
}

// FinishInterruptedScans closes scans left running by a crash.
func (s *Store) FinishInterruptedScans(ctx context.Context) error {
	_, err := s.db.ExecContext(ctx, `
		UPDATE scans SET state = 'failed', finished_at = unixepoch(),
			errors = CASE WHEN errors = '' THEN 'interrupted by restart' ELSE errors END
		WHERE state = 'running'`)
	return err
}

func scanScan(row scanner) (*Scan, error) {
	var sc Scan
	var finishedAt sql.NullInt64
	var startedAt int64
	err := row.Scan(&sc.ID, &sc.Trigger, &sc.State, &sc.Roots, &startedAt, &finishedAt,
		&sc.FilesSeen, &sc.FilesAdded, &sc.FilesChanged, &sc.FilesMissing, &sc.SidecarsSeen, &sc.Enqueued, &sc.Errors)
	if err != nil {
		return nil, err
	}
	sc.StartedAt = TimeFromUnix(startedAt)
	if finishedAt.Valid {
		t := TimeFromUnix(finishedAt.Int64)
		sc.FinishedAt = &t
	}
	return &sc, nil
}

// ArtifactKey identifies a playback artifact.
type ArtifactKey struct {
	FileID     int64
	Profile    string
	AudioIndex int
}

// UpsertArtifact creates or updates the artifact row for a key. inputSize and
// inputMtimeNS record the media fingerprint the artifact will be built from.
func (s *Store) UpsertArtifact(ctx context.Context, key ArtifactKey, path string, inputSize, inputMtimeNS int64) (int64, error) {
	var id int64
	err := s.db.QueryRowContext(ctx,
		`SELECT id FROM playback_artifacts WHERE file_id = ? AND profile = ? AND audio_index = ?`,
		key.FileID, key.Profile, key.AudioIndex).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		r, err := s.db.ExecContext(ctx, `
			INSERT INTO playback_artifacts (file_id, profile, audio_index, path, state, input_size, input_mtime_ns)
			VALUES (?, ?, ?, ?, 'pending', ?, ?)`, key.FileID, key.Profile, key.AudioIndex, path, inputSize, inputMtimeNS)
		if err != nil {
			return 0, err
		}
		return r.LastInsertId()
	}
	if err != nil {
		return 0, err
	}
	_, err = s.db.ExecContext(ctx, `
		UPDATE playback_artifacts SET path = ?, input_size = ?, input_mtime_ns = ?, last_access_at = unixepoch() WHERE id = ?`,
		path, inputSize, inputMtimeNS, id)
	return id, err
}

// SetArtifactState updates preparation state.
func (s *Store) SetArtifactState(ctx context.Context, id int64, state, errMsg string, progress float64, bytes int64) error {
	_, err := s.db.ExecContext(ctx, `
		UPDATE playback_artifacts SET state = ?, error = ?, progress = ?, bytes = ?, last_access_at = unixepoch()
		WHERE id = ?`, state, errMsg, progress, bytes, id)
	return err
}

// PublishArtifact marks a running preparation ready only if the row still
// describes the exact preparation that produced the output AND that input
// generation is still the file's current media fingerprint. The SQLite
// statement re-reads media_files inside the same update, so a scan that
// replaced the media while ffmpeg was running atomically invalidates the
// publication even when the row itself was preserved (a running row is never
// deleted behind its worker). It returns false when the row was removed,
// replaced by a different generation (changed media or output
// configuration), or the media it was built from is no longer current, so the
// caller can discard the output instead of reporting success against an
// obsolete generation.
func (s *Store) PublishArtifact(ctx context.Context, id, fileID int64, path string, inputSize, inputMtimeNS, bytes int64) (bool, error) {
	r, err := s.db.ExecContext(ctx, `
		UPDATE playback_artifacts SET state = 'ready', error = '', progress = 1, bytes = ?, last_access_at = unixepoch()
		WHERE id = ? AND file_id = ? AND state = 'running' AND path = ? AND input_size = ? AND input_mtime_ns = ?
		AND EXISTS (
			SELECT 1 FROM media_files f
			WHERE f.id = playback_artifacts.file_id AND f.size = ? AND f.mtime_ns = ?)`,
		bytes, id, fileID, path, inputSize, inputMtimeNS, inputSize, inputMtimeNS)
	if err != nil {
		return false, err
	}
	n, _ := r.RowsAffected()
	return n > 0, nil
}

// TouchArtifact updates last_access_at for LRU accounting.
func (s *Store) TouchArtifact(ctx context.Context, id int64) error {
	_, err := s.db.ExecContext(ctx, `UPDATE playback_artifacts SET last_access_at = unixepoch() WHERE id = ?`, id)
	return err
}

// GetArtifact loads an artifact by key.
func (s *Store) GetArtifact(ctx context.Context, key ArtifactKey) (*PlaybackArtifact, error) {
	row := s.db.QueryRowContext(ctx, `
		SELECT id, file_id, profile, audio_index, source_id, path, state, error, bytes, progress, created_at, last_access_at, input_size, input_mtime_ns
		FROM playback_artifacts WHERE file_id = ? AND profile = ? AND audio_index = ?`,
		key.FileID, key.Profile, key.AudioIndex)
	a, err := scanArtifact(row)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return a, err
}

// GetArtifactByID loads an artifact by ID.
func (s *Store) GetArtifactByID(ctx context.Context, id int64) (*PlaybackArtifact, error) {
	row := s.db.QueryRowContext(ctx, `
		SELECT id, file_id, profile, audio_index, source_id, path, state, error, bytes, progress, created_at, last_access_at, input_size, input_mtime_ns
		FROM playback_artifacts WHERE id = ?`, id)
	a, err := scanArtifact(row)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return a, err
}

// ListArtifactsByFile returns artifacts for a file/profile.
func (s *Store) ListArtifactsByFile(ctx context.Context, fileID int64) ([]PlaybackArtifact, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, file_id, profile, audio_index, source_id, path, state, error, bytes, progress, created_at, last_access_at, input_size, input_mtime_ns
		FROM playback_artifacts WHERE file_id = ? ORDER BY profile, audio_index`, fileID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []PlaybackArtifact
	for rows.Next() {
		a, err := scanArtifact(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *a)
	}
	return out, rows.Err()
}

// ListArtifactsByState returns artifacts in a state, oldest first.
func (s *Store) ListArtifactsByState(ctx context.Context, state string, limit int) ([]PlaybackArtifact, error) {
	if limit <= 0 {
		limit = 100
	}
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, file_id, profile, audio_index, source_id, path, state, error, bytes, progress, created_at, last_access_at, input_size, input_mtime_ns
		FROM playback_artifacts WHERE state = ? ORDER BY id LIMIT ?`, state, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []PlaybackArtifact
	for rows.Next() {
		a, err := scanArtifact(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *a)
	}
	return out, rows.Err()
}

// LRUArtifacts returns ready artifacts least recently accessed first.
func (s *Store) LRUArtifacts(ctx context.Context) ([]PlaybackArtifact, error) {
	rows, err := s.db.QueryContext(ctx, `
		SELECT id, file_id, profile, audio_index, source_id, path, state, error, bytes, progress, created_at, last_access_at, input_size, input_mtime_ns
		FROM playback_artifacts WHERE state = 'ready' ORDER BY last_access_at ASC, id ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []PlaybackArtifact
	for rows.Next() {
		a, err := scanArtifact(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *a)
	}
	return out, rows.Err()
}

// DeleteArtifact removes an artifact row.
func (s *Store) DeleteArtifact(ctx context.Context, id int64) error {
	_, err := s.db.ExecContext(ctx, `DELETE FROM playback_artifacts WHERE id = ?`, id)
	return err
}

// DeleteArtifactsForFile removes artifact rows for a file (e.g. file changed).
// A row owned by a preparation that is still running is preserved: deleting it
// behind the worker would let the worker publish into a vanished row and leave
// an untracked output. The worker's own publication guard discards its output
// when its row is genuinely gone; restart cleanup handles abandoned running
// rows.
func (s *Store) DeleteArtifactsForFile(ctx context.Context, fileID int64) ([]string, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT path FROM playback_artifacts WHERE file_id = ? AND state != 'running'`, fileID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var paths []string
	for rows.Next() {
		var p string
		if err := rows.Scan(&p); err != nil {
			return nil, err
		}
		paths = append(paths, p)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if _, err := s.db.ExecContext(ctx, `DELETE FROM playback_artifacts WHERE file_id = ? AND state != 'running'`, fileID); err != nil {
		return nil, err
	}
	return paths, nil
}

func scanArtifact(row scanner) (*PlaybackArtifact, error) {
	var a PlaybackArtifact
	var createdAt, lastAccessAt int64
	err := row.Scan(&a.ID, &a.FileID, &a.Profile, &a.AudioIndex, &a.SourceID, &a.Path, &a.State, &a.Error,
		&a.Bytes, &a.Progress, &createdAt, &lastAccessAt, &a.InputSize, &a.InputMtimeNS)
	if err != nil {
		return nil, err
	}
	a.CreatedAt = TimeFromUnix(createdAt)
	a.LastAccessAt = TimeFromUnix(lastAccessAt)
	return &a, nil
}

// ResetBusyArtifacts marks running artifacts as failed after a restart.
func (s *Store) ResetBusyArtifacts(ctx context.Context) (int64, error) {
	r, err := s.db.ExecContext(ctx, `
		UPDATE playback_artifacts SET state = 'failed', error = 'interrupted by restart'
		WHERE state = 'running'`)
	if err != nil {
		return 0, err
	}
	n, _ := r.RowsAffected()
	return n, nil
}
