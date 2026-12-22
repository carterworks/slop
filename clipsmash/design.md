# Clipsmash design

Status: agreed initial design; v1 implemented and under review. See
`IMPLEMENTATION.md` for current status, verified evidence, and limitations.

## Implementer workflow

This document is the implementation brief. The product decisions below are agreed; resolve the remaining engineering choices through small experiments and record the outcomes. Work through the full v1 validation criteria rather than stopping at a scaffold or a successful first demo.

### Start and maintain continuity

1. Read this design, applicable repository instructions, and any existing implementation progress notes. Inspect the working tree and recent commits before editing; preserve unrelated work.
2. If the project is still outside version control, initialize Git in the project directory and make a baseline commit containing the design and project setup. Keep media, databases, caches, generated transcripts, credentials, and downloaded models outside version control.
3. Create `IMPLEMENTATION.md` as a concise, durable work log. Track the current milestone, completed acceptance checks, consequential engineering decisions and rationale, blockers, and the exact next action. Store reproducible build/run/test commands in the README or project scripts and reference them from the log.
4. Recheck the actual environment and tool capabilities before relying on them. The collection sample and host inspection are historical observations, not deployment guarantees. Temporary sampling artifacts may no longer exist.

Update the work log at milestone boundaries, before a context handoff, and before stopping. A fresh implementer should be able to resume from the repository without reconstructing the conversation. Distinguish implemented, verified, and still planned behavior.

### Build in end-to-end increments

Use small vertical slices that produce observable behavior:

1. **First search:** load a small text-subtitle fixture into SQLite, search a phrase across cues, and render a timestamped result. Completion: the known match appears once at the correct time.
2. **Real ingestion:** inspect a representative embedded track and sidecar, select and parse them, and index them through persistent jobs. Completion: restart and repeat ingestion without duplicate or partially replaced results.
3. **Playback:** connect a result to original-video playback, then exercise seeking, remux/audio conversion, and unsupported-video reporting. Completion: record actual outcomes on the target browser families.
4. **Library operation:** add scheduled/manual scans, overrides, coverage and error visibility, bounded processing, and outage recovery. Completion: exercise the relevant failure and restart cases.
5. **Release verification:** run the full validation criteria below, document startup and operation, and record remaining limitations with evidence.

Probe browser delivery risks early with a small representative set, even while ingestion work continues. Keep these probes bounded and use their results to choose an implementation; promote only the necessary code into the application.

### Commit early, commit often

- Commit after each coherent, verified increment: a working slice, a regression fix, or a resolved engineering decision. Keep commits small enough to review and revert independently.
- Review the diff and run the checks appropriate to the change before committing. Commit messages should explain the behavior added or decision made, including important tradeoffs.
- Keep ordinary checkpoints buildable. If interruption requires preserving incomplete work, label it explicitly and record failing checks and the next repair step in `IMPLEMENTATION.md`.
- Preserve history and unrelated user changes. Local commits are implementation checkpoints; publishing a repository or pushing changes is a separate action.

### Verification and failure handling

- Test behavior at consequential boundaries: subtitle parsing and timestamps, cross-cue matching, passage deduplication, atomic reindexing, job recovery, and unavailable-share handling. Prefer small deterministic fixtures and integration tests over mocks that merely reproduce the implementation.
- Use generated media for repeatable playback/processing tests where practical. Keep large real-media samples external and identify them in local verification notes rather than committing them.
- Exercise real FFprobe/FFmpeg invocations and browser playback. A successful subprocess exit or HTTP response does not prove that seeking, audio, and timeline offsets work.
- Establish formatting, build, test, static-analysis, and relevant race-detection commands in the repository. Run targeted checks while iterating and the full applicable suite at milestones. Repeat broader checks when changes or unresolved failures justify it.
- Give subprocesses cancellation, appropriate deadlines, bounded concurrency, captured diagnostics, and cleanup on failure or shutdown. Use argument arrays rather than shell interpolation for media paths. Bound generated output and cache growth.
- On failure, retain a reproducible input or command, isolate the cause, and add regression coverage when the failure concerns durable behavior. Keep actionable errors visible to the user and in job diagnostics.
- Report which devices and behaviors were actually tested. If iPhone/iPad testing is unavailable, mark it unverified and provide a concrete manual procedure; do not infer compatibility from desktop Chromium alone.

