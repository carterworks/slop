import { describe, expect, it } from 'vitest';
import { formatTime } from './raceHud';
import {
  createRace,
  type Race,
  type RaceConfig,
  type RaceEvent,
  type RaceFrame,
  type RaceStorage,
} from './race';

const L = 300;
const PAR = 30;
const KEY = 'map:forest';

function cfg(over: Partial<RaceConfig> = {}): RaceConfig {
  return { trackLength: L, parSeconds: PAR, ...over };
}

function memory(init: Record<string, string> = {}): { storage: RaceStorage; writes: number } {
  const data = new Map(Object.entries(init));
  const box = {
    writes: 0,
    storage: {
      get: (k: string) => data.get(k) ?? null,
      set: (k: string, v: string) => {
        data.set(k, v);
        box.writes++;
      },
    },
  };
  return box;
}

const ROAD: RaceFrame = {
  s: 0,
  lateral: 0,
  kind: 'road',
  speed: 15,
  drifting: false,
  slip: 0,
  airborne: false,
  hit: false,
};

function frame(over: Partial<RaceFrame> = {}): RaceFrame {
  return { ...ROAD, ...over };
}

function go(race: Race): void {
  race.update(2, frame({ speed: 0 }));
  expect(race.phase).toBe('racing');
}

function drain(race: Race): RaceEvent[] {
  const out: RaceEvent[] = [];
  for (;;) {
    const e = race.events.poll();
    if (!e) break;
    out.push({ type: e.type, value: e.value });
  }
  return out;
}

function kinds(events: RaceEvent[]): string[] {
  return events.map((e) => e.type);
}

/** Drives `distance` metres forward in 1 m steps, wrapping at the line. */
function drive(race: Race, from: number, distance: number, speed = 15, over: Partial<RaceFrame> = {}): number {
  const dt = 1 / speed;
  let s = from;
  for (let i = 0; i < distance; i++) {
    s = (s + 1) % L;
    race.update(dt, frame({ s, speed, ...over }));
  }
  return s;
}

function finishIn(seconds: number, over: Partial<RaceConfig> = {}): Race {
  const race = createRace(cfg(over));
  go(race);
  const speed = L / seconds;
  const dt = seconds / L;
  let s = 0;
  for (let i = 0; i < L; i++) {
    s = (s + 1) % L;
    race.update(dt, frame({ s, speed }));
  }
  return race;
}

/** Seconds back out of the HUD's `m:ss.cc` clock; a whole centisecond is lossless. */
function clockSeconds(text: string): number {
  const match = /^(\d+):(\d\d)\.(\d\d)$/.exec(text);
  if (!match) throw new Error(`race: unreadable clock "${text}"`);
  return Number(match[1]) * 60 + Number(match[2]) + Number(match[3]) / 100;
}

describe('countdown', () => {
  it('locks the controls, counts down, then starts the clock on GO', () => {
    const race = createRace(cfg());
    expect(race.phase).toBe('countdown');
    expect(race.controlsLocked).toBe(true);
    expect(race.countdown).toBeCloseTo(1.5, 6);

    race.update(0.5, frame({ speed: 0 }));
    expect(race.countdown).toBeCloseTo(1, 6);
    expect(race.phase).toBe('countdown');
    expect(race.controlsLocked).toBe(true);
    expect(race.time).toBe(0);
    expect(drain(race)).toEqual([]);

    race.update(0.6, frame({ speed: 0 }));
    expect(race.phase).toBe('countdown');

    race.update(0.4, frame({ speed: 0 }));
    expect(race.phase).toBe('racing');
    expect(race.controlsLocked).toBe(false);
    expect(race.time).toBe(0);
    expect(kinds(drain(race))).toEqual(['go']);

    race.update(0.1, frame({ s: 1, speed: 10 }));
    expect(race.time).toBeCloseTo(0.1, 6);
  });

  it('does not count distance covered before GO', () => {
    const race = createRace(cfg());
    race.update(1, frame({ s: 40, speed: 0 }));
    race.update(1, frame({ s: 50, speed: 0 }));
    expect(race.phase).toBe('racing');
    drive(race, 50, 50);
    expect(race.lap).toBe(1);
    expect(race.progress).toBeCloseTo(50, 6);
  });
});

