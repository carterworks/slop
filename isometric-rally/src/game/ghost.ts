/**
 * PB ghost, data half. The recorder samples the car pose onto a fixed 20 Hz
 * grid, so slot k is race time k/20 and playback is a lerp by race time with no
 * stored timestamps. Neither `sample` nor `sampleInto` allocates: the ghost can
 * be sampled inside the physics loop as well as the render loop.
 *
 * Recording is explicit (`start` on GO, `save` only on a new PB); loading is
 * best-effort, and a blocked or corrupt store only ever means "no ghost".
 * `prepare` measures the tape's lap progress once, during the countdown, so the
 * live gap to the PB is a binary search instead of per-frame work.
 */

import type { TrackQuery } from '../core/types';

export const GHOST_HZ = 20;
export const GHOST_MAX_SECONDS = 240;
export const GHOST_CAPACITY = GHOST_HZ * GHOST_MAX_SECONDS;
/** Floats per sample: x, y, z, heading, bodyYaw. */
export const GHOST_STRIDE = 5;
export const GHOST_KEY_PREFIX = 'isometric-rally:ghost:';

const VERSION = 1;
/** A 60 Hz frame lands a hair under a 20 Hz boundary, and that slot must still be taken. */
const SLOT_EPSILON = 1e-6;
const TAU = Math.PI * 2;
const B64_CHUNK = 0x2000;
const FLOATS_PER_SAMPLE_BYTES = GHOST_STRIDE * 4;

/** Car pose at one ghost sample; `load(...).sampleInto` writes into a caller-owned one. */
export interface GhostSample {
  x: number;
  y: number;
  z: number;
  /** Velocity yaw; forward = (sin(heading), 0, cos(heading)). */
  heading: number;
  /** heading + drift angle. */
  bodyYaw: number;
}

/** Same shape as the race store: a blocked or throwing store is not an error. */
export interface GhostStorage {
  get(key: string): string | null;
  /** May throw when the store is full or blocked; `save` reports that as a refusal. */
  set(key: string, value: string): void;
}

/** The slice of `Track` the gap maths needs, so the ghost stays free of world code. */
export interface GhostTrack {
  readonly length: number;
  nearestInto(x: number, z: number, out: TrackQuery): TrackQuery;
}

export interface GhostRecorder {
  readonly recording: boolean;
  /** Grid slots filled so far; `save` writes exactly these. */
  readonly count: number;
  /** Begins a run; discards anything recorded before. */
  start(): void;
  /**
   * Offer the pose from this frame; the recorder keeps the first frame at or
   * after each 20 Hz slot. `raceTime` is seconds since GO.
   */
  sample(raceTime: number, x: number, y: number, z: number, heading: number, bodyYaw: number): void;
  /** Writes the run to `ghostKey(mapId)`. False when empty or the store refused it. */
  save(mapId: string): boolean;
}

export interface GhostPlayer {
  readonly exists: boolean;
  /** Race time of the saved PB; playback is over after it. 0 without a ghost. */
  readonly time: number;
  /**
   * Measures every sample's lap progress against `track` (one nearest pass), so
   * `gapAt` can answer. Call during the countdown, never mid-race.
   */
  prepare(track: GhostTrack): boolean;
  /**
   * Player time minus the ghost's time at the same lap progress, in seconds:
   * negative when the player is ahead. Null without a prepared tape, off the
   * measured lap, or for a non-finite argument.
   */
  gapAt(progressMetres: number, raceTime: number): number | null;
  /** Writes the pose at `raceTime` into `out`; false when no ghost or past the end. */
  sampleInto(raceTime: number, out: GhostSample): boolean;
}

export interface Ghost {
  readonly recorder: GhostRecorder;
  /** Reads the map's current PB ghost; missing or corrupt data yields an empty player. */
  load(mapId: string): GhostPlayer;
}

export function ghostKey(mapId: string): string {
  return GHOST_KEY_PREFIX + mapId;
}

/** The whole tape, passed to the hot-path functions so they stay free functions. */
interface GhostTape {
  data: Float32Array;
  count: number;
  /** Latest race time sampled, in seconds. */
  last: number;
  recording: boolean;
}

interface DecodedTape {
  data: Float32Array;
  count: number;
  time: number;
  /** Arc length of each sample, monotonic along the lap; null until `prepare`. */
  progress: Float32Array | null;
  lapLength: number;
}

