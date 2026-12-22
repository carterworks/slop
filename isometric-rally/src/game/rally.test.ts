import { describe, expect, it } from 'vitest';
import { MEDAL_RATIOS } from './race';
import { createRally, rallyKey, type Rally, type RallyStage, type RallyStorage } from './rally';

const FOREST: RallyStage = { id: 'forest', parSeconds: 30 };
const DESERT: RallyStage = { id: 'desert', parSeconds: 45 };
const ALPINE: RallyStage = { id: 'alpine', parSeconds: 60 };
const TWO: RallyStage[] = [FOREST, DESERT];
const THREE: RallyStage[] = [FOREST, DESERT, ALPINE];

function memory(init: Record<string, string> = {}): {
  storage: RallyStorage;
  data: Map<string, string>;
  readonly writes: number;
} {
  const data = new Map(Object.entries(init));
  let writes = 0;
  const storage: RallyStorage = {
    get: (k: string) => data.get(k) ?? null,
    set: (k: string, v: string) => {
      data.set(k, v);
      writes++;
    },
  };
  return {
    storage,
    data,
    get writes() {
      return writes;
    },
  };
}

function finish(rally: Rally, times: readonly number[], valid: readonly boolean[] = []): boolean[] {
  const accepted: boolean[] = [];
  for (let i = 0; i < times.length; i++) {
    rally.startStage();
    accepted.push(rally.finishStage(times[i], valid[i] ?? true));
  }
  return accepted;
}

describe('createRally', () => {
  it('rejects an empty stage list', () => {
    expect(() => createRally([])).toThrow(RangeError);
  });

  it('rejects a non-positive or non-finite par', () => {
    expect(() => createRally([{ id: 'forest', parSeconds: 0 }])).toThrow(RangeError);
    expect(() => createRally([{ id: 'forest', parSeconds: -1 }])).toThrow(RangeError);
    expect(() => createRally([{ id: 'forest', parSeconds: Number.NaN }])).toThrow(RangeError);
  });

  it('parks on the first stage with a zero total', () => {
    const rally = createRally(TWO);
    expect(rally.current).toBe(0);
    expect(rally.total).toBe(0);
    expect(rally.done).toBe(false);
    expect(rally.running).toBe(false);
    expect(rally.medal).toBe(null);
  });

  it('builds aggregate medal lines from the summed pars, to the centisecond', () => {
    const rally = createRally(TWO);
    const line = (par: number, ratio: number) => Math.round(par * ratio * 100) / 100;
    expect(rally.parSeconds).toBe(75);
    expect(rally.medalTimes).toEqual({
      gold: line(75, MEDAL_RATIOS.gold),
      silver: line(75, MEDAL_RATIOS.silver),
      bronze: line(75, MEDAL_RATIOS.bronze),
    });
    // The sum's lines, not the first stage's: 30 s alone would be far under gold.
    expect(rally.medalTimes.gold).toBeGreaterThan(line(30, MEDAL_RATIOS.gold) + 40);
  });

  it('sums three stage pars into the aggregate lines', () => {
    const rally = createRally(THREE);
    const line = (par: number, ratio: number) => Math.round(par * ratio * 100) / 100;
    expect(rally.parSeconds).toBe(135);
    expect(rally.medalTimes).toEqual({
      gold: line(135, MEDAL_RATIOS.gold),
      silver: line(135, MEDAL_RATIOS.silver),
      bronze: line(135, MEDAL_RATIOS.bronze),
    });
    expect(rally.stages).toHaveLength(3);
  });
});