describe('lap progress', () => {
  it('counts one lap after a full forward loop', () => {
    const race = createRace(cfg());
    go(race);
    drive(race, 0, 200);
    expect(race.lap).toBe(1);
    expect(race.phase).toBe('racing');
    expect(race.progress).toBeCloseTo(200, 6);

    drive(race, 200, 100);
    expect(race.phase).toBe('finished');
    expect(race.lap).toBe(1);
    expect(race.valid).toBe(true);
    expect(race.time).toBeCloseTo(20, 6);
    expect(race.medal).toBe('gold');
    expect(race.bestTime).toBeCloseTo(20, 6);
  });

  it('measures a full lap from a start exactly on the line', () => {
    const race = createRace(cfg());
    go(race);
    drive(race, 0, 299);
    expect(race.phase).toBe('racing');
    expect(race.progress).toBeCloseTo(299, 6);
    drive(race, 299, 1);
    expect(race.phase).toBe('finished');
    expect(race.time).toBeCloseTo(20, 6);
  });

  it('wraps progress across the start line without losing distance', () => {
    const race = createRace(cfg());
    go(race);
    drive(race, 0, 290);
    expect(race.progress).toBeCloseTo(290, 6);
    const s = drive(race, 290, 5);
    expect(s).toBe(295);
    expect(race.progress).toBeCloseTo(295, 6);
    expect(race.phase).toBe('racing');
    expect(race.lap).toBe(1);
  });

  it('does not count a lap when reversing across the line', () => {
    const race = createRace(cfg());
    go(race);
    drive(race, 0, 100);
    let s = 100;
    for (let i = 0; i < 101; i++) {
      s = (s - 1 + L) % L;
      race.update(1 / 15, frame({ s, speed: 15 }));
    }
    expect(s).toBe(299);
    expect(race.progress).toBeCloseTo(-1, 6);
    expect(race.lap).toBe(1);
    expect(race.phase).toBe('racing');
    expect(kinds(drain(race))).not.toContain('lap');
    expect(race.valid).toBe(true);
  });

  it('supports multi-lap runs', () => {
    const race = createRace(cfg({ laps: 2 }));
    go(race);
    drive(race, 0, 300);
    expect(race.phase).toBe('racing');
    expect(race.lap).toBe(2);
    expect(race.progress).toBeCloseTo(0, 6);
    drive(race, 0, 300);
    expect(race.phase).toBe('finished');
    expect(race.lap).toBe(2);
    expect(race.time).toBeCloseTo(40, 6);
  });
});

describe('cuts', () => {
  it('invalidates a lap that skips a sector, with no medal or PB', () => {
    const box = memory();
    const race = createRace(cfg(), box.storage, KEY);
    go(race);
    drive(race, 0, 150);
    race.update(1 / 15, frame({ s: 250, speed: 15 }));
    expect(race.valid).toBe(false);

    drive(race, 250, 50);
    expect(race.phase).toBe('finished');
    expect(race.valid).toBe(false);
    expect(race.medal).toBeNull();
    expect(race.bestTime).toBeNull();
    expect(box.writes).toBe(0);
  });

  it('invalidates a jump across more than one sector boundary', () => {
    const race = createRace(cfg());
    go(race);
    drive(race, 0, 90);
    race.update(1 / 15, frame({ s: 230, speed: 15 }));
    expect(race.valid).toBe(false);
  });

  it('keeps a line that cuts inside a sector legal', () => {
    const race = createRace(cfg());
    go(race);
    drive(race, 0, 90);
    race.update(1 / 15, frame({ s: 95, speed: 15 }));
    expect(race.valid).toBe(true);
  });
});

