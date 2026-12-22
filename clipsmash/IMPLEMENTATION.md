# clipsmash implementation log

Update this file at milestone boundaries, before context handoff, and before
stopping. Distinguish **implemented** (code exists), **verified** (tests or
manual evidence recorded), and **planned** (not started). Keep the exact next
action at the bottom.

## Milestones

1. **First search** — fixture subtitles in SQLite, phrase across cues,
   timestamped result rendered by the web UI.
2. **Real ingestion** — FFprobe inspection, sidecar discovery, embedded
   subtitle extraction, persistent resumable jobs, atomic reindexing.
3. **Playback** — direct-play / remux / unsupported policy, on-demand
   preparation, player page, seeking.
4. **Library operation** — scheduled + manual scans, subtitle-source override,
   coverage and failure visibility, bounded processing, outage recovery.
5. **Release verification** — full validation criteria on a representative
   real-media subset, docs, limitations.
6. **Expansion: image subtitle OCR (PGS/VobSub)** — Python worker decodes
   image subtitle events to images and recognizes their text; Go owns all
   catalog writes; OCR-enabled sources become searchable with OCR provenance.

## Environment (rechecked 2026-09-13)

- Go 1.26.7, `CGO_ENABLED=0` required (no `gcc` on this host); pure-Go
  `modernc.org/sqlite` v1.58.0 provides FTS5 (probe verified).
- FFmpeg/FFprobe 9.0.1 with libx264, libx265, aac, ac3/eac3, libopus, libvpx,
  mpeg4 encoders — generated-media tests are possible.
- Samba collection mounted at `/mnt/truenas/media` (movies, tvshows).
- Historical sampling data at `/tmp/opencode/clipsmash-media-sample.json`.
- No system `sqlite3`, no `gcc`; use `CGO_ENABLED=0` for all Go commands.
- `go test -race` is unavailable on this host (the race detector requires
  cgo and there is no C toolchain). Concurrency behavior is instead covered by
  integration tests that run real worker pools, subprocesses, and shutdown
  recovery.

## Engineering decisions log
- **Image subtitle OCR worker (2026-09-16)**: PGS/VobSub text acquisition is
  a separate Python process driven by a JSON manifest, not a Go-native OCR
  engine. Rationale: the decode+composite stage is pure stdlib Python
  (palette, RLE, compositing, cropping, contrast) and the recognition stage
  is Tesseract's CLI; keeping Go out of bitmap processing keeps the
  subprocess contract small. Tesseract is the benchmark winner here (see
  the OCR expansion section for numbers and the PaddleOCR block). Go stays
  the sole DB writer; the worker emits structured results only.
- **PGS/VobSub staging via FFmpeg, decode in Python**: Go stages image
  streams with `-f sup` (PGS) / `-f mpeg` (VobSub) instead of asking ffmpeg
  to render bitmaps (no per-event PNG output path exists for bitmap
  subtitles in ffmpeg 9), and the worker parses the raw container formats.
  Display intervals are preserved: PGS end = next event's start (capped at
  10 s); VobSub end = control-block stop date anchored to the ffprobe
  packet PTS of each event's PES packet.
- **Packet-PTS anchoring for VobSub**: DVD/`-f mpeg` streams do not carry
  PTS in the SPU; the worker receives `packet_times_ms` probed from the
  media file so events map onto the media timeline exactly.
- **`-nostdin` on ffprobe**: ffmpeg 9's ffprobe rejects `-nostdin` (ffmpeg
  accepts it); the ingest packet-time probe dropped it. Subprocess hygiene
  unchanged (arg arrays, timeout context, bounded stderr).
- **PSR segment IDs**: PGS segment constants are PDS=0x14, ODS=0x15,
  PCS=0x16, WDS=0x17, END=0x80 (per ffmpeg pgssubdec). Object data may be
  fragmented across multiple ODS segments with the same id; the worker
  accumulates fragments and bounds each object's RLE size.
- **SQLite driver**: `modernc.org/sqlite` (pure Go), built with
  `CGO_ENABLED=0`. FTS5 verified present.
- **Search**: FTS5 is the candidate retriever; final match verification
  (proximity span, temporal gap, phrase order, cue mapping) runs in Go over
  normalized tokens so the policy is explicit and testable. Passages are
  token-bounded windows (may start/end mid-cue) that overlap by
  `max_query_tokens` - 1 tokens so every supported span is retrievable;
  `max_query_tokens` (30) is enforced with an explicit error. Candidates join
  `subtitle_selection` before the FTS limit and verification returns every
  distinct occurrence, collapsing only overlapping ones.
- **Playback**: serve MP4/MOV directly when the container and codecs are
  browser-compatible; otherwise remux video stream-copy + audio to AAC into an
  LRU-cached MP4 with `faststart`; video codecs outside the per-profile
  allowlist report unsupported. No video transcoding.
- **Audio stream mapping (bug found and fixed)**: `Plan.AudioIndex` is the
  global FFprobe stream index, but FFmpeg `-map 0:a:N` needs the 0-based
  position among audio streams. `playback.AudioRelativeIndex` converts;
  `internal/playback` service tests cover a file whose audio is not the first
  stream. Without this, every real-world remux would have failed.
- **HEVC is device-dependent**: desktop Chromium on the verification host
  demuxes and plays HEVC Main 10 audio but decodes zero video frames. The
  server cannot verify a browser's decoder from codec names, so HEVC plans
  carry an explicit caveat step and the player JS detects a black picture
  with advancing audio and shows a warning instead of a silently broken
  player. Safari/iOS keep HEVC direct play.
- **Subtitle selection**: deterministic preference (English first, then
  non-SDH, then embedded over sidecar, then default flag); selection reason
  persisted and shown in the UI. Forced-only and commentary tracks are
  excluded; all eligible English/undetermined text sources are indexed so a
  manual override is instant.
- **Change detection**: scan input hash and the durable file index state cover
  media size/mtime, matched sidecar fingerprints, and the processing identity
  (logic version plus passage policy). The index state is written only after
  ingestion commits, so a crash after probing or a policy change reprocesses;
  a running job is never reset by a new enqueue.
