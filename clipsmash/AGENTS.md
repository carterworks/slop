# AGENTS.md

Clipsmash indexes English text subtitles from a local media collection and
plays the matching moment. Go monolith, SQLite/FTS5, FFmpeg/FFprobe
subprocesses, server-rendered UI.

## Read first

- `design.md` — agreed product decisions, architecture, and the v1 validation
  criteria. Treat it as the brief. If implementation and design conflict,
  resolve it explicitly and record the outcome rather than silently picking a
  side.
- `IMPLEMENTATION.md` — current milestone, verified evidence, decision log,
  and the exact next action. Update it at milestone boundaries and before
  stopping.

## Commands

Every Go command needs `CGO_ENABLED=0` (no C toolchain on the dev host; the
SQLite driver is pure Go). The Makefile exports it.

- Build: `make build` (or `CGO_ENABLED=0 go build ./cmd/clipsmash`)
- Tests: `make test`; targeted:
  `CGO_ENABLED=0 go test ./internal/search/ -count=1`
- Vet and format: `make vet`, `make fmt`
- Run: `./clipsmash serve -config config.json`
- One-shot inventory: `clipsmash scan`; debug search:
  `clipsmash search "phrase"`
- Global flags (`-config`, `-data`, `-addr`) are accepted before or after the
  subcommand.
- `go test -race` is unavailable on this host (the race detector needs cgo).
  Cover concurrency with integration tests; add `-race` to required checks
  only where a C toolchain exists.

## Layout

- `cmd/clipsmash` — CLI: `serve`, `scan`, `search`, `version`
- `internal/store` — migrations, all catalog writes, FTS candidate queries
- `internal/subtitle` — SRT/ASS/VTT parsing and token normalization
- `internal/scan` — root walking, sidecar matching, change detection, enqueue
- `internal/ingest` — FFprobe, source discovery/selection, extraction, commit
- `internal/search` — query parsing, passages, Go-side match verification
- `internal/playback` — delivery planning, remux, artifact cache
- `internal/jobs` — persistent queue, bounded workers, scan schedule
- `internal/web` — handlers, templates, static assets

## Invariants

- Original media is read-only. All writes go under `data_dir`: database,
  extraction temp space, playback cache.
- One selected subtitle source per file. Search joins `subtitle_selection`;
  passages from unselected tracks must never surface. Index every eligible
  English/undetermined text source so a manual override is instant.
- Preserve original cue text; index a separate normalized copy. Timing
  belongs to a specific media file and subtitle source, never to a title.
- FTS is only a candidate retriever. Phrase order, proximity span, temporal
  gap policy, and cue mapping are verified in Go (`internal/search/match.go`)
  and stay testable without SQLite.
- Video is never re-encoded. Deliver direct play, a stream-copy remux, or an
  explicit unsupported reason from the per-profile capability table.
- Job identity covers the input fingerprint: media stat, matched sidecar
  fingerprints, and `scan.ProcessVersion`. Bump `ProcessVersion` when parsing,
  passage construction, or selection policy changes.
- The four search policies are configurable and documented in README
  (`near_span_tokens`, `max_query_tokens`, `max_gap_ms`,
  `passage_max_tokens`). Passage windows overlap by `max_query_tokens` - 1
  tokens so any supported query stays retrievable. Change them together with
  their tests and bump the processing identity.
- The processing identity (`scan.ProcessingIdentity`) covers the logic version
  and passage-policy settings. A change to either, a changed media fingerprint,
  or a manual reprocess marks the file stale and rebuilds its index; never
  treat `probe_state='ok'` as proof that downstream indexing is current.

## Testing

- Boundaries that need tests: subtitle parsing and timestamps, cross-cue
  matching, passage dedupe, atomic reindex (old index gone, new complete),
  job retry and restart recovery, unavailable root vs confirmed removal,
  capability matrix, range serving.