describe('splits', () => {
  it('reports deltas against the stored PB splits', () => {
    const box = memory({ [KEY]: JSON.stringify({ time: 20, splits: [6, 12] }) });
    const race = createRace(cfg(), box.storage, KEY);
    expect(race.bestTime).toBeCloseTo(20, 6);
    go(race);
    drive(race, 0, 100);
    expect(race.lastSplitDelta).toBeCloseTo(100 / 15 - 6, 6);
    expect(drain(race).filter((e) => e.type === 'split')).toHaveLength(1);

    drive(race, 100, 100);
    expect(race.lastSplitDelta).toBeCloseTo(200 / 15 - 12, 6);
  });

  it('compares against the gold pace when there is no PB', () => {
    const race = createRace(cfg());
    go(race);
    drive(race, 0, 100);
    // Gold is 29.55 s over three sectors, so sector 1's gold pace is 9.85 s.
    expect(race.lastSplitDelta).toBeCloseTo(100 / 15 - 9.85, 6);
    const split = drain(race).find((e) => e.type === 'split');
    expect(split?.value).toBeCloseTo(100 / 15 - 9.85, 6);
  });

  it('spreads the gold pace over every sector of a multi-lap run', () => {
    const race = createRace(cfg({ laps: 2 }));
    go(race);
    drive(race, 0, 100); // boundary 1 of 6
    expect(race.lastSplitDelta).toBeCloseTo(100 / 15 - 29.55 / 6, 6);
  });

  it('ignores a corrupt stored PB', () => {
    const box = memory({ [KEY]: '{nope' });
    const race = createRace(cfg(), box.storage, KEY);
    expect(race.bestTime).toBeNull();
    expect(race.previousBest).toBeNull();
  });
});

describe('targets', () => {
  it('exposes the medal cut-offs without allocating a new object', () => {
    const race = createRace(cfg());
    expect(race.medalTimes.gold).toBeCloseTo(29.55, 6);
    expect(race.medalTimes.silver).toBeCloseTo(30.9, 6);
    expect(race.medalTimes.bronze).toBeCloseTo(33.9, 6);
    expect(race.medalTimes.gold).toBeLessThan(race.medalTimes.silver);
    expect(race.medalTimes.silver).toBeLessThan(race.medalTimes.bronze);
    expect(race.medalTimes).toBe(race.medalTimes);
  });

  it('rounds every medal line to a whole centisecond so the card agrees with the clock', () => {
    for (const parSeconds of [77.7, 75.62, 30]) {
      const { gold, silver, bronze } = createRace(cfg({ parSeconds })).medalTimes;
      for (const line of [gold, silver, bronze]) {
        expect(clockSeconds(formatTime(line))).toBeCloseTo(line, 6);
      }
    }
  });

  it('sets the forest gold line at 76.53 and banks a 76.53 s lap as gold', () => {
    const race = createRace(cfg({ parSeconds: 77.7 }));
    expect(race.medalTimes.gold).toBe(76.53);
    expect(race.medalTimes.silver).toBe(80.03);
    expect(race.medalTimes.bronze).toBe(87.8);
    const run = finishIn(76.53, { parSeconds: 77.7 });
    expect(run.medal).toBe('gold');
  });

  it('remembers the PB the run replaced, and the one it kept', () => {
    const box = memory({ [KEY]: JSON.stringify({ time: 25, splits: [8, 17] }) });
    const race = createRace(cfg(), box.storage, KEY);
    expect(race.previousBest).toBeCloseTo(25, 6);
    go(race);
    drive(race, 0, 300);
    expect(race.bestTime).toBeCloseTo(20, 6);
    expect(race.previousBest).toBeCloseTo(25, 6);

    race.restart();
    expect(race.previousBest).toBeCloseTo(20, 6);
  });

  it('keeps the stored PB as the previous best when the run is slower', () => {
    const box = memory({ [KEY]: JSON.stringify({ time: 10, splits: [3, 6] }) });
    const race = createRace(cfg(), box.storage, KEY);
    go(race);
    drive(race, 0, 300);
    expect(race.time).toBeCloseTo(20, 6);
    expect(race.bestTime).toBeCloseTo(10, 6);
    expect(race.previousBest).toBeCloseTo(10, 6);
  });
});