describe('stages', () => {
  it('sums the stage times and walks the order', () => {
    const rally = createRally(TWO);
    expect(finish(rally, [40])).toEqual([true]);
    expect(rally.total).toBe(40);
    expect(rally.current).toBe(1);
    expect(rally.running).toBe(false);
    expect(rally.done).toBe(false);

    expect(finish(rally, [35.5])).toEqual([true]);
    expect(rally.total).toBe(75.5);
    expect(rally.current).toBe(1);
    expect(rally.done).toBe(true);
  });

  it('is done only after the last stage', () => {
    const rally = createRally([FOREST, DESERT, FOREST]);
    expect(finish(rally, [20])[0]).toBe(true);
    expect(rally.done).toBe(false);
    expect(finish(rally, [20])[0]).toBe(true);
    expect(rally.done).toBe(false);
    expect(finish(rally, [20])[0]).toBe(true);
    expect(rally.done).toBe(true);
    expect(rally.current).toBe(2);
  });

  it('walks a three-stage order and stops on the third', () => {
    const rally = createRally(THREE);
    expect(finish(rally, [40])).toEqual([true]);
    expect(rally.total).toBe(40);
    expect(rally.current).toBe(1);
    expect(rally.done).toBe(false);

    expect(finish(rally, [35.5])).toEqual([true]);
    expect(rally.total).toBe(75.5);
    expect(rally.current).toBe(2);
    expect(rally.done).toBe(false);

    expect(finish(rally, [60])).toEqual([true]);
    expect(rally.total).toBe(135.5);
    expect(rally.current).toBe(2);
    expect(rally.done).toBe(true);
    expect(rally.startStage()).toBe(false);
  });

  it('refuses to start another stage once done', () => {
    const rally = createRally(TWO);
    finish(rally, [40, 40]);
    expect(rally.startStage()).toBe(false);
    expect(rally.current).toBe(1);
  });

  it('ignores a finish with no stage running', () => {
    const rally = createRally(TWO);
    expect(rally.finishStage(40, true)).toBe(false);
    expect(rally.total).toBe(0);
    expect(rally.current).toBe(0);
  });

  it('ignores a second finish of the same stage', () => {
    const rally = createRally(TWO);
    finish(rally, [40]);
    expect(rally.finishStage(1, true)).toBe(false);
    expect(rally.total).toBe(40);
    expect(rally.current).toBe(1);
  });

  it('tracks the running flag between start and finish', () => {
    const rally = createRally(TWO);
    rally.startStage();
    expect(rally.running).toBe(true);
    rally.finishStage(40, true);
    expect(rally.running).toBe(false);
  });

  it('rejects a non-positive or non-finite stage time', () => {
    const rally = createRally(TWO);
    rally.startStage();
    expect(() => rally.finishStage(Number.NaN, true)).toThrow(RangeError);
    expect(() => rally.finishStage(-1, true)).toThrow(RangeError);
    expect(rally.running).toBe(true);
    expect(rally.total).toBe(0);
  });
});

describe('cut stages', () => {
  it('voids the total and the medal while still finishing the rally', () => {
    const rally = createRally(TWO);
    finish(rally, [40, 35], [true, false]);
    expect(rally.done).toBe(true);
    expect(rally.total).toBe(null);
    expect(rally.medal).toBe(null);
  });

  it('stays void when a later stage is clean', () => {
    const rally = createRally([FOREST, DESERT, FOREST]);
    finish(rally, [20, 20, 20], [true, false, true]);
    expect(rally.done).toBe(true);
    expect(rally.total).toBe(null);
    expect(rally.medal).toBe(null);
  });
});

describe('medal', () => {
  it('is null while the rally is unfinished, even under the gold line', () => {
    const rally = createRally(TWO);
    finish(rally, [20]);
    expect(rally.total).toBe(20);
    expect(rally.medal).toBe(null);
  });

  it('grades the summed time against the summed lines', () => {
    const line = createRally(TWO).medalTimes;
    const grade = (total: number) => {
      const rally = createRally(TWO);
      finish(rally, [total - 10, 10]);
      return rally.medal;
    };

    expect(line.gold).toBeLessThan(line.silver);
    expect(line.silver).toBeLessThan(line.bronze);
    expect(grade(line.gold)).toBe('gold');
    expect(grade(line.silver)).toBe('silver');
    expect(grade(line.bronze)).toBe('bronze');
    expect(grade(line.bronze + 0.01)).toBe(null);
  });

  it('awards the line exactly, and the next hundredth off it drops a medal', () => {
    const line = createRally(TWO).medalTimes;
    const onGold = createRally(TWO);
    finish(onGold, [line.gold - 10, 10]);
    expect(onGold.medal).toBe('gold');

    const offGold = createRally(TWO);
    finish(offGold, [line.gold - 10, 10.01]);
    expect(offGold.medal).toBe('silver');
  });
});