- **Batched subtitle extraction**: all embedded tracks needed for one file are
  extracted in a single FFmpeg invocation (`-map` per track, one output file
  each), so a container is read from the share once instead of once per track.
  A failing batch falls back to per-track extraction. Interrupted attempts
  (restart/shutdown) are requeued without consuming the retry budget.
- **Remux output cleanliness**: FFmpeg 9's MP4 muxer writes Matroska chapters
  as an extra empty timed-text track; `-map_chapters -1` drops it because v1
  seeking is time-based. Playback cache rows are treated as ready only when
  the artifact file still exists; a missing file reports `missing` and forces
  re-preparation.

## Verified on real media (bounded subset, 2026-09-13)

Verification used a bounded root set (Fionna & Cake, Bridgerton, KPop Demon
Hunters, Forrest Gump) because full-collection extraction reads every
container to the end over SMB. Roots pointed at show-level folders to keep
the run bounded. TV show titles are derived for every supported root layout
(shows directory, show folder, or season folder), including filename-prefix
derivation when there is no show directory; production config points at the
`tvshows` directory so titles come from the path.

- Cross-cue search `rat scue` returned Fionna & Cake S01E01 at 11,683 ms,
  matching the extracted embedded SRT exactly.
- Sidecar search `"feel my wrath"` returned KPop Demon Hunters at 295,086 ms.
- Playback: Fionna & Cake (h264/eac3 MKV) planned `remux`, prepared an MP4
  with stream-copied h264 + converted AAC (410 MB), started at 9.683 s for an
  11.683 s match (2 s lead), advanced, decoded audio and video, and seeked to
  600 s with continued playback and range requests.
- Direct play: KPop Demon Hunters (HEVC Main 10 MP4) loaded metadata and
  played audio; this Chromium decoded no video frames. Recorded as the
  device-dependent HEVC case above.
- Range serving verified: `206 Partial Content` with correct
  `Content-Range` for start and mid-file requests.

## Status

- [x] **Milestone 1: first search.** Store with FTS5 migrations, overlapping
  passage construction, Go-side proximity/phrase/gap verification, dedupe,
  search/watch/library pages. Verified by `internal/store`, `internal/search`,
  and `internal/web` tests.
- [x] **Milestone 2: real ingestion.** FFprobe inspection, sidecar matching,
  batched embedded subtitle extraction, atomic reindexing, persistent jobs
  with retry/backoff/restart recovery, scheduled and manual scans. Verified by
  scanner/ingest/jobs tests and a real-media run.
- [x] **Milestone 3: playback.** Direct/remux/unsupported planning, on-demand
  preparation with progress, LRU cache, range-served artifacts, player page
  with 2 s lead, seeking, native controls. Verified by generated-media tests
  and real playback in desktop Chromium.
- [x] **Milestone 4: library operation.** Six-hour schedule plus manual
  rescan, subtitle source override, coverage/failure UI, bounded concurrency,
  unavailable-share handling, reprocess action. Verified by tests and the
  real run.
- [x] **Milestone 5: release verification.** Accounted below; desktop
  Chromium verified, iPhone/iPad procedure documented but not executed on a
  device (no device available).

## Final real-media verification (2026-09-13)