describe('medals', () => {
  it('awards gold, silver and bronze at the par multiples', () => {
    expect(finishIn(29.4).medal).toBe('gold');
    expect(finishIn(29.8).medal).toBe('silver');
    expect(finishIn(30.85).medal).toBe('silver');
    expect(finishIn(30.95).medal).toBe('bronze');
    expect(finishIn(33.9).medal).toBe('bronze');
    expect(finishIn(34).medal).toBeNull();
    expect(finishIn(40).medal).toBeNull();
  });

  it('does not award a medal for an invalid lap even if it is fast', () => {
    const race = createRace(cfg());
    go(race);
    drive(race, 0, 150);
    race.update(1 / 100, frame({ s: 260, speed: 100 }));
    drive(race, 260, 40, 100);
    expect(race.phase).toBe('finished');
    expect(race.valid).toBe(false);
    expect(race.medal).toBeNull();
  });
});

describe('personal best', () => {
  it('saves a valid PB under the map key and reloads it', () => {
    const box = memory();
    const race = createRace(cfg(), box.storage, KEY);
    go(race);
    drive(race, 0, 300);
    expect(drain(race).map((e) => e.type)).toContain('pb');
    expect(box.writes).toBe(1);

    const stored = JSON.parse(box.storage.get(KEY)!) as { time: number; splits: number[] };
    expect(stored.time).toBeCloseTo(20, 6);
    expect(stored.splits).toHaveLength(2);
    expect(stored.splits[0]!).toBeCloseTo(100 / 15, 6);

    const again = createRace(cfg(), box.storage, KEY);
    expect(again.bestTime).toBeCloseTo(20, 6);
    expect(again.medal).toBeNull();
  });

  it('does not overwrite a faster PB', () => {
    const box = memory({ [KEY]: JSON.stringify({ time: 10, splits: [3, 6] }) });
    const race = createRace(cfg(), box.storage, KEY);
    go(race);
    drive(race, 0, 300);
    expect(race.bestTime).toBeCloseTo(10, 6);
    expect(kinds(drain(race))).not.toContain('pb');
    expect(box.writes).toBe(0);
  });
});

describe('drift best', () => {
  const SLIDE = { drifting: true, slip: 0.5 };
  /** A whole lap at 15 m/s with the car half sideways: 150 points a second for 20 s. */
  const LAP_DRIFT = 3000;

  it('stores the best drift total beside the PB in the same record', () => {
    const box = memory();
    const race = createRace(cfg(), box.storage, KEY);
    go(race);
    drive(race, 0, L, 15, SLIDE);
    expect(race.driftScore).toBeCloseTo(LAP_DRIFT, 6);
    expect(race.bestDrift).toBeCloseTo(LAP_DRIFT, 6);
    expect(box.writes).toBe(1);

    const stored = JSON.parse(box.storage.get(KEY)!) as {
      time: number;
      drift: number;
      splits: number[];
    };
    expect(stored.time).toBeCloseTo(20, 6);
    expect(stored.drift).toBeCloseTo(LAP_DRIFT, 6);
    expect(stored.splits).toHaveLength(2);

    const again = createRace(cfg(), box.storage, KEY);
    expect(again.bestDrift).toBeCloseTo(LAP_DRIFT, 6);
    expect(again.driftScore).toBe(0);
  });

  it('reads an old record with no drift total', () => {
    const box = memory({ [KEY]: JSON.stringify({ time: 20, splits: [6, 12] }) });
    const race = createRace(cfg(), box.storage, KEY);
    expect(race.bestTime).toBeCloseTo(20, 6);
    expect(race.bestDrift).toBe(0);
    expect(race.previousBestDrift).toBe(0);
  });

  it('saves a better drift total even when the time is no PB', () => {
    const box = memory({ [KEY]: JSON.stringify({ time: 10, splits: [3, 6], drift: 50 }) });
    const race = createRace(cfg(), box.storage, KEY);
    go(race);
    drive(race, 0, L, 15, SLIDE);
    expect(box.writes).toBe(1);
    const stored = JSON.parse(box.storage.get(KEY)!) as {
      time: number;
      drift: number;
      splits: number[];
    };
    expect(stored.time).toBeCloseTo(10, 6);
    expect(stored.drift).toBeCloseTo(LAP_DRIFT, 6);
    expect(stored.splits).toEqual([3, 6]);
    expect(race.previousBestDrift).toBe(50);
  });

  it('keeps a bigger stored drift total', () => {
    const box = memory({ [KEY]: JSON.stringify({ time: 10, splits: [3, 6], drift: 9000 }) });
    const race = createRace(cfg(), box.storage, KEY);
    go(race);
    drive(race, 0, L, 15, SLIDE);
    expect(box.writes).toBe(0);
    expect(race.bestDrift).toBeCloseTo(9000, 6);
    expect(race.previousBestDrift).toBeCloseTo(9000, 6);
  });

  it('does not save the drift total of a cut lap', () => {
    const box = memory();
    const race = createRace(cfg(), box.storage, KEY);
    go(race);
    drive(race, 0, 150, 15, SLIDE);
    race.update(1 / 15, frame({ s: 250, speed: 15 }));
    drive(race, 250, 50, 15, SLIDE);
    expect(race.valid).toBe(false);
    expect(race.driftScore).toBeGreaterThan(0);
    expect(race.bestDrift).toBe(0);
    expect(box.writes).toBe(0);
  });

  it('recovers a drift-only record and ignores a corrupt total', () => {
    const only = memory({ [KEY]: JSON.stringify({ drift: 640 }) });
    const race = createRace(cfg(), only.storage, KEY);
    expect(race.bestTime).toBeNull();
    expect(race.bestDrift).toBe(640);

    const bad = memory({ [KEY]: JSON.stringify({ time: 20, splits: [], drift: 'lots' }) });
    const other = createRace(cfg(), bad.storage, KEY);
    expect(other.bestTime).toBeCloseTo(20, 6);
    expect(other.bestDrift).toBe(0);
  });

  it('moves the drift best into the previous best on restart', () => {
    const race = createRace(cfg());
    go(race);
    drive(race, 0, L, 15, SLIDE);
    expect(race.previousBestDrift).toBe(0);
    race.restart();
    expect(race.bestDrift).toBeCloseTo(LAP_DRIFT, 6);
    expect(race.previousBestDrift).toBeCloseTo(LAP_DRIFT, 6);
  });
});

