import { describe, expect, it } from 'vitest';
import { createInputCore } from '../game/input';
import {
  createCarState,
  createStepper,
  stepCar,
  FIXED_DT,
  HANDLING,
  MAX_SUBSTEPS,
  type CarState,
  type DriveInput,
  type SurfaceKind,
} from './physics';

const DT = FIXED_DT;
const COAST: DriveInput = { throttle: 0, steer: 0, brake: 0 };
const surf = (throttle = 0, steer = 0, brake = 0): DriveInput => ({
  throttle,
  steer,
  brake,
});

const speedOf = (s: CarState) => Math.hypot(s.vx, s.vz);
const degrees = (rad: number) => (rad * 180) / Math.PI;

function run(
  s: CarState,
  st: ReturnType<typeof createStepper>,
  seconds: number,
  input: DriveInput,
  surface: SurfaceKind = 'road',
  frame = 1 / 60,
): void {
  for (let t = 0; t < seconds - 1e-9; t += frame) {
    st.advance(s, input, surface, frame);
  }
}

function atSpeed(speed: number, heading = 0): CarState {
  const s = createCarState(0, 0, heading);
  s.vx = Math.sin(heading) * speed;
  s.vz = Math.cos(heading) * speed;
  return s;
}

describe('heading convention', () => {
  it('forward = (sin θ, 0, cos θ) and right = cross(forward, +Y)', () => {
    const theta = 0.7;
    const f = { x: Math.sin(theta), z: Math.cos(theta) };
    const r = { x: -Math.cos(theta), z: Math.sin(theta) };
    expect(r.x).toBeCloseTo(-f.z, 12);
    expect(r.z).toBeCloseTo(f.x, 12);

    const along = createCarState(0, 0, theta);
    along.vx = f.x * 10;
    along.vz = f.z * 10;
    stepCar(along, COAST, 'road', DT);
    expect(along.slip).toBeCloseTo(0, 6);

    const toRight = createCarState(0, 0, theta);
    toRight.vx = f.x * Math.cos(0.3) * 10 + r.x * Math.sin(0.3) * 10;
    toRight.vz = f.z * Math.cos(0.3) * 10 + r.z * Math.sin(0.3) * 10;
    stepCar(toRight, COAST, 'road', DT);
    expect(toRight.slip).toBeCloseTo(0.3, 1);
  });
});

describe('drive', () => {
  it('accelerates 0 → 20 m/s in about 2.3 s on the road', () => {
    const s = createCarState(0, 0, 0);
    const st = createStepper();
    let t = 0;
    while (speedOf(s) < 20 && t < 10) {
      st.advance(s, surf(1), 'road', DT);
      t += DT;
    }
    expect(speedOf(s)).toBeGreaterThanOrEqual(20);
    expect(t).toBeGreaterThan(2.0);
    expect(t).toBeLessThan(2.7);
  });

  it('approaches the road top speed and never exceeds it', () => {
    const s = createCarState(0, 0, 0);
    const st = createStepper();
    let peak = 0;
    for (let t = 0; t < 20; t += 1 / 60) {
      st.advance(s, surf(1), 'road', 1 / 60);
      peak = Math.max(peak, speedOf(s));
    }
    expect(peak).toBeLessThanOrEqual(HANDLING.topSpeed.road);
    expect(speedOf(s)).toBeGreaterThan(HANDLING.topSpeed.road - 0.5);
  });

  it('tops out at the per-surface speed', () => {
    for (const surface of ['road', 'shoulder', 'deep'] as SurfaceKind[]) {
      const s = createCarState(0, 0, 0);
      run(s, createStepper(), 40, surf(1), surface);
      expect(speedOf(s)).toBeCloseTo(HANDLING.topSpeed[surface], 1);
    }
  });

  it('coasts down without throttle', () => {
    const s = atSpeed(20);
    run(s, createStepper(), 2, COAST);
    expect(speedOf(s)).toBeCloseTo(20 * Math.exp(-0.7), 1);
  });

  it('brakes to a stop and never reverses', () => {
    const s = atSpeed(20);
    const st = createStepper();
    let maxZ = 0;
    let reversed = false;
    for (let t = 0; t < 3; t += DT) {
      st.advance(s, surf(0, 0, 1), 'road', DT);
      if (s.z < maxZ - 1e-12) reversed = true;
      maxZ = Math.max(maxZ, s.z);
    }
    expect(speedOf(s)).toBe(0);
    expect(s.vz).toBe(0);
    expect(reversed).toBe(false);
  });
});