### Autonomy, decisions, and stopping conditions

Resolve reversible engineering choices independently within this design. Record consequential choices with rationale and verification evidence rather than repeatedly reopening agreed product decisions. Consult current primary documentation for unfamiliar APIs and version-sensitive behavior; pin dependencies and models when introduced.

When blocked, record the blocker and continue independent milestones. Ask the user when a resolution would change agreed scope, require paid services or credentials, or needs access only they can provide. A difficult playback file is handled by the agreed compatibility policy, not by silently expanding v1 into video transcoding.

Before ending a session, update `IMPLEMENTATION.md`, review and commit the appropriate changes, and state what works, what was tested, what remains, and the next executable step. Declare v1 complete only when the validation criteria are accounted for; explicitly identify any blocked or unverified criterion.

## Purpose

Clipsmash is a personal application for searching dialogue in a local media collection and watching the matching moment. It provides a local experience similar to the quote-search portion of clip.cafe or getyarn.io.

The first version indexes existing English text subtitles. A search returns matching passages with context and timestamps. Selecting a result starts the source video shortly before the match and continues playback, with basic seeking.

Search coverage and playback compatibility are independent: a file can be searchable even when the current browser cannot play its video.

## Environment and observed collection

Original media lives on a networked Samba share:

```text
/mnt/truenas/media/movies
/mnt/truenas/media/tvshows
/mnt/truenas/media/music
```

A filename inventory and media-header sample on 2026-09-13 found:

| Collection | Inventory | Subtitle sidecars |
| --- | --- | --- |
| Movies | 565 recognized video files across 534 folders, plus one ISO | 11 SRT files |
| TV | 1,339 recognized video files across 30 show folders | 907 SRT files and one ASS file |
| Music | Approximately 14,600 audio files | No LRC files found; one `.lyrics` file |

These are file counts, not deduplicated works or episodes. The collection includes bonus material, Plex optimized copies, and files containing multiple TV episodes.

The sample inspected 40 movie files, 57 TV files across all 30 show folders, and 12 music tracks:

| Embedded subtitle status | Movie sample | TV sample |
| --- | --- | --- |
| Text available | 3 | 32 |
| Image subtitles only | 15 | 6 |
| No embedded subtitles | 22 | 19 |

Every sampled file with embedded text subtitles had an English text track. All 15 image-only movie samples had an English image track. Matching English sidecars raised the TV sample's identifiable text-source coverage to 34 of 57 files.

External subtitle counts do not imply equivalent episode coverage: 881 of the 908 TV sidecars belonged to Bridgerton, primarily language variants. Sampling favored breadth across folders and shows, rather than weighting by file count. Header inspection did not validate subtitle completeness, wording, or synchronization.

The raw sampling results were saved to `/tmp/opencode/clipsmash-media-sample.json`; this temporary artifact is not a required application input.

## Scope

### V1 requirements

- Index existing embedded and sidecar English text subtitles for movies and TV.
- Include extras and alternate video versions as separate searchable sources.
- Include English translations, identify the selected audio language where known, and present matches as subtitle wording rather than verified spoken quotes.
- Automatically select one preferred full-dialogue English subtitle track per file, with a manual override.
- Search individual words, nearby words, and exact token phrases spanning adjacent subtitle cues.
- Display matching passages with title, episode information where available, timestamp, highlighted text, and surrounding dialogue.
- Start playback two seconds before the match, bounded by the start of the file, then continue watching.
- Provide play/pause, volume where supported, fullscreen, and arbitrary seeking.
- Support desktop Chromium and iPhone/iPad browsers.
- Show subtitle text beside the player; an overlaid caption track is not required.
- Run scheduled, resumable ingestion and expose coverage and failures in the UI.
- Support personal remote access through a private VPN.