describe('auto-reset', () => {
  it('requests a reset after 2.5 s off in the deep', () => {
    const race = createRace(cfg());
    go(race);
    for (let i = 0; i < 4; i++) race.update(0.5, frame({ s: i, speed: 10, kind: 'deep' }));
    expect(race.resetRequested).toBe(false);
    race.update(0.5, frame({ s: 5, speed: 10, kind: 'deep' }));
    expect(race.resetRequested).toBe(true);
    expect(race.time).toBeCloseTo(2.5, 6);
    expect(kinds(drain(race))).toContain('reset');

    race.ackReset();
    expect(race.resetRequested).toBe(false);
  });

  it('clears the deep timer on the shoulder', () => {
    const race = createRace(cfg());
    go(race);
    for (let i = 0; i < 4; i++) race.update(0.5, frame({ s: i, speed: 10, kind: 'deep' }));
    race.update(0.5, frame({ s: 5, speed: 10, kind: 'shoulder' }));
    race.update(0.5, frame({ s: 6, speed: 10, kind: 'deep' }));
    expect(race.resetRequested).toBe(false);
  });

  it('requests a reset after 2 s below walking pace', () => {
    const race = createRace(cfg());
    go(race);
    for (let i = 0; i < 3; i++) race.update(0.5, frame({ s: 0, speed: 0.5 }));
    expect(race.resetRequested).toBe(false);
    race.update(0.5, frame({ s: 0, speed: 0.9 }));
    expect(race.resetRequested).toBe(true);

    race.ackReset();
    race.update(0.5, frame({ s: 0, speed: 10 }));
    expect(race.resetRequested).toBe(false);
  });

  it('only asks once until acknowledged', () => {
    const race = createRace(cfg());
    go(race);
    for (let i = 0; i < 6; i++) race.update(0.5, frame({ s: 0, speed: 0 }));
    expect(drain(race).filter((e) => e.type === 'reset')).toHaveLength(1);
  });

  it('does not fire during the countdown', () => {
    const race = createRace(cfg());
    race.update(1, frame({ speed: 0, kind: 'deep' }));
    expect(race.resetRequested).toBe(false);
  });
});