describe('steering', () => {
  it('turns toward the car’s right on +steer', () => {
    const s = atSpeed(12);
    const st = createStepper();
    const right = { x: -Math.cos(0), z: Math.sin(0) };
    run(s, st, 0.5, surf(0.5, 1));
    expect(s.heading).toBeLessThan(0);
    expect(s.yawRate).toBeLessThan(0);
    expect(s.vx * right.x + s.vz * right.z).toBeGreaterThan(0);

    const parked = createCarState(0, 0, 0);
    run(parked, createStepper(), 5, surf(0, 1));
    expect(parked.heading).toBe(0);
    expect(parked.x).toBe(0);
  });

  it('caps grip cornering at maxLatAccel, so full lock at top speed washes wide', () => {
    const s = atSpeed(HANDLING.topSpeed.road);
    // Measured before the flick scrub bites: this is the base-lock geometry.
    for (let i = 0; i < 14; i++) stepCar(s, surf(1, 1), 'road', DT);
    const radius = speedOf(s) / Math.abs(s.yawRate);
    const limit = (HANDLING.topSpeed.road * HANDLING.topSpeed.road) / HANDLING.maxLatAccel;
    expect(radius).toBeGreaterThan(limit * 0.9);
    expect(radius).toBeLessThan(limit * 1.1);
    // Far outside the old 2 g geometry: steering alone no longer carries a bend.
    expect(radius).toBeGreaterThan(50);
  });

  it('fades the grip cap in only above 12 m/s', () => {
    const slow = atSpeed(10);
    for (let i = 0; i < 14; i++) stepCar(slow, surf(1, 1), 'road', DT);
    expect(speedOf(slow) * Math.abs(slow.yawRate)).toBeGreaterThan(
      HANDLING.maxLatAccel * 1.1,
    );

    const fast = atSpeed(16);
    for (let i = 0; i < 14; i++) stepCar(fast, surf(1, 1), 'road', DT);
    expect(speedOf(fast) * Math.abs(fast.yawRate)).toBeLessThanOrEqual(
      HANDLING.maxLatAccel * 1.05,
    );
  });

  it('smooths the steer: 60 ms in, 40 ms back to centre', () => {
    const s = atSpeed(10);
    const st = createStepper();
    const raw = surf(0, 1);
    st.advance(s, raw, 'road', DT);
    expect(raw.steer).toBe(1);
    const firstStep = Math.abs(s.yawRate);

    run(s, st, 0.15, surf(0, 1));
    const wound = Math.abs(s.yawRate);
    expect(firstStep / wound).toBeLessThan(0.2);

    // 150 ms of release clears what 150 ms of winding on had not yet reached.
    run(s, st, 0.15, COAST);
    expect(Math.abs(s.yawRate) / wound).toBeLessThan(0.1);
  });
});

