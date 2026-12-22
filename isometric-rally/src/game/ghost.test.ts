import source from './ghost.ts?raw';
import { describe, expect, it, vi } from 'vitest';
import type { TrackQuery } from '../core/types';
import { makeTestTrack } from '../car/testTrack';
import {
  GHOST_CAPACITY,
  GHOST_HZ,
  GHOST_MAX_SECONDS,
  createGhost,
  ghostKey,
  type Ghost,
  type GhostPlayer,
  type GhostSample,
  type GhostStorage,
  type GhostTrack,
} from './ghost';

const KEY = 'forest';
const TAU = Math.PI * 2;

interface Memory {
  storage: GhostStorage;
  data: Map<string, string>;
  writes: number;
}

function memory(init: Record<string, string> = {}): Memory {
  const data = new Map(Object.entries(init));
  const box: Memory = {
    data,
    writes: 0,
    storage: {
      get: (k) => data.get(k) ?? null,
      set: (k, v) => {
        data.set(k, v);
        box.writes++;
      },
    },
  };
  return box;
}

function pose(): GhostSample {
  return { x: 0, y: 0, z: 0, heading: 0, bodyYaw: 0 };
}

/** A ghost whose slot k holds a pose that encodes k, recorded at exactly 20 Hz. */
function record20Hz(ghost: Ghost, seconds: number): void {
  ghost.recorder.start();
  const steps = Math.round(seconds * GHOST_HZ);
  for (let k = 0; k <= steps; k++) {
    ghost.recorder.sample(k / GHOST_HZ, k, 100 + k * 2, -k, k * 0.01, k * 0.02);
  }
}

function wrapPi(a: number): number {
  return (((a + Math.PI) % TAU) + TAU) % TAU - Math.PI;
}

const LAP = 400;

function wrapMetres(x: number, lap: number): number {
  return ((x % lap) + lap) % lap;
}

/** A 400 m straight loop: `nearestInto` reports the car's own x, wrapped. */
function lineTrack(): { track: GhostTrack; calls: () => number } {
  const box = { calls: 0 };
  const track: GhostTrack = {
    length: LAP,
    nearestInto(x, _z, out: TrackQuery) {
      box.calls++;
      out.s = wrapMetres(x, LAP);
      out.dist = 0;
      out.lateral = 0;
      out.roadY = 0;
      out.width = 10;
      return out;
    },
  };
  return { track, calls: () => box.calls };
}

/** A tape recorded at constant speed along the straight, `startX` metres in. */
function recordLine(ghost: Ghost, seconds: number, speed: number, startX = 0): void {
  ghost.recorder.start();
  const steps = Math.round(seconds * GHOST_HZ);
  for (let k = 0; k <= steps; k++) {
    ghost.recorder.sample(k / GHOST_HZ, startX + speed * (k / GHOST_HZ), 0, 0, 0, 0);
  }
}

/** Record, save and reload a tape, which is what a run chases. */
function savedPlayer(seconds: number, speed: number, startX = 0): GhostPlayer {
  const store = memory();
  const ghost = createGhost(store.storage);
  recordLine(ghost, seconds, speed, startX);
  expect(ghost.recorder.save(KEY)).toBe(true);
  return createGhost(store.storage).load(KEY);
}

function bodyOf(name: string): string {
  const at = source.indexOf(`function ${name}(`);
  if (at < 0) throw new Error(`ghost.ts has no function ${name}`);
  const open = source.indexOf('{', at);
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') {
      depth--;
      if (depth === 0) return source.slice(open, i + 1);
    }
  }
  throw new Error(`ghost.ts: unbalanced body for ${name}`);
}

describe('recording', () => {
  it('decimates every frame down to a 20 Hz grid', () => {
    const ghost = createGhost(memory().storage);
    ghost.recorder.start();
    for (let i = 0; i <= 60; i++) ghost.recorder.sample(i / 60, i, 0, 0, 0, 0);
    // 1.0 s inclusive: slots 0..20.
    expect(ghost.recorder.count).toBe(21);
  });

  it('keeps the grid honest through a frame slower than 20 Hz', () => {
    const ghost = createGhost(memory().storage);
    ghost.recorder.start();
    ghost.recorder.sample(0, 1, 0, 0, 0, 0);
    ghost.recorder.sample(0.15, 2, 0, 0, 0, 0);
    // Slots 1..3 are due; the hold is what keeps slot k == racetime k/20.
    expect(ghost.recorder.count).toBe(4);
  });

  it('start() throws away the previous run', () => {
    const ghost = createGhost(memory().storage);
    record20Hz(ghost, 1);
    expect(ghost.recorder.count).toBe(21);
    ghost.recorder.start();
    expect(ghost.recorder.count).toBe(0);
    ghost.recorder.sample(0, 7, 0, 0, 0, 0);
    expect(ghost.recorder.count).toBe(1);
  });

  it('ignores a negative or NaN race time', () => {
    const ghost = createGhost(memory().storage);
    ghost.recorder.start();
    ghost.recorder.sample(-1, 1, 0, 0, 0, 0);
    ghost.recorder.sample(Number.NaN, 2, 0, 0, 0, 0);
    expect(ghost.recorder.count).toBe(0);
  });

  it('has nothing to save before it records', () => {
    const store = memory();
    const ghost = createGhost(store.storage);
    ghost.recorder.start();
    expect(ghost.recorder.save(KEY)).toBe(false);
    expect(store.writes).toBe(0);
  });
});