Bounded roots: KPop Demon Hunters (movie, sidecar), Forrest Gump (movie,
embedded subrip + image track), Adventure Time - Fionna & Cake (20 episodes,
embedded subrip, h264/eac3), Bridgerton (32 files, sidecars plus embedded
text). Final coverage: **54/54 files present and searchable, 0 failures**; the
manual rescan (scan #2) saw 54 files and 882 sidecars with no errors.

Evidence highlights:

- Embedded cross-cue: `rat scue` → Fionna & Cake S01E01 at 11,683 ms.
- Sidecar: `"Olympic pentathlon"` → Bridgerton S02E04 at 25,150 ms,
  deterministically selected `….1.en.srt` over the duplicate `.2.en.srt`.
- Movie embedded: `"box of chocolates"` → Forrest Gump at 218,468 ms and
  6,054,549 ms (image subtitle track correctly ignored).
- Playback: Fionna & Cake planned `remux`, prepared 410 MB MP4, started at
  9.683 s for an 11.683 s match, advanced, decoded video and audio, seeked to
  600 s. Artifact ffprobe: h264 1920x1080, duration identical to source,
  eac3 5.1 → aac stereo.
- Direct play: KPop (HEVC Main 10 MP4) loaded metadata, played audio, and
  decoded no video frames in this Chromium; the plan caveat and the in-player
  stalled-picture warning cover that case.
- Manual override: switched Fionna S01E01 between its two English embedded
  tracks in the browser; search results followed the selection; automatic
  reselection restored the preferred track.
- Failure visibility: a Forrest Gump extraction interrupted by a restart
  showed as `failed` in the library with the source error in the file page;
  the retry indexed it fully.
- Restart behavior: interrupting the server mid-ingest requeued running jobs
  on startup without consuming retry attempts; the queue resumed.
- Range serving: `206 Partial Content` with correct `Content-Range` at start
  and mid-file offsets.

Verification artifacts (not committed): `/tmp/opencode/clipsmash-verify/`
config, database, cache, server log, and screenshots.

## Validation criteria accounting (design.md)

| Criterion | Status | Evidence |
| --- | --- | --- |
| Embedded and sidecar English subtitles discovered and indexed with inspectable source selection | verified | real run 54/54 searchable; file page shows sources, flags, status, reason; tests |
| Known phrase spanning adjacent cues returns correct passage and timestamp | verified | generated fixture + `rat scue` @ 11,683 ms; Forrest @ 218,468 ms |
| Nearby-word matching respects token span and temporal-gap policy | verified | `TestNearSpanLimit`, `TestTemporalGapPolicy`, `TestBuildPassagesRespectsGapAndBudget` |
| Overlapping passages do not duplicate hits; alternate files distinguishable | verified | `TestOverlappingWindowDeduplication`, `TestAlternateVersionsRemainDistinct` |
| Results disclose subtitle wording and known language without claiming verified audio transcription | verified | result language labels, source descriptions, UI footer disclaimer |
| Compatible files start near a match, continue, seek on both target browser families | desktop Chromium verified; iPhone/iPad unverified | real playback and seek; README manual procedure for iOS |
| Remux/audio conversion preserves original video; incompatible video explicitly unsupported | verified | ffprobe before/after; per-profile capability tests and unsupported status |
| Scheduled and manual rescans resumable, respond to changed inputs, preserve catalog during share outages | verified | restart recovery; sidecar change tests; unavailable-root test; scheduled-tick test; real scan #2 |
| UI exposes coverage and processing failures | verified | coverage cards, status filters, failed job list, per-source errors observed on screen |
| Media read-only; database and derived files in configured local storage | verified | code review plus real run wrote only under `data_dir` |

## Environment and host limitations

- `go test -race` cannot run (race detector needs cgo; no C toolchain).
  Concurrency is covered by integration tests that exercise real workers,
  subprocesses, restart recovery, and cancellation.
- The full collection (~1,900 videos across movies and TV) was not indexed
  here: extracting embedded text reads every container to the end over SMB,
  and the design validates on a representative subset. Run
  `clipsmash serve` with production roots and the scheduler performs the full
  scan in bounded batches; `clipsmash scan` performs inventory only.
- iOS/iPad playback remains unverified until a device runs the README
  procedure.

## Review round 1 fixes (2026-09-14)

External review `clipsmash-review-1.md` raised 17 actionable findings
(R1–R17). All are addressed; the work is in six commits after the reviewed
baseline (`e34af1f`, `3a5431f`, `9ede14d`, `29177dd`, `ff9dffc`, `3c1e3bd`).

- **R1/R4 (passage completeness, phrase budget):** `BuildPassages` now emits
  token-bounded windows that may start or end mid-cue, with a start at every
  cue boundary plus a global stride of `passage_max_tokens - max_query_tokens
  + 1`. Any supported query is contained whole in at least one passage.
  `max_query_tokens` (default 30) is the explicit supported span and longer
  queries return `ErrQueryTooLong`; exact phrases use that span instead of
  `near_span_tokens`. `passage_max_cues` was removed; it silently truncated
  windows below the token contract.
- **R2 (selected candidates):** `SearchCandidates` joins `subtitle_selection`
  before applying the FTS `LIMIT`, so unselected tracks cannot consume the
  candidate cap.
- **R3 (distinct occurrences):** `MatchPassage` returns every distinct minimal
  occurrence and collapses only overlapping ones in source coordinates; an
  earlier wider hit is no longer suppressed by a later tighter one.
- **R5 (partial walk):** `walkRoot` reports completeness; an unreadable
  subtree or failed stat skips `MarkMissing` for the whole root and is
  surfaced in scan errors.
- **R6 (sidecar discovery):** `discoverSidecars` returns an error on
  ReadDir/Info failure, checked before any source mutation, so a partial list
  never prunes the index; the job stays retryable.
- **R7/R8 (durable identity):** migration 2 adds `media_files.index_version`,
  `index_size`, `index_mtime_ns`, `jobs.force`, and playback-artifact input
  fingerprints. `scan.ProcessingIdentity` (version + passage policy) and the
  media fingerprint are recorded only after ingestion commits, so a crash
  after `ApplyProbe`, a `ProcessVersion` bump, a policy change, or a manual
  reprocess rebuilds affected sources. `ProcessVersion` is now `2`.
- **R9 (re-prepare):** preparation is reused only when a ready row still
  points at an existing file at the current path; an evicted row forces a
  fresh run.
- **R10 (oversize):** an artifact larger than `cache_max_bytes` fails with an
  explicit reason and is removed instead of being marked ready and
  self-evicted.
- **R11 (profile on retry):** `handlePrepare` reads the immutable profile from
  the job key, not from overwritten progress detail.
- **R12 (per-profile paths):** `CachePath` includes the profile, so Chromium
  and Safari artifacts have distinct files and LRU accounting counts bytes
  once.
- **R13 (VP8/WebM):** capabilities describe real codec/container pairs. VP8
  WebM is direct for Chromium with a `video/webm` MIME type; Safari reports a
  precise unsupported reason instead of a guaranteed-failing MP4 remux.
- **R14 (silent video):** remux allows no audio stream and maps video only;
  direct silent MP4 still works and audio-only remains unsupported.
- **R15 (forced-only):** ingestion completes when every candidate indexed even
  if none is automatically selectable, reports the manual-selection reason,
  and classifies the file as the settled `no_dialogue` coverage state.
- **R16 (result identity):** search results and the API include the relative
  path/version and an honest playback disclosure (missing, unsupported in
  Chromium, remux, or direct).
- **R17 (audio selection):** a plan that selects a non-default audio track
  over another track is remuxed so the reported language is actually
  delivered, rather than direct-playing a file whose default track wins.

### Verified after the fixes

- `CGO_ENABLED=0 go test ./... -count=1` and `CGO_ENABLED=0 go vet ./...`
  pass on this host; `gofmt` clean.
- Regression tests cover each finding: boundary/stride spans, six short cues,
  explicit span rejection, phrase budget, later-vs-earlier occurrences,
  selection-before-cap, partial walk preservation, sidecar-discovery
  preservation, manual reprocess of unchanged stat, policy-identity rebuild, a
  simulated crash after probe, eviction re-prepare, profile-from-key retry,
  oversize failure, per-profile paths, VP8 WebM, silent remux, multi-audio
  audio mapping, forced-only completion, and result labelling.
- Migration test builds a v1 schema and confirms migration 2 marks the catalog
  stale (`index_size = -1`).
- Generated-media tests use FFmpeg/FFprobe; none performed a new browser
  playback session.

### Limitations / unverified

- `max_query_tokens` defaults to 30, so long quoted phrases (>30 tokens) are
  rejected explicitly. Raising it grows the passage overlap and the index.
- WebM direct delivery is Chromium-only here; Safari VP8 remains unsupported.
- iOS/iPad playback is still unverified; the R11 profile bug was fixed
  server-side and is device-independent.
- Full-collection ingestion and `-race` remain outside this round's evidence.

## Review round 2 fixes (2026-09-14)

All nine findings (F1–F9) are addressed in commits `993e511`, `c0522a6`,
`1a9d9e9`, `b018270`, `a7097c8`, `515d3ec`; the mapping and unresolved
limitations are in `/tmp/opencode/clipsmash-fixes-2.md`.

- **F1 (mid-cue hit coordinates):** a match wholly inside a window's truncated
  first cue now adds the window token offset to both ends, so every window maps
  one occurrence to the same `HitKey`. Regression: `TestMidCueWindowOffsets...`
  (single word, exact phrase, unquoted near match mid-cue, pagination).
- **F2 (cross-window overlap):** after exact-key dedupe, overlapping hits are
  collapsed globally per source in source coordinates before ranking, keeping
  earliest-then-tightest; disjoint occurrences survive.
  Regression: `TestCrossWindowOverlapCollapsesButDisjointSurvives`.
- **F3 (artifact currentness bypassed by status/delivery/enqueue):**
  `playback.Service.ArtifactUsable` is the single predicate (ready state,
  profile/audio selection from the current plan, deterministic path for the
  current media fingerprint *and* output configuration, file exists); shared by
  `Prepare`, `playbackStatusFor`, `/playback/{id}` and `EnqueuePrepare`.
  Status exposes `missing`/`stale` so the client re-prepares.
  Regressions: `TestArtifactFreshnessDisclosedThroughHTTP` (full + 206 range +
  status + 409 + enqueue-reset over config and media change),
  `TestPrepareReenqueueAfterConfigChangeReprepares` (real remux through the
  claim/worker/handler path at the new deterministic path).
- **F4 (scan could erase a pending manual force):** force lives in the job
  flag, not a throwaway hash; merges preserve an outstanding force, a regular
  pending job escalates to forced, completion consumes force, and a manual
  reprocess reuses the scanner input hash when one exists.
  Regression: `TestEnqueueJobNeverDowngradesForce`, `TestCompleteJobConsumesForce`,
  `TestPendingForceSurvivesScanThroughQueue` (scan → claim → ingest handler).
- **F5 (interrupted policy + rollback kept replaced passages):** ingestion
  persists a dirty identity (`MarkIndexDirty`, version ''/size −1/mtime −1)
  before any probe/source/passage replacement, so an interruption or rollback
  makes the file stale for any desired identity.
  Regression: `TestInterruptedPolicyRollbackRebuildsFromDirty`, whose failpoint
  aborts only the non-empty checkpoint so the interrupted (3000 ms) passages
  are genuinely committed; the rollback rebuild restores `alpha omega`.
- **F6 (preparation invalidated mid-run left a ready row absent):** ingestion
  no longer deletes a running preparation's row; publication is guarded by
  `store.PublishArtifact` (path + input fingerprint + running state), and a
  superseded run removes its own output and reports failure instead of ready.
  Regressions: `TestPreparePublishGuardRemovesOrphan` (real FFmpeg, progress
  failpoint), `TestDeleteArtifactsForFilePreservesRunning`,
  `TestPublishArtifactRejectsSupersededGeneration`.
- **F7 (forced success masked failed dialogue):** settlement now requires a
  usable selected index; a selectable full-dialogue candidate that failed
  keeps the job retryable while forced-only, no-candidate and
  already-selected/already-indexed files still settle.
  Regression: `TestMixedForcedFailureStaysStaleAndRetryable`,
  `TestMixedForcedFailureJobRetriesThroughQueue` (FailJob → pending → recover →
  searchable).
- **F8 (results exposed only Chromium availability):** search results, the
  search API and the watch page resolve the profile from an explicit
  `profile` parameter, else user-agent detection, and name that target in the
  disclosure; missing media still precedes codec availability.
  Regression: `TestSearchDisclosesTargetProfile` (API JSON, Safari/chromium
  labels, missing precedence).
- **F9 (remux plans reported "no video or audio streams found"):** the
  reason is set only in the genuinely stream-less branch.
  Regression: `TestRemuxReasonDoesNotClaimMissingStreams` (container
  conversion, audio conversion, non-default audio selection; placeholder only
  for stream-less and audio-only plans).

### Verified after the round 2 fixes

- `gofmt -l .` clean; `CGO_ENABLED=0 go vet ./...` clean;
  `CGO_ENABLED=0 go test ./... -count=1` all packages pass (FFmpeg/FFprobe
  present, generated media); `CGO_ENABLED=0 go build -o
  /tmp/opencode/clipsmash-review-build ./cmd/clipsmash` succeeds.
- The reviewer's disposable desired-behavior repros
  (`/tmp/opencode/clipsmash-review-2-repro`, `TestReview2*` in
  `internal/{search,ingest,jobs,playback,web}`) all pass against this HEAD,
  including the exhaustive 30/60/100-token supported-span check, the
  H.264 payload-preservation hash comparison, real Safari startup recovery,
  per-profile MP4 mux feasibility and the HTTP freshness/MMSS-sentinel table.
- No live-browser playback session and no iPhone/iPad device run; the F8 fix is
  a server/UI consistency change and asserts no decoding capability.
- `go test -race` remains unavailable (needs cgo on this host). Concurrency is
  covered by integration tests over real queue/HTTP paths and deterministic
  failpoints, not the race detector.
- A stale artifact URL is rejected with 409 rather than redirected; the client
  re-links via the next status poll.
- If a prepare worker exits without a restart, a preserved `running` row lingers
  until `CleanupInterrupted` at process start.
- The canonical overlap policy collapses overlapping spans by keeping the
  earliest-then-tightest; it does not attempt to show every overlapping variant.

### Limitations / unresolved

- Artifact serving is guarded by the same predicate, but a client that cached
  an old URL is simply rejected (409) rather than redirected; status polling
  replaces the URL on the next status call.
- If a prepare worker dies without restart cleanup, a running artifact row is
  preserved by invalidation until `CleanupInterrupted` at the next start.
- The canonical overlap policy keeps the earliest-then-tightest span of a set
  of overlapping spans; genuinely identical timestamps from *disjoint*
  speeches are unaffected.

## Review round 3 fixes (2026-09-14)

All three findings (G1–G3) are addressed in commits `0a2061d`, `daf504f`,
`ff94457`; the mapping to tests and evidence is in
`/tmp/opencode/clipsmash-fixes-3.md`.

- **G1 (passage-local overlap suppression lost globally needed occurrences):**
  `MatchPassage` no longer greedily collapses overlapping candidates per
  window; it returns every distinct verified, gap-checked candidate. The
  single irreversible earliest-then-tightest collapse in
  `Service.Search` now sweeps with a running maximum kept end per source, so
  each overlapping cluster collapses entirely while disjoint occurrences all
  survive. Changing the passage budget no longer changes the result set.
  Regression: `TestSourceGlobalOverlapRetainsDisjointOccurrencesAcrossPassageSizes`.
- **G2 (obsolete media generation published as ready during preparation):**
  `store.PublishArtifact` now validates, inside the same UPDATE, that the
  row's file currently has the exact media fingerprint the output was built
  from (re-read of `media_files`), in addition to row state/path/fingerprint
  ownership. A superseded publication removes its output and fails the job
  retryably ("...will be retried"); the retry rebuilds the current
  generation. The waiting player recovers in-flight: `waitForReady` re-posts a
  bounded (≤5), deduplicated `/api/playback/prepare` on stale/missing
  artifact states instead of polling 900 times with zero prepare requests.
  Regressions: `TestPublishArtifactRejectsCurrentRowWhenMediaReplaced`,
  `TestMediaChangeDuringPrepareThroughHTTPWorkers` (real HTTP, workers,
  FFmpeg, FIFO-gated remux, real scan/ingest of replacement media, publication
  only for the new generation, done-with-old-input never observed, final
  delivery 200).
- **G3 (explicit profile lost between search, watch, player):** API watch
  URLs, HTML result watch links and search pagination carry an explicit
  `profile`; the watch page resolves the profile once
  (`resolveProfile`/`requestProfile`) and stamps `data-profile` on the player;
  the client uses that resolved profile for status/prepare with user-agent
  detection only as fallback. Regressions:
  `TestExplicitProfileSurvivesSearchToPlayer` (API watch link, followed watch
  page, direct watch, default watch, forward pagination) and the adapted Node
  harness `/tmp/opencode/clipsmash-review-3-client-repro-fixed.cjs` executing
  the real `app.js` (resolved profile beats UA; stale publication yields a
  bounded deduplicated re-prepare instead of 900 silent polls; recovery to
  ready).

### Verified after the round 3 fixes

- `CGO_ENABLED=0 go test ./... -count=1`, `CGO_ENABLED=0 go vet ./...`,
  `CGO_ENABLED=0 go build -o /tmp/opencode/clipsmash-review-build ./cmd/clipsmash`,
  `gofmt -l .` — all clean on this host (FFmpeg/FFprobe present; generated
  media).
- The reviewer's disposable desired-behavior repros
  (`TestReview2*` and `TestReview3*` in
  `/tmp/opencode/clipsmash-review-3-repro` for search, ingest, jobs, playback,
  web) all pass against the fixed source. The naive-media-change round-3 Go
  repro `TestReview3MediaChangeDuringPrepareThroughHTTPWorkers` now ends with
  the current generation ready, and the profile repro asserts profile
  propagation. The reviewer's `.cjs` broken-behavior harness no longer matches
  (its first assertion now fails as expected); the adapted
  `clipsmash-review-3-client-repro-fixed.cjs` documents the fixed behavior and
  passes.
- No new live-browser session, physical iPhone/iPad verification,
  full-collection run, or `-race` run (race detector needs cgo;
  unavailable on this host). These fixes are server/UI/workflow consistency
  changes and assert no new decoding capability.
- The reviewer's disposable repro directory is a frozen source copy; it was
  exercised against a copy of the fixed sources plus its review test files —
  it never contains its own production source after this round.

### Limitations / unresolved

- A preserved `running` row can outlive a superseded publication attempt
  (`running` with an old fingerprint) until the automatic job retry rebuilds
  it or `CleanupInterrupted` at process start; status reports it as not ready
  meanwhile and cannot surface old bytes.
- The client's re-prepare budget is a fixed pool of 5 deduplicated requests;
  after it is exhausted, the wait loop surfaces a reload hint rather than
  retrying forever during a single player session.
- iOS/iPad playback remains unverified until a device runs the README
  procedure; the G3 fix does not change decoding capability of any profile.

## Review round 4 fixes (2026-09-14)

The single finding H1 (P2, waiting player cannot recover from row-deleting
eviction) is addressed; G1, G2's publication/retry, and G3 were already
confirmed fixed. The mapping and evidence are in
`/tmp/opencode/clipsmash-fixes-4.md`.

- **H1 (`none` transition unrecoverable):** `app.js` `waitForReady` now treats
  artifact state `none` (row deleted by normal `Service.Evict` LRU eviction or
  invalidation) the same as `stale`/`missing`: it re-POSTs preparation through
  the bounded (≤5), deduplicated recovery protocol instead of polling 900
  times with zero prepare requests. Active jobs stay protected: the server's
  `EnqueueJob` never resets a pending/running job (the redundant POST merely
  merges), and the client still sends at most one in-flight POST.
- **Promoted regression:** the reviewer's disposable eviction repro was
  rewritten as maintainable repo tests —
  `internal/web/TestWaitingClientRecoversEvictedArtifact` with the real-client
  harness `internal/web/testdata/waiting-client.cjs`. It scans and ingests a
  generated H.264 MKV + SRT, runs the real `app.js` `initPlayer` (unmodified,
  DOM stubbed, real fetch) against a real TCP `httptest` server, gates the
  first wait-loop status until the Safari prepare job is done and usable,
  then exercises the real `Service.Evict` with a 1-byte budget so the ready
  artifact's file and row are deterministically deleted (the `"none"`
  transition, not stale/missing). Assertions: eviction really deleted the
  file, the client observed `none`, re-POSTed (initial + recovery posts), ends
  ready, attaches a `/playback/{id}` URL, and that URL delivers HTTP 200;
  polling terminates by recovery, not the 900-poll limit. Node or FFmpeg
  missing skips with an explicit reason.