- Prefer generated media: build tiny h264/aac fixtures with ffmpeg in
  `t.TempDir()`; skip with `t.Skip` when ffmpeg/ffprobe are absent.
- Use a bounded real-media subset for end-to-end checks. Full-collection runs
  are long because embedded extraction reads each container fully over SMB.
- Record what was actually tested versus unverified (device, browser, subset)
  in `IMPLEMENTATION.md`. Don't infer iOS/device compatibility from desktop
  Chromium.

## Traps

Each of these cost real debugging time; check it before shipping related
changes.

- FFmpeg stream indices: `Plan.AudioIndex` is the global FFprobe index, while
  `-map 0:a:N` needs the audio-relative position. Convert with
  `playback.AudioRelativeIndex`.
- FFmpeg 9's MP4 muxer represents chapters as an extra empty timed-text
  track; remux passes `-map_chapters -1`.
- Embedded subtitle extraction reads the whole container per invocation.
  Extract all needed tracks in one pass (`indexEmbeddedBatch`) instead of one
  process per track, with per-track fallback on batch failure.
- A restart interrupts running jobs. Requeue them without consuming the retry
  budget (`RecoverRunningJobs`, `RequeueJob`), and never reset a job whose
  state is `running` (`EnqueueJob`).
- Cache readiness is not trust in a database row. One shared predicate
  (`playback.Service.ArtifactUsable`) must gate preparation reuse, status,
  prepare-enqueue and artifact serving: a ready row is current only when it
  points at the deterministic path for the current media fingerprint *and*
  output configuration (bitrate/downmix/profile) and its file exists. Never
  delete a running preparation's row behind it; confirm ownership at
  publication (`PublishArtifact`) and remove the output if it was superseded.
- Codec names don't prove a browser can decode them (this host's Chromium
  plays HEVC audio but no video). Keep the plan caveat and the client-side
  stalled-picture warning.
- FTS and Go tokenizers diverge easily. Index pre-normalized text (lowercased
  alphanumeric tokens separated by single spaces) so both agree.
- Virtual FTS tables don't cascade. Delete `passage_fts` rows explicitly
  before deleting passages or sources.
- SQLite via `database/sql`: keep the DSN pragmas (WAL, busy_timeout,
  foreign_keys). FTS candidate queries must join `subtitle_selection`.
- Web template gotchas: give each page its own `template.Template` set
  (shared `{{define "content"}}` blocks collide), capture static paths with
  `GET /static/{path...}`, and keep `<script src="/static/app.js">` in the
  layout or the player stays dead.
- TV path metadata: a root may be the shows directory, a show folder, or a
  season folder. When there is no show directory, derive the show from the
  filename prefix before the episode marker.
- Media paths are adversarial (spaces, apostrophes, ampersands, unicode).
  Pass them to subprocesses as argument arrays and quote them in shell
  commands; never interpolate a path into a shell string.
- Browser automation refs (`@eN`) are per-snapshot and per-session.
  Re-snapshot after navigation, and use one named session per task.
- Automated Chromium blocks autoplay: verify playback by clicking the native
  play control, then check `currentTime` advances and
  `webkitVideoDecodedByteCount`/`webkitAudioDecodedByteCount` are non-zero.
  Audio advancing with zero video bytes means the browser cannot decode the
  video codec; report that in the UI, don't hide it.

## Workflow

- Build in small vertical slices that produce observable behavior. Commit
  each coherent, verified increment with the commit skill; commits are
  attributed to the repository author only.
- Before committing: `make fmt`, `make vet`, targeted package tests; run
  `make test` at milestones and before handoff.
- Keep `IMPLEMENTATION.md` current: implemented vs verified vs planned,
  consequential decisions with rationale, blockers, and the exact next
  action.
- Keep media, databases, caches, generated transcripts, credentials, and
  downloaded models out of version control. Large real-media samples stay
  external and are identified in `IMPLEMENTATION.md`.