describe('round trip', () => {
  it('saves a PB and plays every field back', () => {
    const store = memory();
    const ghost = createGhost(store.storage);
    record20Hz(ghost, 2);
    // Recording alone never touches the store; only an explicit save does.
    expect(store.writes).toBe(0);
    expect(ghost.recorder.save(KEY)).toBe(true);
    expect(store.writes).toBe(1);
    expect(store.data.has(ghostKey(KEY))).toBe(true);

    const player = createGhost(store.storage).load(KEY);
    expect(player.exists).toBe(true);
    expect(player.time).toBeCloseTo(2, 5);

    const out = pose();
    expect(player.sampleInto(0.5, out)).toBe(true);
    expect(out.x).toBe(10);
    expect(out.y).toBeCloseTo(120, 4);
    expect(out.z).toBe(-10);
    expect(out.heading).toBeCloseTo(0.1, 4);
    expect(out.bodyYaw).toBeCloseTo(0.2, 4);
  });

  it('stores one ghost per map', () => {
    const store = memory();
    const ghost = createGhost(store.storage);
    record20Hz(ghost, 1);
    ghost.recorder.save('forest');
    expect(createGhost(store.storage).load('forest').exists).toBe(true);
    expect(createGhost(store.storage).load('desert').exists).toBe(false);
  });

  it('ends with the saved PB, not the last grid slot', () => {
    const store = memory();
    const ghost = createGhost(store.storage);
    ghost.recorder.start();
    for (let k = 0; k <= 20; k++) ghost.recorder.sample(k / GHOST_HZ, k, 0, 0, 0, 0);
    // The finish frame lands between grid slots: it extends the PB time but must
    // not invent a 21st slot, so the ghost holds its last pose to the line.
    ghost.recorder.sample(1.024, 999, 0, 0, 0, 0);
    expect(ghost.recorder.count).toBe(21);
    ghost.recorder.save(KEY);

    const player = createGhost(store.storage).load(KEY);
    expect(player.time).toBeCloseTo(1.024, 5);
    const out = pose();
    expect(player.sampleInto(1.024, out)).toBe(true);
    expect(out.x).toBe(20);
    expect(player.sampleInto(1.1, out)).toBe(false);
  });
});

describe('playback', () => {
  it('lerps between grid slots by race time', () => {
    const store = memory();
    const ghost = createGhost(store.storage);
    record20Hz(ghost, 1);
    ghost.recorder.save(KEY);
    const player = createGhost(store.storage).load(KEY);
    const out = pose();

    expect(player.sampleInto(0.125, out)).toBe(true);
    expect(out.x).toBeCloseTo(2.5, 5);
    expect(out.y).toBeCloseTo(105, 4);
    expect(out.z).toBeCloseTo(-2.5, 5);
    expect(out.heading).toBeCloseTo(0.025, 5);
    expect(out.bodyYaw).toBeCloseTo(0.05, 5);
  });

  it('takes the short way round through ±π', () => {
    const store = memory();
    const ghost = createGhost(store.storage);
    ghost.recorder.start();
    ghost.recorder.sample(0, 0, 0, 0, 3, 3);
    ghost.recorder.sample(0.05, 0, 0, 0, -3, -3);
    ghost.recorder.save(KEY);

    const player = createGhost(store.storage).load(KEY);
    const out = pose();
    expect(player.sampleInto(0.025, out)).toBe(true);
    expect(Math.abs(wrapPi(out.heading))).toBeCloseTo(Math.PI, 4);
    expect(Math.abs(wrapPi(out.bodyYaw))).toBeCloseTo(Math.PI, 4);
    // Not the long way: a naive lerp would sit at 0 and face the wrong way.
    expect(Math.abs(out.heading)).toBeGreaterThan(3);
  });

  it('does not wrap an ordinary turn', () => {
    const store = memory();
    const ghost = createGhost(store.storage);
    ghost.recorder.start();
    ghost.recorder.sample(0, 0, 0, 0, 1, 0);
    ghost.recorder.sample(0.05, 0, 0, 0, 1.4, 0);
    ghost.recorder.save(KEY);

    const out = pose();
    expect(createGhost(store.storage).load(KEY).sampleInto(0.025, out)).toBe(true);
    expect(out.heading).toBeCloseTo(1.2, 5);
  });

  it('holds the endpoints and refuses time outside the run', () => {
    const store = memory();
    const ghost = createGhost(store.storage);
    record20Hz(ghost, 1);
    ghost.recorder.save(KEY);
    const player = createGhost(store.storage).load(KEY);
    const out = pose();

    expect(player.sampleInto(-0.01, out)).toBe(false);
    expect(player.sampleInto(0, out)).toBe(true);
    expect(out.x).toBe(0);
    expect(player.sampleInto(1, out)).toBe(true);
    expect(out.x).toBe(20);
    expect(player.sampleInto(1.01, out)).toBe(false);
  });

  it('has no ghost when the map has none', () => {
    const player = createGhost(memory().storage).load(KEY);
    expect(player.exists).toBe(false);
    expect(player.time).toBe(0);
    expect(player.sampleInto(0, pose())).toBe(false);
  });
});

