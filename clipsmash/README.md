# clipsmash

Personal dialogue search over a local media collection. Indexes embedded and
sidecar English text subtitles, searches phrases across subtitle cues, and
starts playback at the matching moment.

See [design.md](design.md) for the agreed product design and
[IMPLEMENTATION.md](IMPLEMENTATION.md) for the engineering work log.

## Requirements

- Go 1.26+ (build with `CGO_ENABLED=0`; the SQLite driver is pure Go)
- FFmpeg and FFprobe on `PATH` (or configured explicitly)
- SQLite FTS5: provided by the bundled pure-Go SQLite driver, no system
  SQLite needed

## Build

```sh
CGO_ENABLED=0 go build ./cmd/clipsmash
```

## Test

```sh
CGO_ENABLED=0 go test ./...
```

Integration tests that need FFmpeg skip automatically when it is absent.
`make test` runs the same command.

`go test -race` is unavailable on hosts without a C toolchain: the race
detector needs cgo, and this project builds with `CGO_ENABLED=0`. Concurrency
is covered by integration tests that exercise real worker pools, subprocesses,
and shutdown recovery; add `-race` only where a C toolchain exists.

## Configure

Copy `config.example.json`, adjust the media roots and data directory, then:

```sh
CGO_ENABLED=0 go run ./cmd/clipsmash serve -config config.json
```

The database, derived subtitle text, and playback cache live under `data_dir`
(default `./data`); original media is only ever read. Media roots support
`movie` and `tv` kinds. Roots may be Samba mounts.

Key settings (see `internal/config/config.go` for the full set):

| Setting | Default | Meaning |
| --- | --- | --- |
| `addr` | `:8737` | HTTP listen address |
| `data_dir` | `./data` | Application-owned storage |
| `roots` | `[]` | `[{"path": "...", "kind": "movie"\|"tv"}]` |
| `scan_interval_minutes` | `360` | Scheduled rescan period; `0` disables |
| `scan_concurrency` | `3` | Bounded ingest/probe workers |
| `near_span_tokens` | `30` | Unquoted words must occur within this many tokens |
| `max_query_tokens` | `30` | Longest query span passage construction guarantees; longer queries are rejected |
| `passage_max_tokens` | `60` | Largest normalized token count of a searchable passage |
| `max_gap_ms` | `3000` | Longest subtitle-timing gap a match may bridge |
| `extraction_timeout_seconds` | `600` | Deadline for one subtitle extraction pass |
| `cache_max_bytes` | `21474836480` | Playback cache budget (LRU eviction) |
| `ocr_enabled` | `false` | OCR of image subtitles (PGS/VobSub) via the Python worker |
| `ocr_python_path` | `uv` | Runtime launcher (`uv` provisions Python + Pillow; or `python3`) |
| `ocr_python_args` | `["run"]` | Args inserted between launcher and worker script |
| `ocr_worker_path` | `worker/ocr/worker.py` | Worker script location |
| `ocr_engine` | `tesseract` | OCR engine the worker drives |
| `ocr_timeout_seconds` | `1800` | Deadline for decoding + OCR of one subtitle track |

Environment overrides for deployment: `CLIPSMASH_ADDR`, `CLIPSMASH_DATA_DIR`,
`CLIPSMASH_DB_PATH`, `CLIPSMASH_FFMPEG`, `CLIPSMASH_FFPROBE`,
`CLIPSMASH_SCAN_INTERVAL_MINUTES`, `CLIPSMASH_ROOTS`
(`movie:/path,tv:/path`).

## Use

- `serve` — start the web application (also runs the scheduler).
- `scan` — run one inventory scan and exit (useful for cron/ops).
- `search "phrase"` — run a search against the local database and print
  results (debugging aid).
- `version` — print build information.

Browser profile notes: the player asks the server for a delivery plan using a
conservative `chromium` or `safari` profile; unsupported video codecs are
reported explicitly and never transcoded.

## Search semantics

- Text is normalized to lowercase tokens with accents folded and punctuation
  as separators (so `don't` matches `don t`). Original cue text is preserved
  separately and shown in results and the player.
- Unquoted words must all occur within `near_span_tokens` (default 30) of each
  other, in any order.
- Quoted text is an exact token phrase in order, and may span adjacent cues.
  Phrases use the supported query span rather than the unquoted near limit.
- Matches never bridge a subtitle-timing gap larger than `max_gap_ms`
  (default 3000 ms).
- Each searchable source is indexed as overlapping token windows of at most
  `passage_max_tokens` (60) tokens. Windows overlap by `max_query_tokens` - 1
  tokens, so any supported query is contained whole in at least one passage
  even across a cue boundary or many short cues. `max_query_tokens` (30)
  bounds the supported span; longer queries are rejected explicitly instead
  of silently missing. Raise `max_query_tokens` (and reindex) only if you need
  longer phrases.
- Unselected subtitle tracks are indexed for instant override but are never
  searchable; the selected source is applied before the FTS candidate cap, so
  an unselected track cannot crowd out a selected match.
- Verification returns every distinct occurrence in a passage and collapses
  only overlapping ones, so an earlier hit is not hidden by a later, tighter
  one. Alternate files are separate sources and are never collapsed together.
