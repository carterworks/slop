/**
 * Pure N-stage rally rules: stage order, running total, aggregate medal and a
 * best-total record keyed by the order. Pars come from the caller, so this module
 * never touches the world or the browser.
 */

import type { Biome } from '../core/types';
import { MEDAL_RATIOS, type RaceMedal, type RaceMedalTimes } from './race';

export type MapId = Biome['id'];

export interface RallyStage {
  readonly id: MapId;
  readonly parSeconds: number;
}

export interface RallyStorage {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

export const RALLY_KEY_PREFIX = 'isometric-rally:rally:pb:';

/** One record per stage order; forest→desert and desert→forest never share a PB. */
export function rallyKey(ids: readonly MapId[]): string {
  return RALLY_KEY_PREFIX + ids.join('+');
}

export interface Rally {
  readonly stages: readonly RallyStage[];
  /** Summed par of the stage order; the medal lines are its `MEDAL_RATIOS` multiples. */
  readonly parSeconds: number;
  /** Stage being run, or the last one once the rally is done. */
  readonly current: number;
  /** True between `startStage` and `finishStage`. */
  readonly running: boolean;
  /** Running sum of finished stages; null once any stage was cut. */
  readonly total: number | null;
  readonly done: boolean;
  /** Aggregate medal for the finished total; null unfinished, cut, or over bronze. */
  readonly medal: RaceMedal;
  readonly medalTimes: RaceMedalTimes;
  /** Best finished total for this order before this rally; null with none. */
  readonly previousBest: number | null;
  /** Finished stage times of this rally, in order. */
  readonly splits: readonly number[];
  /** Stage times of the PB total this rally is measured against; null with no PB or no saved splits. */
  readonly previousSplits: readonly number[] | null;
  /** Best finished total for this order, including this rally; null with none. */
  readonly best: number | null;
  /** Begins the current stage; false once the rally is done. */
  startStage(): boolean;
  /** Records the stage; false when none is running. A cut stage voids the total. */
  finishStage(time: number, valid: boolean): boolean;
  /**
   * Running total after `stageIndex` minus the PB's running total at the same stage,
   * to the centisecond. Null before that stage finishes, with no PB, or once voided.
   */
  splitDelta(stageIndex: number): number | null;
}

const EPS = 1e-6;

/** Same centisecond grid as `race.ts`: a line the clock shows as exact must award. */
function centiseconds(value: number): number {
  return Math.round(value * 100) / 100;
}

interface BestRecord {
  readonly time: number;
  readonly splits: readonly number[] | null;
}

/** A blocked or corrupt store must only ever mean "no best". */
function loadBest(
  storage: RallyStorage | undefined,
  key: string,
  stageCount: number,
): BestRecord | null {
  if (!storage) return null;
  let raw: string | null;
  try {
    raw = storage.get(key);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { time?: unknown; splits?: unknown } | null;
    if (parsed === null || typeof parsed !== 'object') return null;
    const time = parsed.time;
    if (typeof time !== 'number' || !Number.isFinite(time) || time <= 0) return null;
    return { time, splits: readSplits(parsed.splits, stageCount) };
  } catch {
    return null;
  }
}

/** Splits only count against the same stage count; an old `{ time }` record has none. */
function readSplits(value: unknown, stageCount: number): readonly number[] | null {
  if (!Array.isArray(value) || value.length !== stageCount) return null;
  for (const split of value) {
    if (typeof split !== 'number' || !Number.isFinite(split) || split <= 0) return null;
  }
  return Object.freeze(value.slice() as number[]);
}

export function createRally(stages: readonly RallyStage[], storage?: RallyStorage): Rally {
  if (stages.length === 0) throw new RangeError('rally: needs at least one stage');
  const plan = stages.map((stage) => {
    if (!Number.isFinite(stage.parSeconds) || stage.parSeconds <= 0) {
      throw new RangeError(`rally: par for ${stage.id} must be positive`);
    }
    return Object.freeze({ id: stage.id, parSeconds: stage.parSeconds });
  });

  let par = 0;
  for (const stage of plan) par += stage.parSeconds;

  const medalTimes: RaceMedalTimes = Object.freeze({
    gold: centiseconds(par * MEDAL_RATIOS.gold),
    silver: centiseconds(par * MEDAL_RATIOS.silver),
    bronze: centiseconds(par * MEDAL_RATIOS.bronze),
  });

  const key = rallyKey(plan.map((stage) => stage.id));
  const previous = loadBest(storage, key, plan.length);
  const previousBest = previous ? previous.time : null;
  const previousSplits = previous ? previous.splits : null;
  let best = previousBest;

  let current = 0;
  let running = false;
  let done = false;
  let voided = false;
  let sum = 0;
  let splits: readonly number[] = Object.freeze([]);
  let medalValue: RaceMedal = null;

  function medalFor(time: number): RaceMedal {
    if (time <= medalTimes.gold + EPS) return 'gold';
    if (time <= medalTimes.silver + EPS) return 'silver';
    if (time <= medalTimes.bronze + EPS) return 'bronze';
    return null;
  }

  function save(time: number, stageSplits: readonly number[]): void {
    if (!storage) return;
    try {
      storage.set(key, JSON.stringify({ time, splits: stageSplits }));
    } catch {
      // A full or blocked store must not lose the rally that just finished.
    }
  }

  function runningTotal(values: readonly number[], index: number): number {
    let total = 0;
    for (let i = 0; i <= index; i++) total += values[i];
    return total;
  }

  function splitDelta(stageIndex: number): number | null {
    if (voided || previousSplits === null) return null;
    if (!Number.isInteger(stageIndex) || stageIndex < 0) return null;
    if (stageIndex >= splits.length || stageIndex >= previousSplits.length) return null;
    const run = runningTotal(splits, stageIndex);
    const pbRun = runningTotal(previousSplits, stageIndex);
    return centiseconds(run - pbRun);
  }

  function startStage(): boolean {
    if (done) return false;
    running = true;
    return true;
  }

  function finishStage(time: number, valid: boolean): boolean {
    if (!running) return false;
    if (!Number.isFinite(time) || time <= 0) {
      throw new RangeError('rally: stage time must be positive');
    }
    running = false;
    splits = Object.freeze([...splits, time]);
    if (!valid) voided = true;
    else if (!voided) sum += time;

    if (current < plan.length - 1) {
      current++;
      return true;
    }
    done = true;
    if (voided) return true;
    medalValue = medalFor(sum);
    if (best === null || sum < best) {
      best = sum;
      save(sum, splits);
    }
    return true;
  }

  return {
    get stages() {
      return plan;
    },
    get parSeconds() {
      return par;
    },
    get current() {
      return current;
    },
    get running() {
      return running;
    },
    get total() {
      return voided ? null : sum;
    },
    get done() {
      return done;
    },
    get medal() {
      return medalValue;
    },
    get medalTimes() {
      return medalTimes;
    },
    get previousBest() {
      return previousBest;
    },
    get splits() {
      return splits;
    },
    get previousSplits() {
      return previousSplits;
    },
    get best() {
      return best;
    },
    startStage,
    finishStage,
    splitDelta,
  };
}