describe('gap to the PB ghost', () => {
  it('measures one nearest pass over the tape, on demand', () => {
    const store = memory();
    const ghost = createGhost(store.storage);
    recordLine(ghost, 2, 4);
    ghost.recorder.save(KEY);
    const player = createGhost(store.storage).load(KEY);
    const { track, calls } = lineTrack();
    expect(player.gapAt(0, 0)).toBeNull();
    expect(player.prepare(track)).toBe(true);
    expect(calls()).toBe(ghost.recorder.count);
  });

  it('gives zero against the same tape', () => {
    const player = savedPlayer(20, 4);
    expect(player.prepare(lineTrack().track)).toBe(true);
    for (const t of [0, 5, 12.25, 20]) {
      expect(player.gapAt(wrapMetres(4 * t, LAP), t)).toBeCloseTo(0, 4);
    }
  });

  it('reads a 10% slower tape as a loss of 10% of the elapsed time', () => {
    const player = savedPlayer(40, 4 / 1.1);
    expect(player.prepare(lineTrack().track)).toBe(true);
    for (const t of [5, 10, 20]) {
      expect(player.gapAt(wrapMetres(4 * t, LAP), t)).toBeCloseTo(-0.1 * t, 2);
    }
  });

  it('carries the query across the lap line', () => {
    // The tape starts 20 m short of the line and runs 20 m past it.
    const player = savedPlayer(10, 4, LAP - 20);
    expect(player.prepare(lineTrack().track)).toBe(true);
    for (const t of [0, 5, 6, 10]) {
      // The car's `s` wraps to 0 at the line; the gap must not jump by a lap.
      expect(player.gapAt(wrapMetres(LAP - 20 + 4 * t, LAP), t)).toBeCloseTo(0, 4);
    }
    expect(player.gapAt(21, 10.25)).toBeNull();
    expect(player.gapAt(LAP - 21, -0.25)).toBeNull();
  });

  it('takes a real Track for the arc lengths', () => {
    // The type check alone matters here: main.ts hands over `world.track`.
    const track = makeTestTrack({ radius: 40 });
    const store = memory();
    const ghost = createGhost(store.storage);
    ghost.recorder.start();
    for (let k = 0; k <= 20; k++) {
      const p = track.sample(20 * (k / GHOST_HZ));
      ghost.recorder.sample(k / GHOST_HZ, p.pos.x, p.pos.y, p.pos.z, 0, 0);
    }
    ghost.recorder.save(KEY);
    const player = createGhost(store.storage).load(KEY);
    expect(player.prepare(track)).toBe(true);

    const at = track.sample(10);
    const s = track.nearest(at.pos.x, at.pos.z).s;
    expect(player.gapAt(s, 0.5)).toBeCloseTo(0, 5);
  });

  it('has no gap off the tape, without a ghost, or with a bad argument', () => {
    const player = savedPlayer(10, 4);
    expect(player.prepare(lineTrack().track)).toBe(true);
    expect(player.gapAt(1000, 1)).toBeNull();
    expect(player.gapAt(Number.NaN, 1)).toBeNull();
    expect(player.gapAt(10, Number.NaN)).toBeNull();

    const none = createGhost(memory().storage).load(KEY);
    expect(none.prepare(lineTrack().track)).toBe(false);
    expect(none.gapAt(10, 1)).toBeNull();
  });
});