### Deferred capabilities

- Downloading subtitles from external providers.
- OCR of DVD VobSub and Blu-ray PGS subtitles.
- ASR, including Parakeet, for missing or inadequate subtitles.
- Speaker diarization or character identification.
- Music and sung-lyrics search.
- Fuzzy remembered-quote search and semantic scene search.
- Clip export, clip-boundary editing, and compilation assembly.
- Video transcoding and advance generation of compatible video derivatives.
- Saved watch progress, automatic next-episode playback, and a full media-player track-selection UI.
- Public access, application accounts, and multi-user features.

## Architecture

Use a Go monolith: one application owns HTTP, the catalog, search, ingestion state, and processing orchestration. External tools run as managed subprocesses. A monolith does not require a single executable, a single process, or a single container.

```text
Browser over LAN / private VPN
              |
        Go application
        |     |      |
        |     |      +-- Media delivery / playback sessions
        |     |            +-- FFmpeg: remux and audio conversion
        |     |
        |     +-- Inventory and resumable ingestion jobs
        |           +-- FFprobe: media and stream inspection
        |           +-- Text subtitle extraction / parsing
        |
        +-- Local SQLite: catalog, cues, FTS5, jobs
        +-- Local application-owned files and caches
        +-- Read-only original media on Samba

Future processing adapters:
  Subtitle images -> OCR -> timestamped text
  Audio -> Python / ASR -> timestamped text
```

### Stack

| Responsibility | Choice |
| --- | --- |
| Application and HTTP server | Go |
| Metadata, subtitle cues, search, persistent job state | SQLite with FTS5 |
| Media inspection and processing | FFprobe and FFmpeg subprocesses |
| UI | Go-rendered HTML with a small JavaScript layer |
| Browser streaming integration | Add a playback library if the selected delivery format requires it |
| Future ML processing | Python where the chosen OCR/ASR libraries benefit from it |

Python is not a v1 runtime requirement. Tesseract can be invoked directly as a native command-line tool; choosing it would not itself require Python. PaddleOCR and NeMo/Parakeet are candidates for later processing adapters, not settled dependencies.

### Ownership boundaries

- Go is the sole owner of application database writes and migrations.
- Media-processing tools consume inputs and produce artifacts or structured results.
- HTTP requests do not perform bulk ingestion inline.
- Persistent job state lives in SQLite; scheduling runs in the Go application.
- Original media is read-only. Extracted subtitles, transcripts, processing metadata, and playback artifacts belong in application-owned storage.
- The live SQLite database resides on a local filesystem, not the Samba mount.

## Catalog and subtitle data

The storage design must retain these concepts, without requiring a particular SQL schema yet:

- **Media file:** a specific path/version, associated display metadata, duration, inspected streams, and availability state.
- **Subtitle source:** an embedded stream or sidecar associated with a media file, including format, language, title, disposition flags, and provenance.
- **Selected subtitle source:** the preferred source used for that file's searchable text, plus any user override.
- **Cue:** original text, stable order within the source, and start/end timestamps relative to the media timeline.
- **Search passage:** derived text spanning adjacent cues, with enough mapping information to recover the contributing cues and timestamps.
- **Job:** persistent processing state, input identity/version, errors, and the resulting artifacts.

Alternate versions remain separate sources. Results must retain enough source identification to distinguish them. Multi-episode files remain valid media files; metadata handling must not assume one file always equals one episode.

Preserve original subtitle text separately from any normalized search representation. Timing belongs to a particular media file and subtitle source; it must not be reused across editions merely because their titles match.

### Subtitle selection

Automatically prefer a full non-commentary English dialogue track. Use SDH when needed. Forced-only subtitles are not equivalent to a full-dialogue track. Allow the user to override the automatic choice.

Metadata is evidence, not proof of completeness or correspondence to an audio track. English subtitles may translate non-English dialogue or differ from an English dub. Label known audio language and avoid promising an exact spoken-word transcription.