describe('drift', () => {
  it('enters a drift from a flick at speed', () => {
    const s = createCarState(0, 0, 0);
    const st = createStepper();
    run(s, st, 9, surf(1));
    const entrySpeed = speedOf(s);
    run(s, st, 0.6, surf(1, 1));
    expect(entrySpeed).toBeGreaterThan(18);
    expect(s.drifting).toBe(true);
    expect(Math.abs(degrees(s.slip))).toBeGreaterThan(8);
  });

  it('flicks from a quick steer short of full lock', () => {
    const s = createCarState(0, 0, 0);
    const st = createStepper();
    run(s, st, 6, surf(1));
    expect(speedOf(s)).toBeGreaterThan(HANDLING.flickSpeed);

    run(s, st, 0.15, surf(1, 0.7));
    expect(s.flickTimer).toBeGreaterThan(0);
    expect(s.flickBlend).toBeGreaterThan(0.5);
  });

  it('grips through a steady firm steer at speed', () => {
    const s = createCarState(0, 0, 0);
    const st = createStepper();
    run(s, st, 6, surf(1));

    let maxFlick = 0;
    let drifted = false;
    for (let t = 0; t < 2.5; t += 1 / 60) {
      st.advance(s, surf(1, Math.min(0.6, (t / 0.8) * 0.6)), 'road', 1 / 60);
      maxFlick = Math.max(maxFlick, s.flickBlend);
      drifted = drifted || s.drifting;
    }
    expect(maxFlick).toBeLessThan(0.05);
    expect(drifted).toBe(false);
    expect(s.heading).toBeLessThan(0);
  });

  it('flicks after holding near-full lock for 150 ms', () => {
    const s = atSpeed(20);
    const rampSeconds = 1.2;
    let lockAt = -1;
    let flickAt = -1;
    for (let t = 0; t < rampSeconds + 0.5; t += DT) {
      const steer = Math.min(0.95, (t / rampSeconds) * 0.95);
      stepCar(s, surf(1, steer), 'road', DT);
      if (steer >= HANDLING.flickLock && lockAt < 0) lockAt = t;
      if (s.flickTimer > 0 && flickAt < 0) flickAt = t;
      if (flickAt >= 0) break;
    }
    expect(lockAt).toBeGreaterThan(0);
    expect(flickAt).toBeGreaterThanOrEqual(lockAt + HANDLING.flickLockHold - 2 * DT);
    expect(flickAt).toBeLessThan(lockAt + HANDLING.flickLockHold + 0.1);
  });

  it('does not flick when the wheel snaps back to centre', () => {
    const s = atSpeed(18);
    const st = createStepper();
    for (let t = 0; t < 1.2; t += DT) {
      st.advance(s, surf(1, Math.min(0.85, (t / 1.2) * 0.85)), 'road', DT);
    }
    expect(s.flickBlend).toBeLessThan(0.05);

    run(s, st, 0.1, surf(1, 0));
    expect(s.flickBlend).toBeLessThan(0.05);
  });

  it('stays gripped under gentle steering at low speed', () => {
    const s = createCarState(0, 0, 0);
    const st = createStepper();
    let drifted = false;
    for (let t = 0; t < 4; t += DT) {
      st.advance(s, surf(0.5, 0.25), 'road', DT);
      drifted = drifted || s.drifting;
    }
    expect(drifted).toBe(false);
  });

  it('never flickers its drift state across consecutive steps', () => {
    const s = atSpeed(12);
    const st = createStepper();
    let was = s.drifting;
    let t = 0;
    const flips: number[] = [];
    while (t < 5) {
      st.advance(s, t < 2 ? surf(0.6, 0.6) : surf(0, 0, 1), 'shoulder', DT);
      t += DT;
      if (s.drifting !== was) {
        flips.push(t);
        was = s.drifting;
      }
    }
    expect(flips).toHaveLength(2);
    expect(flips[1] - flips[0]).toBeGreaterThan(0.5);
  });

  it('holds a 15–25° drift at full steer and throttle', () => {
    const s = createCarState(0, 0, 0);
    const st = createStepper();
    run(s, st, 9, surf(1));
    run(s, st, 4, surf(1, 1));
    expect(s.drifting).toBe(true);
    expect(s.driftBlend).toBeGreaterThan(0.9);
    expect(Math.abs(degrees(s.slip))).toBeGreaterThan(15);
    expect(Math.abs(degrees(s.slip))).toBeLessThan(25);
  });

  it('leaves the drift yaw uncapped once the slide is committed', () => {
    const s = createCarState(0, 0, 0);
    const st = createStepper();
    run(s, st, 9, surf(1));
    run(s, st, 4, surf(1, 1));
    expect(s.driftBlend).toBeGreaterThan(0.9);

    const lat = speedOf(s) * Math.abs(s.yawRate);
    expect(lat).toBeGreaterThan(HANDLING.maxLatAccel * 1.3);

    // The slide turns inside the grip cap's radius, which is why it is worth doing.
    const gripRadius =
      (HANDLING.topSpeed.road * HANDLING.topSpeed.road) / HANDLING.maxLatAccel;
    expect(speedOf(s) / Math.abs(s.yawRate)).toBeLessThan(gripRadius * 0.6);
  });

  it('eases the grip back over half a second when a drift ends', () => {
    const s = createCarState(0, 0, 0);
    const st = createStepper();
    run(s, st, 9, surf(1));
    run(s, st, 2, surf(1, 1));
    expect(s.drifting).toBe(true);

    let previous = s.driftBlend;
    let maxDrop = 0;
    let exitAt = -1;
    let fadedAt = -1;
    for (let t = 0; t < 3; t += DT) {
      st.advance(s, surf(0, 0, 1), 'road', DT);
      maxDrop = Math.max(maxDrop, previous - s.driftBlend);
      previous = s.driftBlend;
      if (exitAt < 0 && !s.drifting) exitAt = t;
      if (exitAt >= 0 && fadedAt < 0 && s.driftBlend < 0.05) fadedAt = t - exitAt;
    }
    expect(exitAt).toBeGreaterThan(0.5);
    expect(maxDrop).toBeLessThan(0.06);
    expect(fadedAt).toBeGreaterThan(0.4);
    expect(fadedAt).toBeLessThan(0.8);
  });

  it('holds a held arrow in grip at 25 m/s', () => {
    const s = atSpeed(25);
    const st = createStepper();
    const input = createInputCore();
    input.keyDown('ArrowLeft');

    let maxSlip = 0;
    let maxFlick = 0;
    let drifted = false;
    for (let t = 0; t < 1; t += 1 / 120) {
      input.update(1 / 120);
      st.advance(s, input.state, 'road', 1 / 120);
      maxSlip = Math.max(maxSlip, Math.abs(s.slip));
      maxFlick = Math.max(maxFlick, s.flickBlend);
      drifted = drifted || s.drifting;
    }

    expect(maxSlip).toBeLessThan(HANDLING.driftEnter);
    expect(drifted).toBe(false);
    expect(maxFlick).toBeLessThan(0.05);
    expect(s.heading).toBeGreaterThan(0.2);
  });

  it('flicks into a drift when shift asks for full lock', () => {
    const s = atSpeed(25);
    const st = createStepper();
    const input = createInputCore();
    input.keyDown('ShiftLeft');
    input.keyDown('ArrowLeft');
    let flickAt = -1;
    for (let t = 0; t < 0.8; t += 1 / 120) {
      input.update(1 / 120);
      st.advance(s, input.state, 'road', 1 / 120);
      if (flickAt < 0 && s.flickTimer > 0) flickAt = t;
    }
    expect(flickAt).toBeGreaterThanOrEqual(0);
    expect(flickAt).toBeLessThan(0.4);
    expect(s.drifting).toBe(true);
  });

  it('settles a released drift into a loop instead of spinning (§2 touch test)', () => {
    const alpha = (-18 * Math.PI) / 180;
    const s = createCarState(0, 0, 0);
    s.vz = 18 * Math.cos(alpha);
    s.vx = -18 * Math.sin(alpha);
    s.drifting = true;
    s.driftBlend = 1;
    s.slip = alpha;
    const st = createStepper();

    let maxSlip = 0;
    let driftUntil = 0;
    let turnedBack = false;
    let minRadius = Infinity;
    let maxRadius = 0;
    for (let t = 0; t < 10; t += DT) {
      st.advance(s, COAST, 'road', DT);
      maxSlip = Math.max(maxSlip, Math.abs(degrees(s.slip)));
      if (s.drifting) {
        driftUntil = t;
        if (s.slip > 0) turnedBack = true;
      }
      if (t > 0.2 && t < 1) {
        const radius = speedOf(s) / Math.abs(s.yawRate);
        minRadius = Math.min(minRadius, radius);
        maxRadius = Math.max(maxRadius, radius);
      }
    }
    expect(maxSlip).toBeLessThan(45);
    expect(turnedBack).toBe(false);
    expect(driftUntil).toBeGreaterThan(2);
    expect(minRadius).toBeGreaterThan(15);
    expect(maxRadius).toBeLessThan(40);
  });
});

