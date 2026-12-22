// Package store owns the SQLite catalog: media files, streams, subtitle
// sources, cues, search passages, jobs, scans, and playback artifacts. Go is
// the sole writer; the schema is migrated forward with PRAGMA user_version.
package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"os"
	"path/filepath"

	_ "modernc.org/sqlite"
)

// ErrNotFound is returned when a requested row does not exist.
var ErrNotFound = errors.New("not found")

// Store wraps the SQLite database.
type Store struct {
	db   *sql.DB
	path string
}

// Open opens (creating if needed) the database at path and runs migrations.
func Open(path string) (*Store, error) {
	if dir := filepath.Dir(path); dir != "" && dir != "." {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			return nil, fmt.Errorf("create database directory: %w", err)
		}
	}
	dsn := "file:" + path + "?_pragma=busy_timeout(5000)&_pragma=journal_mode(WAL)&_pragma=foreign_keys(1)&_pragma=synchronous(NORMAL)"
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}
	// WAL allows concurrent readers; a small pool lets searches proceed
	// while an ingest transaction commits.
	db.SetMaxOpenConns(4)
	db.SetMaxIdleConns(4)
	if err := db.Ping(); err != nil {
		db.Close()
		return nil, fmt.Errorf("ping sqlite: %w", err)
	}
	s := &Store{db: db, path: path}
	if err := s.migrate(context.Background()); err != nil {
		db.Close()
		return nil, err
	}
	return s, nil
}

// Close closes the database.
func (s *Store) Close() error { return s.db.Close() }

// DB exposes the underlying handle for tests and advanced queries.
func (s *Store) DB() *sql.DB { return s.db }