Exact tie-breaking between otherwise suitable embedded and sidecar sources remains an implementation detail. Selection must be deterministic and explainable in the UI.

## Search behavior

SQLite FTS5 provides the lexical index. Application logic maps matches back to media timestamps and handles passage boundaries and duplicate overlapping hits.

### Query semantics

- A single word searches indexed subtitle wording.
- Multiple unquoted words must occur near one another, in any order, within an initial 30-token span.
- Quoted input requests an exact token phrase in order, rather than byte-for-byte punctuation matching.
- Matches may cross adjacent subtitle cues.
- Matches must not bridge long gaps in subtitle timing.
- English translations are searchable; matching does not imply the English words are spoken in the audio.

The nearby-word span and temporal-gap policy should be configurable. The precise long-gap threshold and token-normalization rules must be defined and tested during implementation.

### Cross-cue matching

Do not index isolated cues as the only searchable unit. For example:

```text
00:12:03  I have a bad
00:12:05  feeling about this.
```

The complete phrase must be discoverable. Preserve original cues and derive searchable passages that cover adjacent cues. Overlapping passage indexing is a candidate implementation, provided it preserves cue mapping and avoids boundary-related missed matches within the supported query span.

The final passage construction strategy and any query-length limit must be explicit before implementation is considered complete. FTS token proximity alone is insufficient to enforce media-time gaps.

### Results

Use a passage list containing:

- Movie or show title and episode information where available.
- Source/version identification when needed to distinguish files.
- Match timestamp.
- Highlighted subtitle wording and surrounding dialogue.
- Subtitle/audio language information where known.
- Playback availability or an explicit unsupported status.

Collapse duplicate overlapping hits from the same selected subtitle source. Do not collapse alternate media versions into a single source. Ranking details are an implementation choice; stable, useful results matter more than elaborate ranking in v1.

## Playback

### Quality contract

Preserve the original compressed video stream. Container remuxing and audio conversion for browser compatibility are allowed. Video re-encoding is outside v1.

Playback follows this policy:

1. Serve browser-compatible original media directly when practical.
2. Remux the original video into a suitable delivery format and convert audio when necessary and supported.
3. If the browser cannot decode the original video, show an unsupported-playback status while retaining searchable text and timestamps.

Compatibility is browser/device-specific. The same file may play on one target and be unsupported on another. Container extension alone does not establish compatibility.

### Player behavior

- Begin approximately two seconds before the matched passage, clamped to zero.
- Continue through the file rather than stopping at a short clip boundary.
- Support basic playback controls and seeking anywhere in the file.
- Display the matching subtitle passage beside the player.
- Do not require saved watch progress or next-episode behavior.

Preserving compressed video introduces keyframe constraints. The delivery implementation must handle seeking from an earlier decodable point and present the intended timeline position without promising frame-accurate stream-copy cuts.

### Delivery and resource use

Prepare playback on demand. A few seconds of startup latency is acceptable as a target, not a guarantee for every source and host. Show preparation progress or a clear failure rather than leaving the player stalled.

Full-video continuation requires seekable delivery, not just short-clip generation. The choice of streaming format, browser integration, remux-session lifecycle, and artifact eviction policy remains to be validated on desktop Chromium and iPhone/iPad.

Keep playback-derived data local and bound its resource use. Prioritize interactive playback over bulk ingestion. Unsupported video must not silently trigger a video transcode.

## Ingestion and operations

### Scanning

- Scan on a six-hour schedule, with a manual rescan action.
- Make media roots and application-data locations configurable.
- Discover source files, streams, and relevant sidecars.
- Reprocess changed inputs without needlessly rebuilding unchanged results.
- Preserve catalog entries when the network share is temporarily unavailable.
- Distinguish an unavailable scan root from a confirmed file removal before changing catalog availability.
- Show searchable coverage, missing text, processing state, and failures.

Image-only subtitles and missing subtitles are coverage states in v1, not reasons to invoke unimplemented OCR or ASR workflows.

### Jobs