/** Runs up to speed, then flicks into a committed slide on `surface`. */
function enterDrift(
  s: CarState,
  st: ReturnType<typeof createStepper>,
  surface: SurfaceKind = 'road',
): void {
  run(s, st, 4, surf(1), surface);
  run(s, st, 1, surf(1, 1), surface);
}

/** Measures the speed jump over `window` seconds after a clean drift exit. */
function exitDrift(
  s: CarState,
  st: ReturnType<typeof createStepper>,
  surface: SurfaceKind = 'road',
  window = 0.3,
): { gain: number; exited: boolean } {
  let before = speedOf(s);
  let exited = false;
  for (let t = 0; t < 2 && !exited; t += DT) {
    st.advance(s, surf(1, 0), surface, DT);
    if (s.drifting) before = speedOf(s);
    else exited = true;
  }
  let peak = before;
  for (let t = 0; t < window; t += DT) {
    st.advance(s, surf(1, 0), surface, DT);
    peak = Math.max(peak, speedOf(s));
  }
  return { gain: peak - before, exited };
}

describe('drift boost', () => {
  it('banks charge in a slide and spends it as a burst on a clean exit', () => {
    const s = createCarState(0, 0, 0);
    const st = createStepper();
    enterDrift(s, st);
    expect(s.drifting).toBe(true);
    expect(s.driftCharge).toBeGreaterThan(0.2);

    const { gain, exited } = exitDrift(s, st);
    expect(exited).toBe(true);
    expect(s.driftCharge).toBe(0);
    expect(s.boost).toBeGreaterThan(0.3);
    expect(gain).toBeGreaterThanOrEqual(1.5);
  });

  it('gives no boost from a slide that spins out', () => {
    const s = createCarState(0, 0, 0);
    const st = createStepper();
    enterDrift(s, st);
    expect(s.driftCharge).toBeGreaterThan(0.2);

    const spin = 0.9;
    const speed = speedOf(s);
    const fx = Math.sin(s.heading);
    const fz = Math.cos(s.heading);
    s.vx = Math.cos(spin) * speed * fx - Math.sin(spin) * speed * fz;
    s.vz = Math.cos(spin) * speed * fz + Math.sin(spin) * speed * fx;

    let maxBoost = 0;
    for (let t = 0; t < 3; t += DT) {
      st.advance(s, surf(1, 0), 'road', DT);
      maxBoost = Math.max(maxBoost, s.boost);
    }
    expect(s.drifting).toBe(false);
    expect(s.driftCharge).toBe(0);
    expect(maxBoost).toBeLessThan(0.05);
  });

  it('gives no boost from a slide in deep dirt', () => {
    const s = createCarState(0, 0, 0);
    const st = createStepper();
    run(s, st, 12, surf(1), 'deep');
    enterDrift(s, st, 'deep');
    expect(s.drifting).toBe(true);
    expect(s.driftCharge).toBe(0);

    exitDrift(s, st, 'deep', 1.5);
    expect(s.boost).toBe(0);
  });

  it('loses the charge on a sloppy landing or a hit', () => {
    for (const harm of ['sloppy', 'hit'] as const) {
      const s = createCarState(0, 0, 0);
      const st = createStepper();
      enterDrift(s, st);
      expect(s.driftCharge).toBeGreaterThan(0.2);
      if (harm === 'sloppy') s.landGripTimer = 0.4;
      else s.hitGripTimer = 0.4;

      stepCar(s, surf(1, 0), 'road', DT);
      expect(s.driftCharge).toBe(0);

      // Straighten the car on the spot: the drift ends while the harm is still live.
      const speed = speedOf(s);
      s.vx = Math.sin(s.heading) * speed;
      s.vz = Math.cos(s.heading) * speed;
      let maxBoost = 0;
      for (let t = 0; t < 2; t += DT) {
        st.advance(s, surf(1, 0), 'road', DT);
        maxBoost = Math.max(maxBoost, s.boost);
      }
      expect(s.drifting).toBe(false);
      expect(maxBoost).toBeLessThan(0.05);
    }
  });

  it('caps the banked charge at one', () => {
    const s = createCarState(0, 0, 0);
    const st = createStepper();
    run(s, st, 4, surf(1));
    let peak = 0;
    for (let t = 0; t < 10; t += DT) {
      st.advance(s, surf(1, 1), 'road', DT);
      peak = Math.max(peak, s.driftCharge);
    }
    expect(s.drifting).toBe(true);
    expect(peak).toBe(1);
  });

  it('never banks charge or boosts while gripping through a bend', () => {
    const s = createCarState(0, 0, 0);
    const st = createStepper();
    run(s, st, 4, surf(1));
    let maxBoost = 0;
    for (let t = 0; t < 2.5; t += 1 / 60) {
      st.advance(s, surf(1, Math.min(0.6, (t / 0.8) * 0.6)), 'road', 1 / 60);
      maxBoost = Math.max(maxBoost, s.boost);
    }
    expect(s.drifting).toBe(false);
    expect(s.driftCharge).toBe(0);
    expect(maxBoost).toBe(0);
  });

  it('holds the burst over the top speed, then settles back under it', () => {
    const s = atSpeed(HANDLING.topSpeed.road);
    s.boostTarget = 1;
    const st = createStepper();
    const ceiling = HANDLING.topSpeed.road * (1 + HANDLING.boostOverspeed);
    let peak = 0;
    let atHalf = 0;
    for (let t = 0; t < 2; t += DT) {
      st.advance(s, surf(1), 'road', DT);
      peak = Math.max(peak, speedOf(s));
      if (t < 0.5) atHalf = speedOf(s);
    }
    expect(peak).toBeGreaterThan(HANDLING.topSpeed.road + 1);
    expect(peak).toBeLessThanOrEqual(ceiling + 1e-6);
    // Half a second into a full burst the car is still over the base top speed: the
    // throttle has to chase the boosted allowance, or the soft limiter eats the surge.
    expect(atHalf).toBeGreaterThan(HANDLING.topSpeed.road);
    expect(speedOf(s)).toBeLessThanOrEqual(HANDLING.topSpeed.road * 1.001);
  });

  it('is deterministic across a drift and its exit', () => {
    const runOnce = () => {
      const s = createCarState(1, -2, 0.3);
      const st = createStepper();
      for (let t = 0; t < 7; t += 1 / 60) {
        const steering = t < 4 ? 0 : t < 5 ? 1 : 0;
        st.advance(s, surf(1, steering), 'road', 1 / 60);
      }
      return s;
    };
    const a = runOnce();
    const b = runOnce();
    expect(a.boost).toBeGreaterThan(0);
    expect(a).toEqual(b);
  });
});

