package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
)

// EnqueueJob creates or resets a persistent job keyed by (kind, key).
//
//   - A job already pending or running for the same inputHash is left alone
//     unless the new request escalates it to forced, in which case only the
//     force flag is upgraded.
//   - A completed job for the same inputHash is left alone unless force is set.
//   - A changed inputHash resets any finished job back to pending.
//   - force resets done/failed/cancelled jobs to pending even with a matching
//     inputHash (used by manual "rescan"/"reprocess" actions).
//   - A forced request is never downgraded by a later non-forced enqueue: the
//     force intent is preserved across merges so a normal scan cannot erase a
//     pending manual reprocess.
func (s *Store) EnqueueJob(ctx context.Context, kind, key string, fileID *int64, inputHash, detail string, priority int, force bool) (int64, bool, error) {
	var id int64
	var state, existingHash string
	var existingForce int
	err := s.db.QueryRowContext(ctx, `SELECT id, state, input_hash, force FROM jobs WHERE kind = ? AND key = ?`, kind, key).
		Scan(&id, &state, &existingHash, &existingForce)
	if errors.Is(err, sql.ErrNoRows) {
		r, err := s.db.ExecContext(ctx, `
			INSERT INTO jobs (kind, key, file_id, state, priority, input_hash, detail, force, not_before)
			VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, 0)`, kind, key, fileID, priority, inputHash, detail, boolInt(force))
		if err != nil {
			return 0, false, fmt.Errorf("enqueue job: %w", err)
		}
		newID, err := r.LastInsertId()
		return newID, err == nil, err
	}
	if err != nil {
		return 0, false, err
	}

	sameInput := inputHash != "" && inputHash == existingHash
	active := state == "pending" || state == "running"
	keepForce := existingForce != 0
	if state == "running" {
		// Never reset a job that a worker currently owns; a second run
		// would duplicate work and race on the same rows. A manual force
		// request that arrives while the job runs is not worth interrupting
		// it for; the next scan change re-enqueues.
		return id, false, nil
	}
	if active && sameInput {
		if force && !keepForce {
			// Upgrade an already-queued normal job to forced rather than
			// losing the manual request because the input hash matches.
			if _, err := s.db.ExecContext(ctx, `
				UPDATE jobs SET force = 1, priority = MAX(priority, ?),
					detail = CASE WHEN ? != '' THEN ? ELSE detail END, updated_at = unixepoch()
				WHERE id = ?`, priority, detail, detail, id); err != nil {
				return 0, false, fmt.Errorf("escalate job force: %w", err)
			}
			return id, true, nil
		}
		return id, false, nil
	}
	if state == "done" && sameInput && !force && !keepForce {
		return id, false, nil
	}
	if !force && sameInput && !keepForce {
		// failed/cancelled with the same input and no outstanding force:
		// wait for an explicit retry.
		return id, false, nil
	}
	_, err = s.db.ExecContext(ctx, `
		UPDATE jobs SET state = 'pending', attempts = 0, error = '', progress = 0, detail = ?,
			input_hash = ?, priority = ?, force = ?, not_before = 0, finished_at = NULL, updated_at = unixepoch()
		WHERE id = ?`, detail, inputHash, priority, boolInt(force || keepForce), id)
	if err != nil {
		return 0, false, fmt.Errorf("reset job: %w", err)
	}
	return id, true, nil
}

// JobByKey loads the job for a (kind, key) pair, or ErrNotFound.
func (s *Store) JobByKey(ctx context.Context, kind, key string) (*Job, error) {
	row := s.db.QueryRowContext(ctx, jobSelect+` WHERE kind = ? AND key = ?`, kind, key)
	j, err := scanJob(row)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return j, err
}

// RequeueJob returns a running job to the queue without consuming the attempt
// (used on graceful shutdown).
func (s *Store) RequeueJob(ctx context.Context, id int64) error {
	_, err := s.db.ExecContext(ctx, `
		UPDATE jobs SET state = 'pending', attempts = MAX(attempts - 1, 0), started_at = NULL, updated_at = unixepoch()
		WHERE id = ? AND state = 'running'`, id)
	return err
}

// ClaimJob atomically claims the oldest runnable pending job of the given
// kinds. Returns nil when none are ready.
func (s *Store) ClaimJob(ctx context.Context, kinds []string) (*Job, error) {
	if len(kinds) == 0 {
		return nil, nil
	}
	args := make([]any, 0, len(kinds))
	ph := make([]string, len(kinds))
	for i, k := range kinds {
		ph[i] = "?"
		args = append(args, k)
	}
	row := s.db.QueryRowContext(ctx, `
		UPDATE jobs SET state = 'running', attempts = attempts + 1,
			started_at = unixepoch(), updated_at = unixepoch()
		WHERE id = (
			SELECT id FROM jobs
			WHERE state = 'pending' AND kind IN (`+strings.Join(ph, ",")+`) AND not_before <= unixepoch()
			ORDER BY priority DESC, id
			LIMIT 1
		)
		RETURNING id, kind, key, file_id, state, priority, attempts, input_hash, error, progress, detail, force,
			created_at, updated_at, started_at, finished_at`, args...)
	j, err := scanJob(row)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return j, nil
}

// CompleteJob marks a job done. The force flag is consumed here: a completed
// forced run has honored the manual request, so later scans must not see it as
// outstanding work (which would reprocess on every unchanged-input merge).
func (s *Store) CompleteJob(ctx context.Context, id int64, detail string) error {
	_, err := s.db.ExecContext(ctx, `
		UPDATE jobs SET state = 'done', progress = 1, detail = ?, error = '', force = 0,
			finished_at = unixepoch(), updated_at = unixepoch()
		WHERE id = ?`, detail, id)
	return err
}