describe('the 240 s cap', () => {
  it('stops recording after 240 s and stops playback there', () => {
    const store = memory();
    const ghost = createGhost(store.storage);
    ghost.recorder.start();
    for (let t = 0; t <= GHOST_MAX_SECONDS + 60; t += 0.05) ghost.recorder.sample(t, t, 0, 0, 0, 0);
    expect(ghost.recorder.count).toBe(GHOST_CAPACITY);
    expect(ghost.recorder.save(KEY)).toBe(true);

    const player = createGhost(store.storage).load(KEY);
    expect(player.time).toBeCloseTo(GHOST_MAX_SECONDS, 5);
    const out = pose();
    expect(player.sampleInto(GHOST_MAX_SECONDS - 0.05, out)).toBe(true);
    expect(out.x).toBeCloseTo(GHOST_MAX_SECONDS - 0.05, 3);
    expect(player.sampleInto(GHOST_MAX_SECONDS, out)).toBe(true);
    expect(player.sampleInto(GHOST_MAX_SECONDS + 0.05, out)).toBe(false);
  });
});

describe('a corrupt or blocked store', () => {
  const bad: Array<[string, string]> = [
    ['not json', 'not json at all'],
    ['an empty string', ''],
    ['a future version', '{"v":99,"time":12,"data":"AAAA"}'],
    ['no payload', '{"v":1,"time":12}'],
    ['a non-numeric time', '{"v":1,"time":"soon","data":"AAAA"}'],
    ['a zero time', '{"v":1,"time":0,"data":"AAAA"}'],
    ['an empty payload', '{"v":1,"time":12,"data":""}'],
    ['a ragged payload', '{"v":1,"time":12,"data":"AAA="}'],
    ['a non-base64 payload', '{"v":1,"time":12,"data":"not base64 !!"}'],
    ['the wrong shape', '[1,2,3]'],
  ];

  for (const [label, raw] of bad) {
    it(`treats ${label} as no ghost`, () => {
      const player = createGhost(memory({ [ghostKey(KEY)]: raw }).storage).load(KEY);
      expect(player.exists).toBe(false);
      expect(player.sampleInto(0, pose())).toBe(false);
    });
  }

  it('rejects a payload holding a non-finite pose', () => {
    const store = memory();
    const ghost = createGhost(store.storage);
    ghost.recorder.start();
    ghost.recorder.sample(0, 1, 0, 0, 0, 0);
    ghost.recorder.sample(0.05, Number.NaN, 0, 0, 0, 0);
    ghost.recorder.save(KEY);
    expect(createGhost(store.storage).load(KEY).exists).toBe(false);
  });

  it('refuses the save when the browser store swallows a quota error', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    });
    try {
      const ghost = createGhost();
      record20Hz(ghost, 1);
      expect(ghost.recorder.save(KEY)).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('survives a store that throws', () => {
    const blocked: GhostStorage = {
      get() {
        throw new Error('denied');
      },
      set() {
        throw new Error('denied');
      },
    };
    const ghost = createGhost(blocked);
    record20Hz(ghost, 1);
    expect(ghost.recorder.save(KEY)).toBe(false);
    expect(ghost.load(KEY).exists).toBe(false);
  });

  it('falls back to the browser store without throwing when there is none', () => {
    expect(() => createGhost().load(KEY)).not.toThrow();
    expect(createGhost().load(KEY).exists).toBe(false);
  });
});

describe('allocation', () => {
  it('keeps the hot path free of allocation syntax', () => {
    const hot = ['sampleAt', 'writeSlot', 'ghostSampleInto', 'lerpAngle', 'gapFromProgress'];
    for (const name of hot) {
      const body = bodyOf(name);
      expect(body, name).not.toMatch(/new\s/);
      expect(body, name).not.toMatch(/\[\]|\{\s*\}/);
      expect(body, name).not.toMatch(/Array\.|Object\.|\.slice\(|\.subarray\(|\.map\(|\.push\(/);
      expect(body, name).not.toMatch(/=>/);
    }
  });

  it('samples and plays back into the caller’s objects', () => {
    const store = memory();
    const ghost = createGhost(store.storage);
    const recorder = ghost.recorder;
    record20Hz(ghost, 1);
    recorder.save(KEY);

    const player = createGhost(store.storage).load(KEY);
    const out = pose();
    const before = out;
    expect(player.sampleInto(0.3, out)).toBe(true);
    expect(player.sampleInto(0.7, out)).toBe(true);
    expect(out).toBe(before);
    expect(out.x).toBeCloseTo(14, 5);
  });
});