describe('drift score', () => {
  it('scores sideways metres at the speed band and combo', () => {
    const race = createRace(cfg());
    go(race);
    // 15 m/s × half a sideways fraction × band 2 × 10 points = 150 a second.
    for (let i = 0; i < 10; i++) {
      race.update(0.1, frame({ speed: 15, slip: 0.5, drifting: true }));
    }
    expect(race.driftPending).toBeCloseTo(150, 6);
    expect(race.driftScore).toBe(0);

    race.update(0.1, frame({ speed: 15, drifting: false }));
    expect(race.driftPending).toBe(0);
    expect(race.driftScore).toBeCloseTo(150, 6);
    expect(drain(race).find((e) => e.type === 'driftBanked')?.value).toBeCloseTo(150, 6);
  });

  it('rewards angle and speed, ignoring the slip sign', () => {
    const race = createRace(cfg());
    go(race);
    race.update(1, frame({ speed: 20, slip: 0.5, drifting: true }));
    expect(race.driftPending).toBeCloseTo(300, 6);
    race.update(1, frame({ speed: 20, slip: 0.5, drifting: true }));
    expect(race.driftPending).toBeCloseTo(600, 6);
    // Same time and speed, twice the angle: twice the score.
    const sideways = createRace(cfg());
    go(sideways);
    sideways.update(1, frame({ speed: 20, slip: -1, drifting: true }));
    expect(sideways.driftPending).toBeCloseTo(600, 6);
  });

  it('uses the speed bands', () => {
    const slow = createRace(cfg());
    go(slow);
    slow.update(1, frame({ speed: 11, slip: 0.5, drifting: true }));
    expect(slow.driftPending).toBeCloseTo(55, 6);
    slow.update(0.1, frame({ speed: 11, drifting: false }));
    expect(slow.driftScore).toBeCloseTo(55, 6);

    const fast = createRace(cfg());
    go(fast);
    fast.update(1, frame({ speed: 18, slip: 0.5, drifting: true }));
    expect(fast.driftPending).toBeCloseTo(270, 6);
  });

  it('clamps the sideways fraction so a huge slip cannot inflate the score', () => {
    const race = createRace(cfg());
    go(race);
    race.update(1, frame({ speed: 20, slip: 4, drifting: true }));
    expect(race.driftPending).toBeCloseTo(600, 6);
  });

  it('banks hundreds for one good corner', () => {
    const race = createRace(cfg());
    go(race);
    // 1.5 s at 20 m/s holding 20° of slip: 720 points, without a combo.
    for (let i = 0; i < 15; i++) {
      race.update(0.1, frame({ speed: 20, slip: 0.8, drifting: true }));
    }
    expect(race.driftPending).toBeCloseTo(720, 6);
    race.update(0.05, frame({ speed: 20, drifting: false }));
    expect(race.driftScore).toBeCloseTo(720, 6);
  });

  it('raises the combo for chained banks, capped at five', () => {
    const race = createRace(cfg());
    go(race);
    for (let i = 0; i < 7; i++) {
      race.update(1, frame({ speed: 20, slip: 0.5, drifting: true }));
      expect(race.driftCombo).toBe(Math.min(i + 1, 5));
      race.update(0.05, frame({ speed: 20, drifting: false }));
      race.update(0.5, frame({ speed: 20, drifting: false }));
    }
    expect(race.driftScore).toBeCloseTo(300 * (1 + 2 + 3 + 4 + 5 + 5 + 5), 6);
  });

  it('drops the combo after two seconds without a bank', () => {
    const race = createRace(cfg());
    go(race);
    race.update(1, frame({ speed: 20, slip: 0.5, drifting: true }));
    race.update(0.05, frame({ speed: 20, drifting: false }));
    expect(race.driftCombo).toBe(1);
    race.update(1, frame({ speed: 20, drifting: false }));
    race.update(1, frame({ speed: 20, slip: 0.5, drifting: true }));
    expect(race.driftCombo).toBe(2);
    race.update(0.05, frame({ speed: 20, drifting: false }));
    race.update(2.5, frame({ speed: 20, drifting: false }));
    expect(race.driftCombo).toBe(1);
    race.update(1, frame({ speed: 20, slip: 0.5, drifting: true }));
    expect(race.driftCombo).toBe(1);
  });

  it('loses pending and the combo on a spin', () => {
    const race = createRace(cfg());
    go(race);
    race.update(1, frame({ speed: 20, slip: 0.5, drifting: true }));
    race.update(0.05, frame({ speed: 20, drifting: false }));
    race.update(1, frame({ speed: 20, slip: 0.5, drifting: true }));
    expect(race.driftCombo).toBe(2);
    expect(race.driftPending).toBeCloseTo(600, 6);

    race.update(0.1, frame({ speed: 10, drifting: true, spun: true }));
    expect(race.driftPending).toBe(0);
    expect(race.driftCombo).toBe(1);
    expect(race.driftScore).toBeCloseTo(300, 6);
    expect(kinds(drain(race))).toContain('driftLost');
  });

  it('loses pending on deep off-road and a sloppy landing', () => {
    const deep = createRace(cfg());
    go(deep);
    deep.update(1, frame({ speed: 15, slip: 0.5, drifting: true }));
    deep.update(0.1, frame({ speed: 15, slip: 0.5, drifting: true, kind: 'deep' }));
    expect(deep.driftPending).toBe(0);
    expect(deep.driftCombo).toBe(1);

    const landing = createRace(cfg());
    go(landing);
    landing.update(1, frame({ speed: 15, slip: 0.5, drifting: true }));
    landing.update(0.1, frame({ speed: 15, drifting: false, landedSloppy: true }));
    expect(landing.driftPending).toBe(0);
    expect(landing.driftScore).toBe(0);
    expect(kinds(drain(landing))).toContain('driftLost');
  });

  it('loses pending on a solid prop hit, even mid-slide', () => {
    const race = createRace(cfg());
    go(race);
    race.update(1, frame({ speed: 20, slip: 0.5, drifting: true }));
    expect(race.driftPending).toBeCloseTo(300, 6);

    race.update(0.1, frame({ speed: 20, slip: 0.5, drifting: true, hit: true }));
    expect(race.driftPending).toBe(0);
    expect(race.driftCombo).toBe(1);
    expect(race.driftScore).toBe(0);
    expect(kinds(drain(race))).toContain('driftLost');
  });

  it('keeps the drift through frames without a solid hit', () => {
    const race = createRace(cfg());
    go(race);
    race.update(1, frame({ speed: 20, slip: 0.5, drifting: true }));
    race.update(0.1, frame({ speed: 20, slip: 0.5, drifting: true, hit: false }));
    expect(race.driftPending).toBeCloseTo(330, 6);
    expect(kinds(drain(race))).not.toContain('driftLost');
  });

  it('does not score outside the racing phase', () => {
    const race = createRace(cfg());
    race.update(1, frame({ speed: 20, drifting: true }));
    expect(race.driftPending).toBe(0);
    race.update(1, frame({ speed: 20, drifting: false }));
    expect(race.driftScore).toBe(0);
  });
});

describe('restart', () => {
  it('returns to the countdown and clears the run but keeps the PB', () => {
    const box = memory();
    const race = createRace(cfg(), box.storage, KEY);
    go(race);
    drive(race, 0, 150, 15, { drifting: true });
    drive(race, 150, 150);
    expect(race.phase).toBe('finished');
    const best = race.bestTime!;
    expect(best).toBeGreaterThan(0);

    race.restart();
    expect(race.phase).toBe('countdown');
    expect(race.controlsLocked).toBe(true);
    expect(race.countdown).toBeCloseTo(1.5, 6);
    expect(race.time).toBe(0);
    expect(race.lap).toBe(1);
    expect(race.progress).toBe(0);
    expect(race.medal).toBeNull();
    expect(race.driftScore).toBe(0);
    expect(race.bestTime).toBeCloseTo(best, 6);
    expect(drain(race)).toEqual([]);
  });
});