describe('PB total store', () => {
  it('keys the record by stage order', () => {
    expect(rallyKey(['forest', 'desert'])).toBe('isometric-rally:rally:pb:forest+desert');
    expect(rallyKey(['desert', 'forest'])).toBe('isometric-rally:rally:pb:desert+forest');
    expect(rallyKey(TWO.map((stage) => stage.id))).toBe(rallyKey(['forest', 'desert']));
    expect(rallyKey(['forest', 'desert', 'alpine'])).toBe(
      'isometric-rally:rally:pb:forest+desert+alpine',
    );
    expect(rallyKey(THREE.map((stage) => stage.id))).toBe(
      rallyKey(['forest', 'desert', 'alpine']),
    );
  });

  it('keeps a three-stage order out of the old two-stage record', () => {
    const { storage } = memory({
      [rallyKey(['forest', 'desert'])]: JSON.stringify({ time: 70, splits: [36, 34] }),
    });
    const rally = createRally(THREE, storage);
    expect(rally.previousBest).toBe(null);
    expect(rally.previousSplits).toBe(null);
    finish(rally, [40, 35.5, 60]);
    expect(rally.best).toBe(135.5);
  });

  it('saves a completed valid total under the order key', () => {
    const box = memory();
    const { storage, data } = box;
    const rally = createRally(TWO, storage);
    expect(rally.previousBest).toBe(null);
    finish(rally, [36, 37]);
    expect(rally.best).toBe(73);
    expect(box.writes).toBe(1);
    expect(JSON.parse(data.get(rallyKey(['forest', 'desert'])) ?? '{}')).toEqual({
      time: 73,
      splits: [36, 37],
    });
  });

  it('reads back the stored total as the previous best', () => {
    const { storage } = memory({ [rallyKey(['forest', 'desert'])]: JSON.stringify({ time: 70 }) });
    const rally = createRally(TWO, storage);
    expect(rally.previousBest).toBe(70);
    expect(rally.best).toBe(70);
  });

  it('keeps the faster total and ignores a slower rally', () => {
    const slow = memory({ [rallyKey(['forest', 'desert'])]: JSON.stringify({ time: 70 }) });
    const slower = createRally(TWO, slow.storage);
    finish(slower, [36, 37]);
    expect(slower.best).toBe(70);
    expect(slow.writes).toBe(0);

    const fast = memory({ [rallyKey(['forest', 'desert'])]: JSON.stringify({ time: 70 }) });
    const faster = createRally(TWO, fast.storage);
    finish(faster, [30, 31]);
    expect(faster.best).toBe(61);
    expect(fast.writes).toBe(1);
  });

  it('keeps each stage order separate', () => {
    const { storage } = memory({ [rallyKey(['forest', 'desert'])]: JSON.stringify({ time: 70 }) });
    const reversed = createRally([DESERT, FOREST], storage);
    expect(reversed.previousBest).toBe(null);
    finish(reversed, [31, 30]);
    expect(reversed.best).toBe(61);
  });

  it('does not save a cut rally', () => {
    const box = memory({ [rallyKey(['forest', 'desert'])]: JSON.stringify({ time: 70 }) });
    const rally = createRally(TWO, box.storage);
    finish(rally, [30, 30], [true, false]);
    expect(rally.best).toBe(70);
    expect(box.writes).toBe(0);
  });

  it('treats a corrupt record as no best', () => {
    for (const raw of ['not json', '{}', '{"time":"70"}', '{"time":-5}', 'null']) {
      const { storage } = memory({ [rallyKey(['forest', 'desert'])]: raw });
      expect(createRally(TWO, storage).previousBest).toBe(null);
    }
  });

  it('survives a storage that throws', () => {
    const storage: RallyStorage = {
      get: () => {
        throw new Error('blocked');
      },
      set: () => {
        throw new Error('quota');
      },
    };
    const rally = createRally(TWO, storage);
    expect(rally.best).toBe(null);
    expect(() => finish(rally, [36, 37])).not.toThrow();
    expect(rally.best).toBe(73);
  });
});

describe('splits', () => {
  it('accumulates the finished stage times', () => {
    const rally = createRally(TWO);
    expect(rally.splits).toEqual([]);
    finish(rally, [40]);
    expect(rally.splits).toEqual([40]);
    finish(rally, [35.5]);
    expect(rally.splits).toEqual([40, 35.5]);
  });

  it('saves the splits with the PB', () => {
    const box = memory();
    const rally = createRally(TWO, box.storage);
    finish(rally, [36, 37]);
    expect(JSON.parse(box.data.get(rallyKey(['forest', 'desert'])) ?? '{}')).toEqual({
      time: 73,
      splits: [36, 37],
    });
  });

  it('loads the saved splits back as the previous splits', () => {
    const { storage } = memory({
      [rallyKey(['forest', 'desert'])]: JSON.stringify({ time: 73, splits: [36, 37] }),
    });
    const rally = createRally(TWO, storage);
    expect(rally.previousSplits).toEqual([36, 37]);
    expect(rally.previousBest).toBe(73);
  });

  it('saves and loads the splits of a three-stage rally', () => {
    const box = memory();
    const rally = createRally(THREE, box.storage);
    finish(rally, [36, 37, 41.5]);
    expect(JSON.parse(box.data.get(rallyKey(['forest', 'desert', 'alpine'])) ?? '{}')).toEqual({
      time: 114.5,
      splits: [36, 37, 41.5],
    });

    const next = createRally(THREE, box.storage);
    expect(next.previousSplits).toEqual([36, 37, 41.5]);
    expect(next.previousBest).toBe(114.5);
  });

  it('loads an old record without splits as no previous splits', () => {
    const { storage } = memory({ [rallyKey(['forest', 'desert'])]: JSON.stringify({ time: 70 }) });
    const rally = createRally(TWO, storage);
    expect(rally.previousBest).toBe(70);
    expect(rally.previousSplits).toBe(null);
  });

  it('treats corrupt splits as no previous splits but keeps the total', () => {
    for (const splits of [[36], [36, 'x'], [0, 37], 'oops', null]) {
      const { storage } = memory({
        [rallyKey(['forest', 'desert'])]: JSON.stringify({ time: 73, splits }),
      });
      const rally = createRally(TWO, storage);
      expect(rally.previousBest).toBe(73);
      expect(rally.previousSplits).toBe(null);
    }
  });
});