function writeSlot(
  data: Float32Array,
  slot: number,
  x: number,
  y: number,
  z: number,
  heading: number,
  bodyYaw: number,
): void {
  const o = slot * GHOST_STRIDE;
  data[o] = x;
  data[o + 1] = y;
  data[o + 2] = z;
  data[o + 3] = heading;
  data[o + 4] = bodyYaw;
}

function sampleAt(
  tape: GhostTape,
  raceTime: number,
  x: number,
  y: number,
  z: number,
  heading: number,
  bodyYaw: number,
): void {
  if (!tape.recording || !Number.isFinite(raceTime) || raceTime < 0) return;
  if (raceTime > tape.last) tape.last = raceTime;
  const due = Math.floor(raceTime * GHOST_HZ + SLOT_EPSILON);
  if (due < tape.count) return;
  // A frame slower than 20 Hz repeats the pose across the slots it skipped; the
  // hold is what keeps slot k equal to race time k/20 for playback.
  const upto = Math.min(due + 1, GHOST_CAPACITY);
  for (let slot = tape.count; slot < upto; slot++) writeSlot(tape.data, slot, x, y, z, heading, bodyYaw);
  tape.count = upto;
}

function lerpAngle(a: number, b: number, f: number): number {
  // Shortest arc, so a heading crossing ±π turns 0.1 rad instead of 6.2.
  const delta = (((b - a + Math.PI) % TAU) + TAU) % TAU - Math.PI;
  return a + delta * f;
}

function ghostSampleInto(
  data: Float32Array,
  count: number,
  time: number,
  raceTime: number,
  out: GhostSample,
): boolean {
  if (count === 0 || !(raceTime >= 0) || raceTime > time) return false;
  const last = count - 1;
  let pos = raceTime * GHOST_HZ;
  if (pos > last) pos = last;
  const i0 = Math.floor(pos);
  const i1 = i0 < last ? i0 + 1 : last;
  const f = i0 < last ? pos - i0 : 0;
  const a = i0 * GHOST_STRIDE;
  const b = i1 * GHOST_STRIDE;
  out.x = data[a] + (data[b] - data[a]) * f;
  out.y = data[a + 1] + (data[b + 1] - data[a + 1]) * f;
  out.z = data[a + 2] + (data[b + 2] - data[a + 2]) * f;
  out.heading = lerpAngle(data[a + 3], data[b + 3], f);
  out.bodyYaw = lerpAngle(data[a + 4], data[b + 4], f);
  return true;
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += B64_CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + B64_CHUNK));
  }
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array | null {
  let binary: string;
  try {
    binary = atob(text);
  } catch {
    return null;
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function decodeTape(raw: string | null): DecodedTape | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const record = parsed as { v?: unknown; time?: unknown; data?: unknown };
  if (record.v !== VERSION || typeof record.time !== 'number' || typeof record.data !== 'string') return null;
  if (!Number.isFinite(record.time) || record.time <= 0) return null;
  const bytes = fromBase64(record.data);
  if (!bytes || bytes.length === 0 || bytes.length % FLOATS_PER_SAMPLE_BYTES !== 0) return null;
  const count = bytes.length / FLOATS_PER_SAMPLE_BYTES;
  if (count > GHOST_CAPACITY) return null;
  const data = new Float32Array(bytes.buffer, bytes.byteOffset, count * GHOST_STRIDE);
  // A tampered or bit-rotted payload must not put a NaN car on the track.
  for (let i = 0; i < data.length; i++) if (!Number.isFinite(data[i])) return null;
  return {
    data,
    count,
    time: Math.min(record.time, GHOST_MAX_SECONDS),
    progress: null,
    lapLength: 0,
  };
}

/**
 * Turns the tape's poses into lap progress. `nearest` wraps at the line, so a
 * lap is stitched back into one monotonic run here; the recorder can also wobble
 * backwards, and a decreasing progress would break the gap search.
 */
function buildProgress(tape: DecodedTape, track: GhostTrack): Float32Array {
  const progress = tape.progress ?? new Float32Array(tape.count);
  const lap = track.length;
  const half = lap / 2;
  const query: TrackQuery = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };
  let prev = 0;
  for (let k = 0; k < tape.count; k++) {
    const o = k * GHOST_STRIDE;
    let s = track.nearestInto(tape.data[o], tape.data[o + 2], query).s;
    if (k === 0) {
      prev = s;
    } else {
      if (s < prev - half) s += lap;
      if (s < prev) s = prev;
      prev = s;
    }
    progress[k] = s;
  }
  tape.progress = progress;
  tape.lapLength = lap;
  return progress;
}

