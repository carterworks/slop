import { describe, expect, it } from 'vitest';
import {
  createCarState,
  stepCar,
  FIXED_DT,
  HANDLING,
  type CarState,
  type DriveInput,
} from './physics';
import {
  createVerticalEvents,
  stepVertical,
  LANDING,
  type VerticalEvents,
} from './vertical';
import type { SurfaceSample } from './surface';

const DT = FIXED_DT;
const COAST: DriveInput = { throttle: 0, steer: 0, brake: 0 };
const DEG = Math.PI / 180;

const speedOf = (s: CarState) => Math.hypot(s.vx, s.vz);

const atSpeed = (speed: number, z = 0, heading = 0): CarState => {
  const s = createCarState(0, z, heading);
  s.vx = Math.sin(heading) * speed;
  s.vz = Math.cos(heading) * speed;
  return s;
};

/** A straight road along +Z; `s` is the car's z. Height is the only degree of freedom. */
function surfaceOf(height: (s: number) => number): (s: number) => SurfaceSample {
  const out: SurfaceSample = {
    kind: 'road',
    height: 0,
    normalX: 0,
    normalY: 1,
    normalZ: 0,
    s: 0,
    lateral: 0,
    tangentX: 0,
    tangentZ: 1,
    roadSlope: 0,
    roadCurvatureY: 0,
  };
  const eps = 0.25;
  return (s) => {
    const h = height(s);
    const slope = (height(s + eps) - height(s - eps)) / (2 * eps);
    const inv = 1 / Math.hypot(slope, 1);
    out.s = s;
    out.height = h;
    out.roadSlope = slope;
    out.roadCurvatureY = (height(s + eps) - 2 * h + height(s - eps)) / (eps * eps);
    out.normalX = 0;
    out.normalY = inv;
    out.normalZ = -slope * inv;
    return out;
  };
}

interface Run {
  events: VerticalEvents;
  launches: number;
  landings: (VerticalEvents['landing'])[];
  airtime: number;
  peak: number;
}

function simulate(
  s: CarState,
  height: (s: number) => number,
  seconds: number,
  dt = DT,
  input: DriveInput = COAST,
  onStep?: (ev: VerticalEvents, t: number) => void,
): Run {
  const surfAt = surfaceOf(height);
  const events = createVerticalEvents();
  let launches = 0;
  let airtime = 0;
  let peak = s.y;
  const landings: (VerticalEvents['landing'])[] = [];
  for (let t = 0; t < seconds - 1e-9; t += dt) {
    stepCar(s, input, 'road', dt);
    stepVertical(s, surfAt(s.z), dt, events);
    if (s.airborne) airtime += dt;
    peak = Math.max(peak, s.y - height(s.z));
    if (events.launched) launches++;
    if (events.landed) landings.push(events.landing);
    onStep?.(events, t);
  }
  return { events, launches, landings, airtime, peak };
}

const gaussianCrest = (centre: number, width: number, height: number) => (s: number) =>
  height * Math.exp(-(((s - centre) / width) ** 2));

const smoothstep = (t: number): number => {
  const x = t < 0 ? 0 : t > 1 ? 1 : t;
  return x * x * (3 - 2 * x);
};

/** Flat, 15% ramp, then a 1.5 m lip and a smooth 4 m drop face; a built kicker. */
function kicker(s: number): number {
  if (s <= 10) return 0;
  if (s <= 20) return 0.15 * (s - 10);
  if (s <= 24) return 1.5 * (1 - smoothstep((s - 20) / 4));
  return 0;
}

function kickerWithDownhill(s: number): number {
  if (s <= 24) return kicker(s);
  return -0.05 * (s - 24);
}

/** A surface that would launch immediately at 20 m/s, for grace tests. */
const steepDrop = (s: number) => -0.1 * (s - 10) ** 2;