- FTS5 is only a candidate retriever; phrase order, proximity, temporal gaps,
  and cue mapping are verified in Go and covered by tests.

## Image subtitle OCR (PGS/VobSub)

Image-only subtitle tracks (Blu-ray PGS, DVD VobSub) can be made searchable
through a Python worker that decodes subtitle events to images and recognizes
their text with Tesseract. It is off by default; enable it in the config:

```json
{
  "ocr_enabled": true,
  "ocr_python_path": "uv",
  "ocr_python_args": ["run"],
  "ocr_worker_path": "worker/ocr/worker.py",
  "ocr_engine": "tesseract",
  "ocr_timeout_seconds": 1800
}
```

Requirements: Python is managed with [uv](https://docs.astral.sh/uv/) — with
`uv` on `PATH` no manual Python/Pillow install is needed (the worker carries
inline script metadata, so `uv run worker.py ...` provisions Python and Pillow
automatically on first run). The `tesseract` binary with English traineddata
must still be on `PATH` for the server user. To use a plain interpreter
instead, set `ocr_python_path: "python3"` and `ocr_python_args: []` and
install Pillow yourself (`python3 -m pip install pillow`).

How it works:

- Ingestion discovers image subtitle streams and stages each track as a raw
  bitmap stream (FFmpeg `-f sup` for PGS, `-f mpeg` for VobSub) under
  `data_dir/tmp`, together with a JSON job manifest.
- The worker (`worker/ocr/worker.py`) decodes subtitle events while preserving
  their display intervals, composites and crops each event to an image, and
  recognizes the text with the configured engine. It emits a result JSON
  (`{language, segments: [{start_ms, end_ms, text}]}` plus engine metadata);
  it never touches the database. Go remains the sole catalog writer.
- Recognition runs per track (not per cue); timestamps come from ffprobe
  packet PTS (VobSub) or stream PTS (PGS), so cues map onto the media
  timeline. Engine identity participates in the processing identity, so
  switching engines rebuilds affected indexes on the next scan.
- When the worker or Python is unavailable, image-only files keep the
  `image_only` coverage state instead of failing; with OCR on, the best
  English/undetermined image track is selected like any text track and its
  recognized text is searchable (labelled as OCR, not verified transcription).
- OCR quality depends on the video: low-resolution DVD bitmaps and italics
  produce more errors than Blu-ray. Text is indexed as recognized wording,
  same normalization as text subtitles.

`go test ./...` skips OCR paths when Python is absent; the worker's own
decoder tests run with `python3 worker/ocr/test_worker.py`.

## Deployment on an always-on host

The application is a single statically linked Go binary plus FFmpeg. Media
roots can be Samba mounts; the data directory must be local disk. A minimal
systemd unit:

```ini
[Unit]
Description=clipsmash
After=network-online.target mnt-truenas.mount

[Service]
User=clipsmash
WorkingDirectory=/srv/clipsmash
ExecStart=/srv/clipsmash/clipsmash serve -config /srv/clipsmash/config.json
Restart=on-failure
Environment=CGO_ENABLED=0

[Install]
WantedBy=multi-user.target
```

Reach it over a private VPN (WireGuard/Tailscale); binding to a
VPN interface address instead of `:8737` is recommended. There is no
application login because v1 assumes one person on a trusted network.

## iPhone/iPad verification procedure

Desktop Chromium and generated-media playback are covered by automated tests.
iOS/iPadOS cannot be driven from this development host, so verify manually on
a device that can reach the server over the VPN:

1. Open `http://<host>:8737/` in Safari, search a phrase, and tap a result.
2. Confirm the player starts roughly two seconds before the match and that
   the passage panel shows the same wording.
3. Exercise play/pause, volume, fullscreen, and scrubbing backward/forward.
4. Open a file whose result shows a `remux` delivery plan and confirm the
   preparation progress appears, then playback starts.
5. Open a file reported as `unsupported` and confirm the explicit unsupported
   message appears (not a stalled player) while search still works.

Record the device, OS version, and outcomes in `IMPLEMENTATION.md`.

## Known limitations (v1)

- Only English/undetermined text subtitles are indexed by default; non-English
  tracks are catalogued but not searchable. Image subtitles (PGS/VobSub) are
  catalogued as `image_only`; with `ocr_enabled` and a working Python worker
  they become searchable (see the OCR section), with recognition accuracy
  limited by source resolution and styling.
- Video is never re-encoded. Codecs outside the browser profile allowlist are
  reported unsupported. WebM (VP8/VP9/AV1 with Opus/Vorbis) is served directly
  to Chromium; Safari cannot take VP8 and WebM is not remuxed.
- First playback of a non-direct file waits for a full-file remux into the
  local LRU cache; warm plays are immediate. An artifact larger than
  `cache_max_bytes` fails with an explicit reason instead of being evicted
  immediately.
- FTS candidate retrieval is capped (default 5000 passages) for very common
  queries; use more specific terms.
- The supported query span is `max_query_tokens` (default 30); longer queries
  fail explicitly. Passage windows are larger (`passage_max_tokens`, 60) and
  the reindex cost grows as the query span approaches the passage budget.