// FailJob records a failure. When attempts < maxAttempts the job returns to
// pending after backoffSeconds. Returns true when the job will retry.
func (s *Store) FailJob(ctx context.Context, id int64, attempts int, maxAttempts int, backoffSeconds int, errMsg string) (bool, error) {
	if len(errMsg) > 2000 {
		errMsg = errMsg[:2000]
	}
	if attempts < maxAttempts {
		delay := backoffSeconds
		for i := 1; i < attempts; i++ {
			delay *= 2
			if delay > 3600 {
				delay = 3600
				break
			}
		}
		if delay < 1 {
			delay = 1
		}
		_, err := s.db.ExecContext(ctx, `
			UPDATE jobs SET state = 'pending', error = ?, not_before = unixepoch() + ?, updated_at = unixepoch()
			WHERE id = ?`, errMsg, delay, id)
		return true, err
	}
	_, err := s.db.ExecContext(ctx, `
		UPDATE jobs SET state = 'failed', error = ?, finished_at = unixepoch(), updated_at = unixepoch()
		WHERE id = ?`, errMsg, id)
	return false, err
}

// SetJobProgress updates progress/detail for a running job.
func (s *Store) SetJobProgress(ctx context.Context, id int64, progress float64, detail string) error {
	_, err := s.db.ExecContext(ctx, `
		UPDATE jobs SET progress = ?, detail = ?, updated_at = unixepoch() WHERE id = ?`, progress, detail, id)
	return err
}

// RecoverRunningJobs returns interrupted running jobs to the queue or fails
// them when their attempt budget is spent. Interrupted attempts do not count
// against the retry budget because the process never got to evaluate the
// input. Called once at startup.
func (s *Store) RecoverRunningJobs(ctx context.Context, maxAttempts int) (requeued, failed int, err error) {
	r, err := s.db.ExecContext(ctx, `
		UPDATE jobs SET state = 'failed', error = 'interrupted by restart; attempts exhausted',
			attempts = attempts - 1, finished_at = unixepoch(), updated_at = unixepoch()
		WHERE state = 'running' AND attempts - 1 >= ?`, maxAttempts)
	if err != nil {
		return 0, 0, err
	}
	failed64, _ := r.RowsAffected()
	r, err = s.db.ExecContext(ctx, `
		UPDATE jobs SET state = 'pending', attempts = MAX(attempts - 1, 0), not_before = 0, updated_at = unixepoch()
		WHERE state = 'running'`)
	if err != nil {
		return 0, int(failed64), err
	}
	requeued64, _ := r.RowsAffected()
	return int(requeued64), int(failed64), nil
}

// GetJob loads one job.
func (s *Store) GetJob(ctx context.Context, id int64) (*Job, error) {
	row := s.db.QueryRowContext(ctx, jobSelect+` WHERE id = ?`, id)
	j, err := scanJob(row)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	return j, err
}

// ListJobs returns recent jobs, optionally filtered by state.
func (s *Store) ListJobs(ctx context.Context, states []string, limit int) ([]Job, error) {
	if limit <= 0 {
		limit = 100
	}
	q := jobSelect
	var args []any
	if len(states) > 0 {
		ph := make([]string, len(states))
		for i, st := range states {
			ph[i] = "?"
			args = append(args, st)
		}
		q += ` WHERE state IN (` + strings.Join(ph, ",") + `)`
	}
	q += ` ORDER BY id DESC LIMIT ?`
	args = append(args, limit)
	rows, err := s.db.QueryContext(ctx, q, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Job
	for rows.Next() {
		j, err := scanJob(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, *j)
	}
	return out, rows.Err()
}

// JobCounts returns counts by state.
func (s *Store) JobCounts(ctx context.Context) (map[string]int, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT state, COUNT(*) FROM jobs GROUP BY state`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]int{}
	for rows.Next() {
		var st string
		var n int
		if err := rows.Scan(&st, &n); err != nil {
			return nil, err
		}
		out[st] = n
	}
	return out, rows.Err()
}

// HasActiveJob reports whether a job of the given kind is pending or running.
func (s *Store) HasActiveJob(ctx context.Context, kind string) (bool, error) {
	var n int
	err := s.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM jobs WHERE kind = ? AND state IN ('pending','running')`, kind).Scan(&n)
	return n > 0, err
}

const jobSelect = `SELECT id, kind, key, file_id, state, priority, attempts, input_hash, error, progress, detail, force,
	created_at, updated_at, started_at, finished_at FROM jobs`

func scanJob(row scanner) (*Job, error) {
	var j Job
	var fileID, startedAt, finishedAt sql.NullInt64
	var createdAt, updatedAt int64
	var force int
	err := row.Scan(&j.ID, &j.Kind, &j.Key, &fileID, &j.State, &j.Priority, &j.Attempts, &j.InputHash,
		&j.Error, &j.Progress, &j.Detail, &force, &createdAt, &updatedAt, &startedAt, &finishedAt)
	if err != nil {
		return nil, err
	}
	j.Force = force != 0
	j.CreatedAt = TimeFromUnix(createdAt)
	j.UpdatedAt = TimeFromUnix(updatedAt)
	if fileID.Valid {
		v := fileID.Int64
		j.FileID = &v
	}
	if startedAt.Valid {
		t := TimeFromUnix(startedAt.Int64)
		j.StartedAt = &t
	}
	if finishedAt.Valid {
		t := TimeFromUnix(finishedAt.Int64)
		j.FinishedAt = &t
	}
	return &j, nil
}