var migrations = [][]string{
	// Migration 1: initial catalog.
	{
		`CREATE TABLE media_files (
			id INTEGER PRIMARY KEY,
			root TEXT NOT NULL,
			kind TEXT NOT NULL,
			rel_path TEXT NOT NULL,
			path TEXT NOT NULL UNIQUE,
			size INTEGER NOT NULL,
			mtime_ns INTEGER NOT NULL,
			duration_ms INTEGER NOT NULL DEFAULT 0,
			container TEXT NOT NULL DEFAULT '',
			title TEXT NOT NULL DEFAULT '',
			year INTEGER NOT NULL DEFAULT 0,
			show_title TEXT NOT NULL DEFAULT '',
			season INTEGER NOT NULL DEFAULT 0,
			episode INTEGER NOT NULL DEFAULT 0,
			episode_end INTEGER NOT NULL DEFAULT 0,
			episode_title TEXT NOT NULL DEFAULT '',
			availability TEXT NOT NULL DEFAULT 'present',
			probe_state TEXT NOT NULL DEFAULT 'pending',
			probe_error TEXT NOT NULL DEFAULT '',
			last_seen_scan_id INTEGER NOT NULL DEFAULT 0,
			created_at INTEGER NOT NULL DEFAULT (unixepoch()),
			updated_at INTEGER NOT NULL DEFAULT (unixepoch())
		)`,
		`CREATE INDEX media_files_root_rel ON media_files(root, rel_path)`,
		`CREATE INDEX media_files_show ON media_files(show_title, season, episode)`,

		`CREATE TABLE streams (
			id INTEGER PRIMARY KEY,
			file_id INTEGER NOT NULL REFERENCES media_files(id) ON DELETE CASCADE,
			stream_index INTEGER NOT NULL,
			codec_type TEXT NOT NULL,
			codec_name TEXT NOT NULL DEFAULT '',
			language TEXT NOT NULL DEFAULT '',
			title TEXT NOT NULL DEFAULT '',
			is_default INTEGER NOT NULL DEFAULT 0,
			is_forced INTEGER NOT NULL DEFAULT 0,
			is_commentary INTEGER NOT NULL DEFAULT 0,
			channels INTEGER NOT NULL DEFAULT 0,
			width INTEGER NOT NULL DEFAULT 0,
			height INTEGER NOT NULL DEFAULT 0,
			UNIQUE(file_id, stream_index)
		)`,

		`CREATE TABLE subtitle_sources (
			id INTEGER PRIMARY KEY,
			file_id INTEGER NOT NULL REFERENCES media_files(id) ON DELETE CASCADE,
			identity TEXT NOT NULL,
			kind TEXT NOT NULL,
			stream_index INTEGER,
			path TEXT NOT NULL DEFAULT '',
			format TEXT NOT NULL DEFAULT '',
			language TEXT NOT NULL DEFAULT '',
			title TEXT NOT NULL DEFAULT '',
			is_default INTEGER NOT NULL DEFAULT 0,
			is_forced INTEGER NOT NULL DEFAULT 0,
			is_commentary INTEGER NOT NULL DEFAULT 0,
			is_sdh INTEGER NOT NULL DEFAULT 0,
			candidate INTEGER NOT NULL DEFAULT 0,
			status TEXT NOT NULL DEFAULT 'new',
			cue_count INTEGER NOT NULL DEFAULT 0,
			error TEXT NOT NULL DEFAULT '',
			size INTEGER NOT NULL DEFAULT 0,
			mtime_ns INTEGER NOT NULL DEFAULT 0,
			indexed_at INTEGER,
			UNIQUE(file_id, identity)
		)`,
		`CREATE INDEX subtitle_sources_file ON subtitle_sources(file_id)`,

		`CREATE TABLE subtitle_selection (
			file_id INTEGER PRIMARY KEY REFERENCES media_files(id) ON DELETE CASCADE,
			source_id INTEGER REFERENCES subtitle_sources(id) ON DELETE SET NULL,
			mode TEXT NOT NULL DEFAULT 'auto',
			reason TEXT NOT NULL DEFAULT '',
			updated_at INTEGER NOT NULL DEFAULT (unixepoch())
		)`,

		`CREATE TABLE cues (
			id INTEGER PRIMARY KEY,
			source_id INTEGER NOT NULL REFERENCES subtitle_sources(id) ON DELETE CASCADE,
			ord INTEGER NOT NULL,
			start_ms INTEGER NOT NULL,
			end_ms INTEGER NOT NULL,
			text TEXT NOT NULL,
			norm TEXT NOT NULL,
			UNIQUE(source_id, ord)
		)`,
		`CREATE INDEX cues_source ON cues(source_id, ord)`,

		`CREATE TABLE passages (
			id INTEGER PRIMARY KEY,
			source_id INTEGER NOT NULL REFERENCES subtitle_sources(id) ON DELETE CASCADE,
			cue_start INTEGER NOT NULL,
			cue_end INTEGER NOT NULL,
			start_ms INTEGER NOT NULL,
			end_ms INTEGER NOT NULL,
			norm TEXT NOT NULL,
			window TEXT NOT NULL
		)`,
		`CREATE INDEX passages_source ON passages(source_id)`,

		`CREATE VIRTUAL TABLE passage_fts USING fts5(norm, tokenize='unicode61 remove_diacritics 2')`,

		`CREATE TABLE jobs (
			id INTEGER PRIMARY KEY,
			kind TEXT NOT NULL,
			key TEXT NOT NULL,
			file_id INTEGER REFERENCES media_files(id) ON DELETE CASCADE,
			state TEXT NOT NULL DEFAULT 'pending',
			priority INTEGER NOT NULL DEFAULT 0,
			attempts INTEGER NOT NULL DEFAULT 0,
			input_hash TEXT NOT NULL DEFAULT '',
			error TEXT NOT NULL DEFAULT '',
			progress REAL NOT NULL DEFAULT 0,
			detail TEXT NOT NULL DEFAULT '',
			not_before INTEGER NOT NULL DEFAULT 0,
			created_at INTEGER NOT NULL DEFAULT (unixepoch()),
			updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
			started_at INTEGER,
			finished_at INTEGER,
			UNIQUE(kind, key)
		)`,
		`CREATE INDEX jobs_state ON jobs(state, priority DESC, id)`,

		`CREATE TABLE scans (
			id INTEGER PRIMARY KEY,
			trigger TEXT NOT NULL DEFAULT 'manual',
			state TEXT NOT NULL DEFAULT 'running',
			roots TEXT NOT NULL DEFAULT '',
			started_at INTEGER NOT NULL DEFAULT (unixepoch()),
			finished_at INTEGER,
			files_seen INTEGER NOT NULL DEFAULT 0,
			files_added INTEGER NOT NULL DEFAULT 0,
			files_changed INTEGER NOT NULL DEFAULT 0,
			files_missing INTEGER NOT NULL DEFAULT 0,
			sidecars_seen INTEGER NOT NULL DEFAULT 0,
			enqueued INTEGER NOT NULL DEFAULT 0,
			errors TEXT NOT NULL DEFAULT ''
		)`,

		`CREATE TABLE playback_artifacts (
			id INTEGER PRIMARY KEY,
			file_id INTEGER NOT NULL REFERENCES media_files(id) ON DELETE CASCADE,
			profile TEXT NOT NULL,
			audio_index INTEGER NOT NULL DEFAULT -1,
			source_id INTEGER NOT NULL DEFAULT 0,
			path TEXT NOT NULL,
			state TEXT NOT NULL DEFAULT 'pending',
			error TEXT NOT NULL DEFAULT '',
			bytes INTEGER NOT NULL DEFAULT 0,
			progress REAL NOT NULL DEFAULT 0,
			created_at INTEGER NOT NULL DEFAULT (unixepoch()),
			last_access_at INTEGER NOT NULL DEFAULT (unixepoch()),
			UNIQUE(file_id, profile, audio_index)
		)`,
	},
	// Migration 2: durable processing identity. index_version/index_size/
	// index_mtime_ns record the media fingerprint and processing policy that
	// produced the current source index; a mismatch means the catalog must be
	// reprocessed even when probe state already says "ok". jobs.force carries
	// an explicit manual reprocess request into the job handler.
	{
		`ALTER TABLE media_files ADD COLUMN index_version TEXT NOT NULL DEFAULT ''`,
		`ALTER TABLE media_files ADD COLUMN index_size INTEGER NOT NULL DEFAULT -1`,
		`ALTER TABLE media_files ADD COLUMN index_mtime_ns INTEGER NOT NULL DEFAULT -1`,
		`ALTER TABLE playback_artifacts ADD COLUMN input_size INTEGER NOT NULL DEFAULT -1`,
		`ALTER TABLE playback_artifacts ADD COLUMN input_mtime_ns INTEGER NOT NULL DEFAULT -1`,
		`ALTER TABLE jobs ADD COLUMN force INTEGER NOT NULL DEFAULT 0`,
	},
}

func (s *Store) migrate(ctx context.Context) error {
	var version int
	if err := s.db.QueryRowContext(ctx, `PRAGMA user_version`).Scan(&version); err != nil {
		return fmt.Errorf("read schema version: %w", err)
	}
	for i := version; i < len(migrations); i++ {
		tx, err := s.db.BeginTx(ctx, nil)
		if err != nil {
			return err
		}
		for _, stmt := range migrations[i] {
			if _, err := tx.ExecContext(ctx, stmt); err != nil {
				tx.Rollback()
				return fmt.Errorf("migration %d: %w", i+1, err)
			}
		}
		if _, err := tx.ExecContext(ctx, fmt.Sprintf(`PRAGMA user_version = %d`, i+1)); err != nil {
			tx.Rollback()
			return fmt.Errorf("migration %d: set version: %w", i+1, err)
		}
		if err := tx.Commit(); err != nil {
			return fmt.Errorf("migration %d: commit: %w", i+1, err)
		}
	}
	return nil
}

// Path returns the database file path.
func (s *Store) Path() string { return s.path }