describe('vertical: on the ground', () => {
  it('never launches on flat ground', () => {
    const s = atSpeed(20);
    let airborne = false;
    const run = simulate(s, () => 0, 3, DT, COAST, () => {
      airborne = airborne || s.airborne;
    });
    expect(airborne).toBe(false);
    expect(run.launches).toBe(0);
    expect(s.y).toBe(0);
    expect(s.vy).toBe(0);
  });

  it('launches off a crest where v²·y″ < −g, and lands', () => {
    const s = atSpeed(20);
    const run = simulate(s, gaussianCrest(15, 4, 1), 3);
    expect(run.launches).toBeGreaterThanOrEqual(1);
    expect(run.landings.length).toBeGreaterThanOrEqual(1);
    expect(run.peak).toBeGreaterThan(0.4);
  });

  it('does not launch off a gentle crest at low speed', () => {
    const s = atSpeed(8);
    const run = simulate(s, gaussianCrest(15, 10, 1), 3);
    expect(run.launches).toBe(0);
  });

  it('launches off a kicker lip and clears the drop face', () => {
    const s = atSpeed(18);
    const run = simulate(s, kicker, 3);
    expect(run.launches).toBe(1);
    expect(run.peak).toBeGreaterThan(0.4);
    expect(run.landings).toHaveLength(1);
    expect(s.y).toBeCloseTo(kicker(s.z), 6);
  });

  it('follows the ground and carries its vertical speed on a slope', () => {
    const hill = (s: number) => 0.1 * s;
    const s = atSpeed(10);
    simulate(s, hill, 1);
    expect(s.airborne).toBe(false);
    expect(s.y).toBeCloseTo(hill(s.z), 6);
    expect(s.vy).toBeCloseTo(0.1 * s.vz, 2);
  });
});

describe('vertical: air', () => {
  it('is frame-rate independent (airtime within 5% at 120 vs 60 Hz)', () => {
    const run = (dt: number) => {
      const s = atSpeed(18);
      let flying = 0;
      let launched = false;
      let landed = false;
      simulate(s, kicker, 3, dt, COAST, (ev) => {
        if (ev.launched) launched = true;
        if (s.airborne) flying += dt;
        if (ev.landed) landed = true;
      });
      expect(launched).toBe(true);
      expect(landed).toBe(true);
      return flying;
    };
    const fast = run(1 / 120);
    const slow = run(1 / 60);
    expect(fast).toBeGreaterThan(0.4);
    expect(Math.abs(fast - slow) / fast).toBeLessThan(0.05);
  });

  it('reduces steering, preserves speed and applies no throttle accel in air', () => {
    const grounded = atSpeed(10);
    const airborne = atSpeed(10);
    airborne.airborne = true;
    airborne.y = 5;
    for (let i = 0; i < 60; i++) {
      stepCar(grounded, { throttle: 1, steer: 1, brake: 0 }, 'road', DT);
      stepCar(airborne, { throttle: 1, steer: 1, brake: 0 }, 'road', DT);
    }
    expect(speedOf(airborne)).toBeCloseTo(10, 6);
    expect(speedOf(grounded)).toBeGreaterThan(12);
    expect(Math.abs(airborne.heading)).toBeLessThan(Math.abs(grounded.heading) * 0.5);
  });

  it('eases a small nose error onto the road tangent while airborne', () => {
    const s = createCarState(0, 0, 8 * DEG);
    s.vx = 0;
    s.vz = 18;
    s.airborne = true;
    s.y = 3;
    const surfAt = surfaceOf(() => 0);
    const ev = createVerticalEvents();
    let landed = false;
    for (let i = 0; i < 120 && !landed; i++) {
      stepCar(s, COAST, 'road', DT);
      stepVertical(s, surfAt(s.z), DT, ev);
      landed = ev.landed;
    }
    expect(Math.abs(s.heading)).toBeLessThan(7 * DEG);
    expect(Math.abs(s.heading)).toBeGreaterThan(4 * DEG);
    expect(ev.landing).toBe('clean');
  });

  it('carries a slide off a lip through the flight', () => {
    const s = createCarState(0, 0, 30 * DEG);
    s.vx = 0;
    s.vz = 20;
    s.airborne = true;
    s.y = 3;
    const surfAt = surfaceOf(() => 0);
    const ev = createVerticalEvents();
    let landing: VerticalEvents['landing'] = null;
    let slipAtTouchdown = 0;
    for (let i = 0; i < 240 && !landing; i++) {
      stepCar(s, COAST, 'road', DT);
      stepVertical(s, surfAt(s.z), DT, ev);
      if (ev.landed) {
        landing = ev.landing;
        slipAtTouchdown = Math.abs(s.slip);
      }
    }
    expect(landing).toBe('sloppy');
    expect(slipAtTouchdown).toBeGreaterThan(LANDING.sloppySlip);
  });
});