### Verified after the round 4 fix

- Red/green: with the pre-fix `app.js` temporarily restored, the regression
  reproduces the reviewer's exact failure (`901 polls, 1 post, states
  none:901, no URL`); with the fix it passes (`161 polls, 6 posts,
  none:155 running:5 ready:1, /playback/1, delivered 200`).
- `gofmt -l .` clean; `TMPDIR=/tmp/opencode CGO_ENABLED=0 go test ./...
  -count=1` all packages pass (FFmpeg/FFprobe present, generated media);
  `CGO_ENABLED=0 go vet ./...` clean; `CGO_ENABLED=0 go build -o
  /tmp/opencode/clipsmash-review-build ./cmd/clipsmash` succeeds;
  `node --check` on the harness. `make` was not run (per instructions; the
  Makefile only exports `CGO_ENABLED=0`, which every check set explicitly).
- Retained paths re-verified in the same suite:
  `TestMediaChangeDuringPrepareThroughHTTPWorkers` (generation replacement →
  publication guard → worker retry → 200) and
  `TestExplicitProfileSurvivesSearchToPlayer` (profile from search to watch
  page to player).

### Limitations / unresolved

- Unchanged from round 3: a preserved `running` row can linger until
  `CleanupInterrupted`; the client's re-prepare budget remains a fixed pool
  of 5 per player session; no new live-browser session, physical iOS
  verification, full-collection run, or `-race` run (cgo unavailable). These
  are UI/client consistency fixes and assert no decoding capability.

## Independent review loop complete (2026-09-14)

Astra reviewed `514ee01` in round 5 and returned **REVIEW_CLEAN**, with no
actionable findings within the agreed correctness/reliability scope. Review
findings declined from 17 to 9 to 3 to 1 to 0 across five rounds. DeepSeek
performed the initial fixes; GLM 5.3 Flash completed subsequent fixes after
the user approved replacing the unavailable DeepSeek provider.

Report: `/tmp/opencode/clipsmash-review-5.md`. Temporary reviewer artifacts
are evidence references, not required application inputs.

The reviewer independently ran the full Go suite, vet, build, formatting,
and JavaScript syntax checks on an archive of the reviewed commit, with no
test skips. Retained round-2/3/4 repros also passed. The actual-client
eviction regression passed; removing only the `none` recovery condition in
the isolated archive reproduced the original failure, and restoring it
returned the test to green. Original-media generation guards, disjoint
search occurrences, and explicit-profile propagation remained verified.

An additional delayed-worker check verified that initial queue latency may
produce one initial POST plus five bounded recovery POSTs, merged into one
pending job which executes once. This is not a single HTTP request: the
deduplication applies to queued work and concurrent requests. Controlled
client checks verified the recovery bound and at most one POST in flight.

Evidence remains server/integration and simulated-DOM JavaScript testing
with real HTTP, SQLite, workers, and FFmpeg. No new live-browser decoding,
physical iPhone/iPad, full-collection, or race-detector verification was
performed. Existing device-validation gaps remain explicit.

## Image subtitle OCR expansion (2026-09-16)

Image-only subtitles (Blu-ray PGS, DVD VobSub) were catalogued as
`image_only` in v1. This expansion makes them searchable through a parallel
Python worker, per design.md "Future text acquisition".

### Contract (manifest + artifact)

- Go writes a job manifest (JSON, at `data_dir/tmp/ocr-*/manifest.json`)
  naming the media file, the source (`embedded_image:<streamIdx>`, format,
  language), the staged extracted bitmap stream (`data_dir/tmp/ocr-*/
  stream.bin`; `-f sup` for PGS, `-f mpeg` for VobSub), the engine, and the
  result path. Media paths travel only inside JSON; the worker's command
  line is exactly `python3 worker.py <manifest.json>` (arg array, no shell).
- The worker (`worker/ocr/worker.py`) decodes subtitle events preserving
  display intervals, composites/crops each event to an image, recognizes
  text with the configured engine (Tesseract via CLI, one invocation per
  event image), and writes
  `{version, language, engine, stats:{events_decoded, events_ocr,
  duration_ms}, segments:[{start_ms, end_ms, text}], warnings}`. It never
  touches SQLite; Go maps segments to `subtitle.Cue`s and commits through
  the existing `ReplaceSourceIndex` (atomic reindex unchanged).
- Result size/segments are bounded (`MaxResultBytes` 32 MiB, 100k segments);
  Go rejects results with negative or inverted timestamps.
- Packet PTS values probed with ffprobe anchor VobSub events to the media
  timeline (PES headerless and MPEG-2 PES shapes both handled); PGS carries
  timestamps in the stream itself.

### Engine choice (benchmark on real media)

Manually verified ground truth (17 PGS cues hand-read from rendered images;
40 DVD cues matched against the same film's embedded text subtitle track):
- **Tesseract 5.5.3 (chosen)**: ~180 ms/event (1080p PGS) / ~160 ms/event
  (DVD 720x480 VobSub), token accuracy 79% (PGS 1080p) and 65-71% (DVD
  720x480 after upscaling) with psm 6. Deployment on this NixOS host is a
  single package; no Python ML stack.
- PaddleOCR (and pip-based alternatives): blocked on this host — no CUDA,
  no system Python, and paddlepaddle has no wheels for Python 3.14; CPU
  install would add a multi-hundred-MB runtime for an unmeasured gain.
  Re-benchmark if accuracy becomes the binding constraint.
- Quality notes: 1080p PGS recognises clearly (most errors are OCR-specific
  glyph confusions: I/|, O/0). DVD 480p text is soft after upscale; italics
  and multi-speaker dashes add errors. SDH sound cues `(...)` are kept as
  searchable wording, consistent with text tracks.

### Integration

- `internal/ocr` owns the contract and `Runner` (spawn, deadline
  `ocr_timeout_seconds`, bounded stderr, cancellation, `--check`
  availability probe cached per process). Availability failure ⇒ image
  sources are simply not created; files stay `image_only`, never failed.
- `internal/ingest` gates image sources on `ing.OCR != nil` +
  `Runner.Check`; creates `embedded_image` sources only for eligible
  English/undetermined non-commentary tracks; indexes them after text
  sources; `ChooseSource` ranks image below text (no embedded bonus).
- `scan.ProcessVersion` 2 → 3 and identity includes `ocr=<engine>`; toggling
  OCR or the engine rebuilds affected files (stale ⇒ reprocess).
- Store: `ImageStreamCount` now counts only image streams without a matching
  `embedded_image` source, so a file whose image track is OCR-indexed
  classifies `searchable`, and one whose track is not OCR-able stays
  `image_only`. `TextSourceCount` includes image sources.
- A worker crash, timeout, or empty result marks the source failed with the
  captured stderr; the job stays retryable (`no candidate indexed`), the
  previous index survives, and `image_only` is preserved when OCR is off.
- Fixture note: `internal/ingest/testdata/fake_worker.py` implements
  `--check` (returns `{"ok": true, "engines": ["fake"]}`) so tests can run
  the full ingest pipeline without Tesseract.

### Verified

- Python worker decoder tests (hand-built PGS fixtures + real-media mpeg-spu
  sample) pass under `python3 worker/ocr/test_worker.py` (Pillow + tesseract
  via nix-shell); 891 real DVD events decode with plausible text.
- E2E integration tests (generated media, hand-built SPU stream muxed into a
  real MKV with generated h264): `TestE2EImageTrackBecomesSearchable` (real
  worker decode + fake-worker full ingest → searchable), `TestE2EOCRDisabled-
  KeepsImageOnly`, `TestE2EOCRFailureMarksSourceFailedAndStaysRetryable`,
  `TestE2EOCRTimeoutCancellation`, `TestProcessingIdentityChangesWithOCREngine`,
  `TestRunnerCheckReportsMissingWorker`,
  `TestRunnerManifestRoundTripAdversarialPaths` (spaces/ampersands/unicode
  round-trip through the manifest). All pass; python-dependent tests skip
  cleanly without python3/Pillow/Tesseract.
- `CGO_ENABLED=0 go test ./...`, `go vet`, `gofmt` clean on this host.
- Real PGS decode verified on Ant-Man and the Wasp (1080p Blu-ray): 2137
  events, correct intervals, `(DRUMS PLAYING)`, `Mommy?`, scene dialogue all
  recognized with the worker's pipeline (with Pillow contrast fix).
- Real VobSub decode verified on 27 Dresses (720x480 DVD): 891 events.

### Limitations / unverified

- Engine is single (`tesseract`); the runner accepts other engine names but
  the worker implements only tesseract. Adding a second engine means
  implementing it in the worker and re-running the benchmark.
- DVD 720x480 accuracy (65-71%) is usable for phrase search but not for
  exact quoting; Blu-ray 1080p is the reliable path.
- No `-race` run (unavailable); concurrency unchanged from v1 paths.
- iOS/iPad playback and full-collection ingestion remain outside this
  expansion's scope (unchanged from the v1 review rounds).

### Review round 3 fixes (2026-09-16)

Third review round on the OCR PR raised four findings (two P1, two P2);
all addressed in one commit:

- **[P1] worker.py sup branch referenced undefined `t`**: the production
  PGS path raised `NameError` on every `sup` manifest (the tests only
  exercised `pgs.parse_sup` directly, missing the production path). Both
  references fixed and a worker-level regression added
  (`TestWorkerLevelPGS.decode_events_sup_manifest`) that drives
  `decode_events` end to end so this class of bug cannot recur.
- **[P1] PDS palette header not skipped** (pgs.py): palette segments start
  with `palette_id` + `version`, and the wire orders chroma Cr before Cb
  (per pgssubdec); the parser treated those header bytes as part of the
  first color record and swapped chroma. Fixed and the `_pds` test helper
  now writes the real wire layout. En route, the compositing was changed
  to draw glyphs by alpha (any opaque pixel) rather than palette colors —
  polarity-free for both light-fill/dark-border and dark-text palettes;
  the real-media benchmark improved to 83.3% (from 79.4%).
- **[P1] VobSub SPUs paired with ffprobe packets by ordinal**: the packet
  list contains packets that produce no display event (clears, pads,
  continuations), so ordinal pairing drifted — on the documented 27
  Dresses sample roughly the latter half of the film landed at wrong
  times. Anchoring is now by byte position: ffprobe additionally reports
  each packet's file offset (`pos`, the PES start-code offset — verified
  to match the worker's own PES walk), the manifest carries a
  `packet_anchors` map (pos → PTS), and each reconstructed SPU is anchored
  to the PTS of the packet containing its first byte. Regression:
  `test_extra_packets_do_not_drift_anchors` (a zero-duration packet
  between two display events must not move the second event's anchor).
  Also fixed: ffprobe 9 reports `pos` as a JSON string; both the parser
  and the E2E helper accept the string form.
- **[P2] PCS crop rectangles now applied**: the composition flag's crop
  rectangle (8 bytes: x, y, w, h in object coordinates) is preserved on
  the placement and applied during composition — OCR no longer sees
  pixels outside the displayed subtitle on captions that reuse a larger
  object. Regression: `test_crop_rectangle_limits_composition`.

Second review round on the OCR PR raised three findings; all addressed in
one commit:
- **[P1] OCR never recovered after an unavailable-worker scan**: with the
  probe false, image sources were omitted from `keep` (pruning a previous
  index) and the run still recorded the OCR-enabled processing identity,
  so after repairing the worker the scanner produced the same input hash
  and never re-enqueued — files stayed `image_only` until manually
  reprocessed. Fixes: (a) the processing identity now includes the
  availability probe (`ocr_ready=1/0`, `scan.ProcessingIdentity(cfg,
  ocrReady)`) with the same short-TTL probe shared by the scanner
  (`Scanner.SetOCRReady`, wired by `jobs.New`) and the ingester, so a
  worker that becomes available or unavailable flips the scanner's input
  hash and re-enqueues affected files; (b) image sources are created
  whenever a runner is configured (probe failure no longer skips
  creation), so an unavailable worker surfaces as a retryable source
  failure with the repairable cause on the source row (`OCR unavailable:
  …`) instead of a silent prune; (c) the runner's availability cache is
  TTL-bounded (60 s) rather than once-per-process, so recovery does not
  require a restart. Regressions:
  `TestScanInputHashRespondsToOCRAvailability`,
  `TestProcessingIdentityChangesWithOCREngine` (availability participates
  when enabled, stable when disabled).
- **[P2] The final cue lost the bounded fallback duration**: `finish()`
  reached `_close(0)`, which set end = start+1, bypassing worker.py's
  five-second unclosed-event fallback (it only fires when end <= start).
  Stream-end closes without a later display-set PTS now leave the end
  unset (0) so the artifact layer applies the bounded default.
  Regression: `test_clear_display_set_ends_previous_interval` asserts the
  unclosed marker.
- **[P2] An OCR failure was not retried when another text track was
  usable**: the usable text selection kept `usableSelection` true, so the
  file's index state was recorded as current and future scans reused the
  completed input hash — the image source stayed permanently failed. A
  failed OCR source now keeps the whole file's index state from settling
  (`ocrFailures > 0` ⇒ retryable error before `SetIndexState`), while the
  text track stays searchable in the meantime. Regression:
  `TestE2EOCRFailureWithUsableTextTrackStaysRetryable` (text indexed +
  searchable, image failed, index state not recorded as current, and a
  repaired worker completes the OCR on re-ingest).

Verified after the fixes: full `CGO_ENABLED=0 go test ./...` (all
packages, both with and without python3/Tesseract via nix-shell), vet,
gofmt, worker tests, and the real-media PGS benchmark (79.4% unchanged).

External review of the OCR PR raised six findings (one P1, five P2); all
addressed in one commit with regression coverage:

- **[P1] PGS staged with the wrong FFmpeg muxer** (`internal/ingest/ocr.go`):
  staging always used `-f mpeg` even for PGS, so the manifest labelled
  MPEG-PS bytes as `sup` and `parse_sup` decoded zero events — every PGS
  source failed OCR. Staging now selects `-f sup` (PGS) vs `-f mpeg`
  (VobSub) via `stagingArgv`, with a regression test asserting the muxer,
  stream map, and stream-copy per format.
- **[P2] Source scoring could prefer OCR over an available text track**:
  `ChooseSource` now compares source *class* (real text vs OCR-derived
  image) before the accumulated score, so an English non-SDH image track
  cannot outrank an undetermined-language text track or an English SDH
  text track. Regression: `TestChooseSourceTextAlwaysBeatsOCRImage` (both
  orderings plus the image-only case).
- **[P2] Failed VobSub packet probing silently produced wrong timestamps**:
  the worker parses SPUs without a base PTS, so an empty packet-time list
  collapsed events near zero. A failed or empty ffprobe packet-time probe
  is now a retryable source failure instead of warn-and-continue; the
  previous index survives.
- **[P2] Multi-object PGS compositions parsed at the wrong stride**:
  non-cropped placements are 8 bytes (id, window id, flag, x, y); the
  parser advanced 7, misaligning every object after the first. Fixed to
  8 (+8 with cropping). Also fixed en route: the composition-state byte is
  byte 7 (after the 2-byte composition number), not byte 6 — the epoch
  flush previously never fired on real streams. Regression:
  `test_multi_object_pcs_stride` (two objects side by side).
- **[P2] PGS clear display sets discarded before interval calculation**:
  display sets with no objects clear the current subtitle. Two related
  fixes: (a) END segments no longer close the current display at their own
  PTS (they share the set's compose PTS, which truncated every event to
  ~1 ms) — only the next PCS closes, and the last END PTS is remembered
  for the stream-final event; (b) worker.py no longer overrides a real
  clear-time end with the next event's start, and unclosed final events
  get a bounded 5 s default. Regression:
  `test_clear_display_set_ends_previous_interval` (compose @0, clear @2 s,
  next cue @3 s ⇒ first interval ends at 2000, not 3000).
- **[P2] Continuation ODS fragments included the sequence descriptor as
  bitmap data**: continuation bitmap data starts at byte 4, not 3; large
  PGS objects split across ODS segments had corrupted RLE. Regression:
  `test_fragmented_ods_object_reassembles` (object split across two ODS
  segments, rendered back to back with the single-segment layout).

Verified after the fixes: worker tests (now 10: fragmentation, multi-object
stride, clear-set interval, crop rectangle, worker-level PGS path, VobSub
positional anchoring), Go ingest/ocr/scan suites, full `go test ./...`, vet,
gofmt, and the real-media PGS benchmark (Ant-Man: 83.3% token accuracy —
better than the pre-fix 79.4% because glyph extraction now uses alpha
instead of palette colors) with clear-derived durations.

### uv-managed Python runtime (2026-09-16)

- The worker is run through `uv run` by default (`ocr_python_path: "uv"`,
  `ocr_python_args: ["run"]`); the worker carries PEP 723 inline script
  metadata (`dependencies = ["pillow"]`), so uv provisions the Python
  runtime and Pillow automatically on first invocation — no manual
  `pip install`. `python3` remains supported as an alternative launcher
  (`ocr_python_args: []`) for hosts without uv.
- Verified: `uv run worker.py --check` provisions Pillow and reports ok
  under a shell with tesseract; a real 27 Dresses manifest OCR'd through
  uv produced the same 582 segments at the same throughput as the bare
  python3 run. Regression: `TestRunnerUvInvocation` drives both the runner
  and the availability probe through the uv argv shape.

## Next action

Enable `ocr_enabled` on the deployment host with `uv` and `tesseract`
installed (Python and Pillow are provisioned automatically by `uv run` on
first worker invocation); re-scan and observe image-only coverage converting
to searchable, then spot-check recognized wording on a few known quotes
(Forrest Gump's "box of chocolates" is indexed by both a text and an image
track, so the OCR wording can be compared against the text track directly).
