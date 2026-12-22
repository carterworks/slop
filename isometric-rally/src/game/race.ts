/**
 * Pure time-trial state machine. One update per physics step; no allocation in
 * the steady-state path, so the HUD can poll events and read getters directly.
 */

export type RacePhase = 'countdown' | 'racing' | 'finished';

export type RaceMedal = 'gold' | 'silver' | 'bronze' | null;

/** Medal cut-offs in seconds: finish at or under each, in this order. */
export interface RaceMedalTimes {
  readonly gold: number;
  readonly silver: number;
  readonly bronze: number;
}

export type RaceEventType =
  | 'go'
  | 'split'
  | 'lap'
  | 'finish'
  | 'pb'
  | 'driftBanked'
  | 'driftLost'
  | 'reset';

export interface RaceEvent {
  type: RaceEventType;
  /**
   * `go`/`reset`/`lap`: 0 or the lap number. `split`: seconds vs the PB split,
   * or vs the gold pace when there is no PB. `finish`/`pb`: race time.
   * `driftBanked`: points banked. `driftLost`: points lost.
   */
  value: number;
}

/** FIFO queue; `poll` returns the same object each call, so read it immediately. */
export interface RaceEventQueue {
  readonly pending: number;
  poll(): RaceEvent | null;
}

export interface RaceStorage {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

export interface RaceConfig {
  trackLength: number;
  /** Default 1. */
  laps?: number;
  /** Sector boundaries per lap, including the line; default 3. */
  sectors?: number;
  /** Par is the silver line; see `MEDAL_RATIOS` for the gold and bronze multiples. */
  parSeconds: number;
  /** Default 1.5 s, shown as 3-2-1. */
  countdownSeconds?: number;
}

export interface RaceFrame {
  s: number;
  lateral: number;
  kind: 'road' | 'shoulder' | 'deep';
  speed: number;
  drifting: boolean;
  /** Sideways fraction, 0 = gripping, 1 = fully sideways; sign is ignored. */
  slip: number;
  airborne: boolean;
  landedSloppy?: boolean;
  spun?: boolean;
  /** A solid prop strike this frame; a smash does not count. */
  hit: boolean;
}

export interface Race {
  readonly phase: RacePhase;
  readonly time: number;
  readonly lap: number;
  readonly countdown: number;
  /** Metres into the current lap; negative if the car reversed over the line. */
  readonly progress: number;
  /** False once the run skipped a sector. */
  readonly valid: boolean;
  readonly lastSplitDelta: number | null;
  readonly bestTime: number | null;
  /** The PB going into this run, or null with no PB; the finish card measures against it. */
  readonly previousBest: number | null;
  /** Best drift total stored for this map; 0 with none. */
  readonly bestDrift: number;
  /** The drift best going into this run; 0 with none. */
  readonly previousBestDrift: number;
  readonly medalTimes: RaceMedalTimes;
  readonly medal: RaceMedal;
  readonly driftScore: number;
  readonly driftCombo: number;
  readonly driftPending: number;
  readonly resetRequested: boolean;
  readonly controlsLocked: boolean;
  readonly events: RaceEventQueue;
  update(dt: number, f: RaceFrame): void;
  restart(): void;
  ackReset(): void;
}

export const DEFAULT_RACE_KEY = 'isometric-rally:race:pb';

/**
 * Medal cut-offs as multiples of par. Par is a tidy 133 ms `lapSim` line, so gold (just
 * under par) takes a bot-fast lap, silver (+3%) is the tidy braking line with a little
 * room for a human, and bronze (+13%) is a generous finish rather than a race: a clean
 * careful lap (no off-road, no drift) earns it on both maps.
 */
export const MEDAL_RATIOS = Object.freeze({ gold: 0.985, silver: 1.03, bronze: 1.13 });

const COMBO_WINDOW = 2;
const COMBO_MAX = 5;
/**
 * Drift score = sideways metres × speed band × combo, at this many points a metre.
 * Sideways metres are `speed × slip × dt`, so speed and angle both pay: a tight, fast
 * corner banks hundreds, a lazy one barely registers.
 */
const POINTS_PER_SIDEWAYS_METRE = 10;
const DEEP_RESET_SECONDS = 2.5;
const STUCK_RESET_SECONDS = 2;
const STUCK_SPEED = 1;
/** A warp bigger than this beyond what the speed allows skipped the road. */
const CUT_SLACK = 2;
const EPS = 1e-6;
const EVENT_CAP = 32;

/** Wraps a raw `s` delta into (-length/2, length/2], the shortest way round. */
function wrapDelta(delta: number, length: number): number {
  let d = delta % length;
  if (d > length / 2) d -= length;
  else if (d < -length / 2) d += length;
  return d;
}

function speedBand(speed: number): number {
  if (speed < 12) return 1;
  if (speed < 18) return 2;
  return 3;
}

/**
 * Medal lines land on a whole centisecond: the clock only shows hundredths, so an
 * unrounded line (78.997) reads as a gold the card refuses to award.
 */
function centiseconds(value: number): number {
  return Math.round(value * 100) / 100;
}

function whole(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.max(1, Math.floor(value));
}

interface StoredBest {
  time: number | null;
  splits: number[];
  drift: number;
}

/** Storage is best-effort: a blocked or corrupt store must never break a run. */
function loadBest(storage: RaceStorage | undefined, key: string): StoredBest | null {
  if (!storage) return null;
  let raw: string | null;
  try {
    raw = storage.get(key);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { time?: unknown; splits?: unknown; drift?: unknown } | null;
    if (parsed === null || typeof parsed !== 'object') return null;
    // Old records carry only a time; a drift-only record is still worth keeping.
    const time =
      typeof parsed.time === 'number' && Number.isFinite(parsed.time) && parsed.time > 0
        ? parsed.time
        : null;
    const drift =
      typeof parsed.drift === 'number' && Number.isFinite(parsed.drift) && parsed.drift > 0
        ? parsed.drift
        : 0;
    if (time === null && drift === 0) return null;
    const splits: number[] = [];
    if (time !== null && Array.isArray(parsed.splits)) {
      for (const split of parsed.splits) {
        if (typeof split === 'number' && Number.isFinite(split)) splits.push(split);
      }
    }
    return { time, splits, drift };
  } catch {
    return null;
  }
}

export function createRace(cfg: RaceConfig, storage?: RaceStorage, key = DEFAULT_RACE_KEY): Race {
  const trackLength = cfg.trackLength;
  if (!Number.isFinite(trackLength) || trackLength <= 0) throw new RangeError('race: trackLength must be positive');
  const par = cfg.parSeconds;
  if (!Number.isFinite(par) || par <= 0) throw new RangeError('race: parSeconds must be positive');

  const laps = whole(cfg.laps, 1);
  const sectors = whole(cfg.sectors, 3);
  const countdownSeconds = Math.max(0, cfg.countdownSeconds ?? 1.5);
  const totalBoundaries = laps * sectors;
  const sectorLength = trackLength / sectors;

  const stored = loadBest(storage, key);
  let bestTime: number | null = stored ? stored.time : null;
  let bestDrift = stored ? stored.drift : 0;
  let previousBest: number | null = bestTime;
  let previousBestDrift = bestDrift;
  let pbSplits: number[] = stored ? stored.splits : [];

  const medalTimes: RaceMedalTimes = Object.freeze({
    gold: centiseconds(par * MEDAL_RATIOS.gold),
    silver: centiseconds(par * MEDAL_RATIOS.silver),
    bronze: centiseconds(par * MEDAL_RATIOS.bronze),
  });

  let phase: RacePhase = 'countdown';
  let countdownLeft = countdownSeconds;
  let time = 0;
  let lap = 1;
  let travelled = 0;
  let lapStart = 0;
  let prevS = 0;
  let hasPrev = false;
  let anchorNext = false;
  let nextBoundary = 1;
  let valid = true;
  let lastSplitDelta: number | null = null;
  let medalValue: RaceMedal = null;
  let resetRequested = false;
  let deepTime = 0;
  let idleTime = 0;
  let wasDrifting = false;
  let driftPending = 0;
  let driftScore = 0;
  let driftCombo = 1;
  let lastBankAt = -Infinity;

  const eventTypes: RaceEventType[] = new Array(EVENT_CAP).fill('go');
  const eventValues = new Float64Array(EVENT_CAP);
  const polled: RaceEvent = { type: 'go', value: 0 };
  const splitTimes = new Float64Array(Math.max(0, totalBoundaries - 1));
  let eventHead = 0;
  let eventCount = 0;

  function emit(type: RaceEventType, value: number): void {
    if (eventCount === EVENT_CAP) {
      eventHead = (eventHead + 1) % EVENT_CAP;
      eventCount--;
    }
    const at = (eventHead + eventCount) % EVENT_CAP;
    eventTypes[at] = type;
    eventValues[at] = value;
    eventCount++;
  }

  function clearEvents(): void {
    eventHead = 0;
    eventCount = 0;
  }

  function requestReset(): void {
    if (resetRequested) return;
    resetRequested = true;
    emit('reset', 0);
  }

  function loseDrift(): void {
    if (driftPending > 0) emit('driftLost', driftPending);
    driftPending = 0;
    driftCombo = 1;
    lastBankAt = -Infinity;
  }

  function bankDrift(): void {
    if (driftPending > 0) {
      driftScore += driftPending;
      lastBankAt = time;
      emit('driftBanked', driftPending);
      driftPending = 0;
    }
  }

  /**
   * Compared on the clock's own grid: `time` is a sum of physics steps, so a lap the
   * clock shows as exactly the line can land a float hair above it.
   */
  function medalFor(t: number): RaceMedal {
    if (t <= medalTimes.gold + EPS) return 'gold';
    if (t <= medalTimes.silver + EPS) return 'silver';
    if (t <= medalTimes.bronze + EPS) return 'bronze';
    return null;
  }

  function save(): void {
    if (!storage) return;
    try {
      const record =
        bestTime === null
          ? { splits: pbSplits, drift: bestDrift }
          : { time: bestTime, splits: pbSplits, drift: bestDrift };
      storage.set(key, JSON.stringify(record));
    } catch {
      // A full or blocked store must not lose the run in progress.
    }
  }

  function finish(): void {
    phase = 'finished';
    if (driftPending > 0) bankDrift();
    wasDrifting = false;
    previousBest = bestTime;
    previousBestDrift = bestDrift;
    medalValue = valid ? medalFor(time) : null;
    const improved = valid && (bestTime === null || time < bestTime);
    if (improved) {
      bestTime = time;
      pbSplits = Array.from(splitTimes);
    }
    // A cut lap keeps its drift total on screen but sets no record, same as its time.
    const drifted = valid && driftScore > bestDrift;
    if (drifted) bestDrift = driftScore;
    if (improved || drifted) save();
    emit('finish', time);
    if (improved) emit('pb', time);
  }

  function update(dt: number, f: RaceFrame): void {
    if (dt <= 0 || phase === 'finished') return;

    if (phase === 'countdown') {
      countdownLeft = Math.max(0, countdownLeft - dt);
      if (countdownLeft > 0) return;
      phase = 'racing';
      time = 0;
      prevS = f.s;
      hasPrev = true;
      emit('go', 0);
      return;
    }

    time += dt;

    let delta = 0;
    if (hasPrev) delta = wrapDelta(f.s - prevS, trackLength);
    prevS = f.s;
    hasPrev = true;
    if (anchorNext) {
      anchorNext = false;
      delta = 0;
    }
    travelled += delta;

    if (f.kind === 'deep') {
      deepTime += dt;
      if (deepTime >= DEEP_RESET_SECONDS) requestReset();
    } else {
      deepTime = 0;
    }
    if (f.speed < STUCK_SPEED) {
      idleTime += dt;
      if (idleTime >= STUCK_RESET_SECONDS) requestReset();
    } else {
      idleTime = 0;
    }

    if (!f.drifting && driftCombo > 1 && time - lastBankAt > COMBO_WINDOW) driftCombo = 1;

    const lost =
      f.spun === true || f.landedSloppy === true || f.kind === 'deep' || f.hit === true;
    if (lost) {
      loseDrift();
      wasDrifting = false;
    } else {
      if (f.drifting && !wasDrifting) {
        driftCombo =
          lastBankAt >= 0 && time - lastBankAt <= COMBO_WINDOW ? Math.min(driftCombo + 1, COMBO_MAX) : 1;
      }
      if (f.drifting) {
        const slip = Math.min(1, Math.abs(f.slip));
        const sideways = Math.max(0, f.speed) * slip * dt;
        driftPending +=
          sideways * speedBand(f.speed) * driftCombo * POINTS_PER_SIDEWAYS_METRE;
      } else if (wasDrifting) {
        bankDrift();
      }
      wasDrifting = f.drifting;
    }

    const plausible = Math.abs(delta) <= Math.abs(f.speed) * dt + CUT_SLACK;
    while (nextBoundary <= totalBoundaries && travelled + EPS >= nextBoundary * sectorLength) {
      if (!plausible) valid = false;
      const boundary = nextBoundary;
      if (boundary < totalBoundaries) {
        const index = boundary - 1;
        splitTimes[index] = time;
        // With no PB there is still a target: the gold time, spread evenly over the sectors.
        const reference =
          index < pbSplits.length
            ? pbSplits[index]
            : medalTimes.gold * (boundary / totalBoundaries);
        lastSplitDelta = time - reference;
        emit('split', lastSplitDelta);
      }
      nextBoundary++;
      if (boundary % sectors === 0 && boundary < totalBoundaries) {
        emit('lap', lap);
        lap++;
        lapStart += trackLength;
      }
    }
    if (nextBoundary > totalBoundaries) finish();
  }

  function restart(): void {
    phase = 'countdown';
    countdownLeft = countdownSeconds;
    time = 0;
    lap = 1;
    travelled = 0;
    lapStart = 0;
    prevS = 0;
    hasPrev = false;
    anchorNext = false;
    nextBoundary = 1;
    valid = true;
    lastSplitDelta = null;
    medalValue = null;
    previousBest = bestTime;
    previousBestDrift = bestDrift;
    resetRequested = false;
    deepTime = 0;
    idleTime = 0;
    wasDrifting = false;
    driftPending = 0;
    driftScore = 0;
    driftCombo = 1;
    lastBankAt = -Infinity;
    splitTimes.fill(0);
    clearEvents();
  }

  function ackReset(): void {
    resetRequested = false;
    deepTime = 0;
    idleTime = 0;
    // The car has been placed elsewhere; the first frame there is not distance.
    anchorNext = true;
  }

  return {
    get phase() {
      return phase;
    },
    get time() {
      return time;
    },
    get lap() {
      return lap;
    },
    get countdown() {
      return countdownLeft;
    },
    get progress() {
      return travelled - lapStart;
    },
    get valid() {
      return valid;
    },
    get lastSplitDelta() {
      return lastSplitDelta;
    },
    get bestTime() {
      return bestTime;
    },
    get previousBest() {
      return previousBest;
    },
    get bestDrift() {
      return bestDrift;
    },
    get previousBestDrift() {
      return previousBestDrift;
    },
    get medalTimes() {
      return medalTimes;
    },
    get medal() {
      return medalValue;
    },
    get driftScore() {
      return driftScore;
    },
    get driftCombo() {
      return driftCombo;
    },
    get driftPending() {
      return driftPending;
    },
    get resetRequested() {
      return resetRequested;
    },
    get controlsLocked() {
      return phase === 'countdown';
    },
    events: {
      get pending() {
        return eventCount;
      },
      poll() {
        if (eventCount === 0) return null;
        polled.type = eventTypes[eventHead];
        polled.value = eventValues[eventHead];
        eventHead = (eventHead + 1) % EVENT_CAP;
        eventCount--;
        return polled;
      },
    },
    update,
    restart,
    ackReset,
  };
}