describe('stepper', () => {
  it('runs a fixed 120 Hz and clamps a long frame to 8 substeps', () => {
    const s = createCarState(0, 0, 0);
    const st = createStepper();
    expect(st.advance(s, COAST, 'road', 1 / 30)).toBe(4);
    expect(st.advance(s, COAST, 'road', 5)).toBe(MAX_SUBSTEPS);
    expect(st.advance(s, COAST, 'road', DT)).toBe(1);
  });

  it('is deterministic for the same inputs', () => {
    const a = createCarState(2, -3, 0.4);
    const b = createCarState(2, -3, 0.4);
    const sa = createStepper();
    const sb = createStepper();
    for (let i = 0; i < 600; i++) {
      const input = surf(0.8, Math.sin(i / 20));
      sa.advance(a, input, 'road', 1 / 60);
      sb.advance(b, input, 'road', 1 / 60);
    }
    expect(a).toEqual(b);
    expect(a.x).not.toBeNaN();
  });

  it('mutates the state in place and allocates nothing', () => {
    const s = createCarState(0, 0, 0);
    const keys = Object.keys(s).sort();
    const result = stepCar(s, surf(1, 0.5), 'road', DT);
    expect(result).toBeUndefined();
    expect(Object.keys(s).sort()).toEqual(keys);
    const again = s;
    stepCar(again, COAST, 'road', DT);
    expect(again).toBe(s);
  });
});