Use a persistent SQLite jobs table and an in-process Go scheduler. Jobs must survive application restarts and support safe retries. Record input identity and processing version so stale results can be recognized.

Bound concurrency for NAS reads and media processing. Repeated processing must not create duplicate catalog or cue records. Commit a replacement subtitle index coherently so searches do not observe a partially replaced track.

Detailed change detection, retry limits, confirmed-removal handling, and cache budgets are implementation policies to resolve explicitly.

### Access and deployment

The application serves one person over a LAN/private VPN. Application accounts and a public endpoint are outside v1.

Develop on the current machine, but keep deployment portable to an always-on host. No container requirement or specific service manager has been selected. Go, FFmpeg/FFprobe, and an FTS5-enabled SQLite integration are the initial runtime/build requirements.

The candidate development host inspection reported an AMD GPU. Future Parakeet deployment must not assume a CUDA-capable local host; actual ASR hardware and runtime support will be evaluated separately.

## Future text acquisition

All future acquisition methods should produce timestamped text associated with a specific media file and source.

### OCR

Decode PGS/VobSub subtitle events into images while preserving display intervals. Handle compositing, transparency, cropping, and contrast before recognition. This is separate from detecting text in full video frames.

Benchmark Tesseract and a modern alternative such as PaddleOCR on manually checked cues from the collection. Include low-resolution DVD text, Blu-ray text, italics, multiple speakers, and punctuation. Choose based on quote-search accuracy, throughput, and deployment complexity rather than general document-OCR rankings.

### Downloaded subtitles

Match against the actual file/release where possible. Preserve source and timing corrections. Title identity alone is insufficient: offsets, drift, and different edits can make otherwise correct subtitles unsuitable for playback timestamps.

### ASR

Parakeet is a candidate for timestamped speech recognition. Diarization is not necessary for phrase search and should not be coupled to the initial transcription workflow.

A future Python worker can consume a job manifest and staged inputs, then emit timestamped text, processing metadata, and progress events. Batch at least a track/file rather than starting a model for every cue. Go remains the database writer.

An illustrative result shape is:

```json
{
  "language": "en",
  "segments": [
    {
      "start_ms": 12030,
      "end_ms": 14500,
      "text": "I have a bad feeling about this."
    }
  ]
}
```

Word timings and engine/model metadata can extend this contract. Benchmark real collection audio before choosing local or remote execution. Remote workers can later consume staged audio and return the same artifacts; they do not need direct access to SQLite or the Samba share.

## Validation criteria

V1 is ready when the agreed experience works end to end on a representative text-subtitle subset:

- Embedded and sidecar English subtitles are discovered and indexed with inspectable source selection.
- A known phrase spanning adjacent cues returns the correct passage and media timestamp.
- Nearby-word matching respects its token span and temporal-gap policy.
- Overlapping passages do not duplicate the same hit; alternate files remain distinguishable.
- Search results disclose subtitle wording and known language information without claiming verified audio transcription.
- Compatible files start near a match, continue playing, and support seeking on both target browser families.
- Remux/audio-conversion paths preserve the original video; incompatible video is explicitly unsupported.
- Scheduled and manual rescans are resumable, respond to changed inputs, and preserve the catalog during share outages.
- The UI exposes coverage and processing failures.
- Media remains read-only, and the database and derived files remain in configured local storage.

## Remaining implementation decisions

The product scope is agreed. These engineering choices remain open:

- Go SQLite driver, FTS5 build configuration, and migration approach.
- Subtitle parsing/extraction and timeline normalization details.
- Search passage construction, token normalization, long-gap threshold, and supported query limits.
- Automatic subtitle-source and playback-audio tie-breaking.
- Seekable original-video delivery strategy and browser capability handling.
- Local cache limits, cleanup, job concurrency, and retry policies.
- File identity/change detection, confirmed-removal handling, and metadata extraction.
- Packaging and service lifecycle for the eventual deployment host.

Resolve these within the agreed scope. OCR, ASR, video transcoding, and a richer player are separate expansions rather than prerequisites for v1.