describe('vertical: landings', () => {
  function dropAt(slipDeg: number, fallSpeed: number) {
    const s = createCarState(0, 0, 0);
    const a = slipDeg * DEG;
    s.vx = Math.sin(a) * 15;
    s.vz = Math.cos(a) * 15;
    s.airborne = true;
    s.y = 0.001;
    s.vy = -fallSpeed;
    const ev = createVerticalEvents();
    stepCar(s, COAST, 'road', DT);
    const before = speedOf(s);
    stepVertical(s, surfaceOf(() => 0)(0), DT, ev);
    return { s, ev, before, after: speedOf(s) };
  }

  it('classifies a small slip as clean and adds 8% speed', () => {
    const { ev, before, after, s } = dropAt(5, 4);
    expect(ev.landed).toBe(true);
    expect(ev.landing).toBe('clean');
    expect(after / before).toBeCloseTo(LANDING.cleanSpeed, 2);
    expect(s.airborne).toBe(false);
    expect(ev.hard).toBe(false);
  });

  it('classifies 10–20° as neutral and keeps speed', () => {
    const { ev, before, after } = dropAt(17, 4);
    expect(ev.landing).toBe('neutral');
    expect(after).toBeCloseTo(before, 6);
  });

  it('classifies a big slip as sloppy: 20% speed loss and half grip', () => {
    const { ev, before, after, s } = dropAt(40, 4);
    expect(ev.landing).toBe('sloppy');
    expect(after / before).toBeCloseTo(LANDING.sloppySpeed, 2);
    expect(s.landGripTimer).toBeCloseTo(LANDING.sloppyGripTime, 6);
  });

  it('halves grip on a sloppy landing, so the car slides for 0.4 s', () => {
    const make = (timer: number) => {
      const s = createCarState(0, 0, 0);
      s.vx = Math.sin(0.3) * 8;
      s.vz = Math.cos(0.3) * 8;
      s.landGripTimer = timer;
      return s;
    };
    const sloppy = make(LANDING.sloppyGripTime);
    const clean = make(0);
    for (let i = 0; i < 6; i++) {
      stepCar(sloppy, COAST, 'road', DT);
      stepCar(clean, COAST, 'road', DT);
    }
    const lateral = (s: CarState) => Math.abs(s.vx * -Math.cos(s.heading) + s.vz * Math.sin(s.heading));
    expect(lateral(sloppy)).toBeGreaterThan(lateral(clean) * 1.15);
    expect(sloppy.landGripTimer).toBeLessThan(LANDING.sloppyGripTime);
  });

  it('flags a hard landing only above a standard kicker’s impact', () => {
    const soft = dropAt(5, 4);
    expect(soft.ev.hard).toBe(false);
    expect(soft.ev.impact).toBeCloseTo(4 + 13 * DT, 1);

    let kickerImpact = 0;
    let kickerHard = false;
    const run = simulate(atSpeed(HANDLING.topSpeed.road), kicker, 3, DT, COAST, (ev) => {
      if (ev.landed) {
        kickerImpact = ev.impact;
        kickerHard = ev.hard;
      }
    });
    expect(run.landings).toHaveLength(1);
    expect(kickerImpact).toBeGreaterThan(6);
    expect(kickerImpact).toBeLessThan(LANDING.hardImpact);
    expect(kickerHard).toBe(false);

    const hard = dropAt(5, 12);
    expect(hard.ev.hard).toBe(true);
    expect(hard.ev.impact).toBeGreaterThan(LANDING.hardImpact);
  });

  it('sets vy to the ground’s vertical speed on touchdown', () => {
    const slope = (s: number) => -0.1 * s;
    const s = atSpeed(10, 0);
    s.airborne = true;
    s.y = slope(0) + 0.05;
    s.vy = -1;
    const ev = createVerticalEvents();
    for (let i = 0; i < 30 && s.airborne; i++) {
      stepCar(s, COAST, 'road', DT);
      stepVertical(s, surfaceOf(slope)(s.z), DT, ev);
    }
    expect(ev.landed).toBe(true);
    expect(s.vy).toBeCloseTo(-0.1 * 10, 0);
    expect(s.airborne).toBe(false);
  });

  it('does not re-hop down a downhill run-out', () => {
    const s = atSpeed(18);
    const run = simulate(s, kickerWithDownhill, 4);
    expect(run.launches).toBe(1);
    expect(run.landings).toHaveLength(1);
  });

  it('grants 0.2 s of grace after a landing, so no lip is caught', () => {
    const s = atSpeed(20, 10);
    s.y = steepDrop(10);
    s.vy = -0.4;
    s.landTimer = LANDING.grace;
    let launchedAt = -1;
    let t = 0;
    for (; t < 0.15 - 1e-9; t += DT) {
      stepCar(s, COAST, 'road', DT);
      stepVertical(s, surfaceOf(steepDrop)(s.z), DT, createVerticalEvents());
      expect(s.airborne).toBe(false);
    }
    for (; t < 0.6; t += DT) {
      stepCar(s, COAST, 'road', DT);
      const ev = createVerticalEvents();
      stepVertical(s, surfaceOf(steepDrop)(s.z), DT, ev);
      if (ev.launched && launchedAt < 0) launchedAt = t;
    }
    expect(launchedAt).toBeGreaterThanOrEqual(0.15);
    expect(launchedAt).toBeLessThanOrEqual(0.4);
  });
});