/** Player time minus the ghost's time at `progressMetres`; allocation-free. */
function gapFromProgress(
  progress: Float32Array,
  lapLength: number,
  progressMetres: number,
  raceTime: number,
): number | null {
  const count = progress.length;
  if (count < 2 || !(lapLength > 0)) return null;
  if (!Number.isFinite(progressMetres) || !Number.isFinite(raceTime)) return null;
  const first = progress[0];
  const last = progress[count - 1];
  let p = progressMetres;
  if (p < first || p > last) {
    // A run that straddles the line: the car's s has already wrapped to ~0.
    const ahead = p + lapLength;
    const behind = p - lapLength;
    if (ahead >= first && ahead <= last) p = ahead;
    else if (behind >= first && behind <= last) p = behind;
    else return null;
  }
  // Last sample at or before p; the tape's progress is monotonic by construction.
  let lo = 0;
  let hi = count - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (progress[mid] <= p) lo = mid;
    else hi = mid - 1;
  }
  let ghostTime = lo / GHOST_HZ;
  if (lo < count - 1) {
    const span = progress[lo + 1] - progress[lo];
    if (span > 0) ghostTime = (lo + (p - progress[lo]) / span) / GHOST_HZ;
  }
  return raceTime - ghostTime;
}

const NO_GHOST: GhostPlayer = {
  exists: false,
  time: 0,
  prepare: () => false,
  gapAt: () => null,
  sampleInto: () => false,
};

function loadPlayer(storage: GhostStorage, mapId: string): GhostPlayer {
  let raw: string | null;
  try {
    raw = storage.get(ghostKey(mapId));
  } catch {
    return NO_GHOST;
  }
  const tape = decodeTape(raw);
  if (!tape) return NO_GHOST;
  return {
    exists: true,
    time: tape.time,
    prepare(track) {
      if (tape.count < 2 || !(track.length > 0)) return false;
      buildProgress(tape, track);
      return true;
    },
    gapAt(progressMetres, raceTime) {
      const progress = tape.progress;
      if (!progress) return null;
      return gapFromProgress(progress, tape.lapLength, progressMetres, raceTime);
    },
    sampleInto(raceTime, out) {
      return ghostSampleInto(tape.data, tape.count, tape.time, raceTime, out);
    },
  };
}

/** `localStorage` where the page allows it; a blocked or missing store just means no ghost. */
function browserStorage(): GhostStorage {
  return {
    get(key) {
      try {
        return typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    set(key, value) {
      // Swallowing the error here would let `save` claim a PB the store refused
      // (a full quota); `save` is the one place that reports it.
      if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
    },
  };
}

export function createGhost(storage?: GhostStorage): Ghost {
  const store = storage ?? browserStorage();
  const tape: GhostTape = {
    data: new Float32Array(GHOST_CAPACITY * GHOST_STRIDE),
    count: 0,
    last: 0,
    recording: false,
  };

  const recorder: GhostRecorder = {
    get recording() {
      return tape.recording;
    },
    get count() {
      return tape.count;
    },
    start() {
      tape.count = 0;
      tape.last = 0;
      tape.recording = true;
    },
    sample(raceTime, x, y, z, heading, bodyYaw) {
      sampleAt(tape, raceTime, x, y, z, heading, bodyYaw);
    },
    save(mapId) {
      // One sample is not a ghost: it has no span to play back.
      if (tape.count < 2) return false;
      const end = Math.min(GHOST_MAX_SECONDS, Math.max(tape.last, (tape.count - 1) / GHOST_HZ));
      const bytes = new Uint8Array(tape.data.buffer, tape.data.byteOffset, tape.count * FLOATS_PER_SAMPLE_BYTES);
      const payload = JSON.stringify({ v: VERSION, time: end, data: toBase64(bytes) });
      try {
        store.set(ghostKey(mapId), payload);
      } catch {
        return false;
      }
      return true;
    },
  };

  return { recorder, load: (mapId) => loadPlayer(store, mapId) };
}