describe('splitDelta', () => {
  const pb = (splits: readonly number[]) =>
    memory({
      [rallyKey(['forest', 'desert'])]: JSON.stringify({
        time: splits[0] + splits[1],
        splits,
      }),
    });

  it('compares the running total with the PB at the same stage', () => {
    const rally = createRally(TWO, pb([75.69, 72.78]).storage);
    finish(rally, [78.45]);
    expect(rally.splitDelta(0)).toBe(2.76);
    expect(rally.splitDelta(1)).toBe(null);

    finish(rally, [70]);
    expect(rally.splitDelta(0)).toBe(2.76);
    expect(rally.splitDelta(1)).toBe(-0.02);
  });

  it('reports a negative delta on a faster stage', () => {
    const rally = createRally(TWO, pb([75.69, 72.78]).storage);
    finish(rally, [75.29, 72.78]);
    expect(rally.splitDelta(0)).toBe(-0.4);
  });

  it('splits at the last stage of a three-stage rally', () => {
    const { storage } = memory({
      [rallyKey(['forest', 'desert', 'alpine'])]: JSON.stringify({
        time: 224.09,
        splits: [75.69, 72.78, 75.62],
      }),
    });
    const rally = createRally(THREE, storage);
    finish(rally, [78.45]);
    expect(rally.splitDelta(0)).toBe(2.76);
    expect(rally.splitDelta(1)).toBe(null);
    expect(rally.splitDelta(2)).toBe(null);

    finish(rally, [70]);
    expect(rally.splitDelta(1)).toBe(-0.02);

    finish(rally, [80]);
    expect(rally.splitDelta(2)).toBe(4.36);
    // Past the last stage there is no PB reference to split against.
    expect(rally.splitDelta(3)).toBe(null);
  });

  it('rejects a two-stage PB split list for a three-stage order', () => {
    const { storage } = memory({
      [rallyKey(['forest', 'desert', 'alpine'])]: JSON.stringify({
        time: 224.09,
        splits: [75.69, 72.78],
      }),
    });
    const rally = createRally(THREE, storage);
    expect(rally.previousBest).toBe(224.09);
    expect(rally.previousSplits).toBe(null);
    finish(rally, [78.45]);
    expect(rally.splitDelta(0)).toBe(null);
  });

  it('is null with no PB, before the stage finishes, or out of range', () => {
    const fresh = createRally(TWO);
    finish(fresh, [40]);
    expect(fresh.previousSplits).toBe(null);
    expect(fresh.splitDelta(0)).toBe(null);

    const rally = createRally(TWO, pb([36, 37]).storage);
    expect(rally.splitDelta(0)).toBe(null);
    finish(rally, [40]);
    expect(rally.splitDelta(1)).toBe(null);
    expect(rally.splitDelta(-1)).toBe(null);
    expect(rally.splitDelta(2)).toBe(null);
  });

  it('is null for an old record without splits', () => {
    const { storage } = memory({ [rallyKey(['forest', 'desert'])]: JSON.stringify({ time: 70 }) });
    const rally = createRally(TWO, storage);
    finish(rally, [40]);
    expect(rally.splitDelta(0)).toBe(null);
  });

  it('is null once the rally is voided', () => {
    const rally = createRally(TWO, pb([36, 37]).storage);
    finish(rally, [40, 35], [true, false]);
    expect(rally.done).toBe(true);
    expect(rally.splitDelta(0)).toBe(null);
    expect(rally.splitDelta(1)).toBe(null);
  });
});