describe('vertical: events and determinism', () => {
  it('resets the caller-owned events on every call', () => {
    const s = atSpeed(10);
    const ev = createVerticalEvents();
    ev.launched = true;
    ev.landed = true;
    ev.landing = 'sloppy';
    ev.impact = 9;
    ev.hard = true;
    stepVertical(s, surfaceOf(() => 0)(0), DT, ev);
    expect(ev.launched).toBe(false);
    expect(ev.landed).toBe(false);
    expect(ev.landing).toBeNull();
    expect(ev.impact).toBe(0);
    expect(ev.hard).toBe(false);
  });

  it('is deterministic for the same inputs', () => {
    const wobble = (s: number) => 0.4 * Math.sin(s * 0.2) + 0.1 * Math.cos(s * 0.7);
    const a = atSpeed(16);
    const b = atSpeed(16);
    const ea = createVerticalEvents();
    const eb = createVerticalEvents();
    for (let i = 0; i < 600; i++) {
      stepCar(a, { throttle: i % 120 < 60 ? 0.7 : 0, steer: Math.sin(i / 30), brake: 0 }, 'road', DT);
      stepCar(b, { throttle: i % 120 < 60 ? 0.7 : 0, steer: Math.sin(i / 30), brake: 0 }, 'road', DT);
      stepVertical(a, surfaceOf(wobble)(a.z), DT, ea);
      stepVertical(b, surfaceOf(wobble)(b.z), DT, eb);
    }
    expect(a).toEqual(b);
    expect(ea).toEqual(eb);
    expect(Number.isFinite(a.y)).toBe(true);
  });
});
