import { describe, expect, it } from 'vitest';
import {
  CAR_RADIUS,
  COLLIDE,
  resolveCollision,
  type CollideCircle,
  type HitBody,
  type HitResult,
} from './collide';
import { createCarState, FIXED_DT, stepCar } from './physics';

const solid = (x: number, z: number, r = 0.5): CollideCircle => ({
  x,
  z,
  r,
  kind: 'solid',
  y: 0,
  height: 3,
});

const smashable = (x: number, z: number, r = 0.4, keep?: number): CollideCircle => ({
  x,
  z,
  r,
  kind: 'smash',
  y: 0,
  height: 1,
  ...(keep === undefined ? {} : { keep }),
});

const car = (vx: number, vz: number, x = 0, z = 0, y = 0): HitBody => ({ x, z, y, vx, vz });

const result = (): HitResult => ({ kind: 'solid', strength: 0, x: 0, z: 0, deflect: 0 });

const speedOf = (body: HitBody) => Math.hypot(body.vx, body.vz);

const DEG = Math.PI / 180;
/** The recovery sim's drive: throttle pinned, no steer. */
const PINNED = { throttle: 1, steer: 0, brake: 0 };

interface Recovery {
  hitAt: number;
  speedAtHit: number;
  speedAfter: number;
  minSpeed: number;
  minClearance: number;
}

/**
 * Drives a car straight at a trunk on the centreline at `speed` the way the player's
 * substep loop does (step, resolve, flash grip and the recoil window), and reports what
 * happens in the second after the hit. The nose nudge is the player's, so this is the
 * collision-only floor: the deflection alone has to clear the trunk.
 */
function headOnRecovery(speed: number, seconds = 1): Recovery {
  const state = createCarState(0, 0, 0);
  state.vz = speed;
  const prop = solid(0, 30);
  const hit = result();
  let hitAt = -1;
  let speedAtHit = 0;
  let minSpeed = Infinity;
  let minClearance = Infinity;
  const steps = Math.round(3 / FIXED_DT);
  for (let i = 0; i < steps; i++) {
    stepCar(state, PINNED, 'road', FIXED_DT);
    if (resolveCollision(state, prop, hit) && hit.strength >= COLLIDE.minStrength) {
      state.hitGripTimer = COLLIDE.solid.gripFlash;
      state.recoilTimer = COLLIDE.solid.recoilTime;
      if (hitAt < 0) {
        hitAt = i * FIXED_DT;
        speedAtHit = speedOf(state);
      }
    }
    if (hitAt >= 0) {
      minSpeed = Math.min(minSpeed, speedOf(state));
      minClearance = Math.min(
        minClearance,
        Math.hypot(state.x - prop.x, state.z - prop.z),
      );
    }
    if (hitAt >= 0 && i * FIXED_DT >= hitAt + seconds) break;
  }
  return { hitAt, speedAtHit, speedAfter: speedOf(state), minSpeed, minClearance };
}

describe('solid hits', () => {
  it('costs about half the speed head-on and leaves the car clear of the prop', () => {
    const body = car(0, 20);
    const prop = solid(0, 1.5);
    const hit = result();
    expect(resolveCollision(body, prop, hit)).toBe(true);
    expect(hit.kind).toBe('solid');
    expect(hit.strength).toBeGreaterThan(19);
    expect(speedOf(body)).toBeGreaterThan(8.4);
    expect(speedOf(body)).toBeLessThan(10.4);

    const clearance = Math.hypot(body.x - prop.x, body.z - prop.z);
    expect(clearance).toBeGreaterThanOrEqual(CAR_RADIUS + prop.r - 1e-9);
  });

  it('a glancing hit keeps more than 90% of the speed and slides along', () => {
    const body = car(0, 20);
    const prop = solid(1.5, 0.2);
    const hit = result();
    expect(resolveCollision(body, prop, hit)).toBe(true);
    expect(speedOf(body)).toBeGreaterThan(0.9 * 20);
    expect(body.vz).toBeGreaterThan(17);
    expect(hit.strength).toBeLessThan(4);
  });

  it('a glancing hit asks for no nose nudge', () => {
    const body = car(0, 20);
    const hit = result();
    resolveCollision(body, solid(1.5, 0.2), hit);
    expect(hit.deflect).toBe(0);
  });

  it('does not damp a separating car, only pushes it clear', () => {
    const body = car(0, 6, 0, 1.5);
    resolveCollision(body, solid(0, 0), result());
    expect(speedOf(body)).toBeCloseTo(6, 9);
    expect(body.z).toBeCloseTo(CAR_RADIUS + 0.5, 9);
  });

  it('ignores a prop the car is airborne over', () => {
    const body = car(0, 20, 0, 1.8, 4);
    const hit = result();
    expect(resolveCollision(body, solid(0, 0), hit)).toBe(false);
    expect(speedOf(body)).toBe(20);
    expect(body.z).toBe(1.8);
  });

  it('clears a tall prop only above its own top', () => {
    const tall = solid(0, 1.5);
    expect(resolveCollision(car(0, 20, 0, 1.5, 2.9), tall, result())).toBe(true);
    expect(resolveCollision(car(0, 20, 0, 1.5, 3.1), tall, result())).toBe(false);
  });

  it('pushes a car that starts dead centre out the way it came', () => {
    const body = car(0, 10, 0, 0);
    resolveCollision(body, solid(0, 0), result());
    expect(body.z).toBeLessThanOrEqual(-(CAR_RADIUS + 0.5) + 1e-9);
    expect(speedOf(body)).toBeGreaterThan(0);
  });

  it('reports no impact for a car parked against a trunk', () => {
    const body = car(0, 0, 0, 1.2);
    const hit = result();
    resolveCollision(body, solid(0, 0), hit);
    expect(hit.strength).toBe(0);
    expect(hit.strength).toBeLessThan(COLLIDE.minStrength);
  });
});

describe('head-on deflection', () => {
  it('sends the kept speed along the tangent instead of back at the car', () => {
    const body = car(0, 20);
    const prop = solid(0, 1.5);
    const hit = result();
    expect(resolveCollision(body, prop, hit)).toBe(true);
    // No reverse: the car leaves sideways along the trunk rather than bouncing at itself.
    expect(body.vz).toBeGreaterThanOrEqual(0);
    expect(Math.abs(body.vx)).toBeGreaterThan(8.4);
    expect(speedOf(body)).toBeLessThan(10.4);
  });

  it('escapes to the side the car is already offset to', () => {
    const right = car(0, 20, 0.2);
    resolveCollision(right, solid(0, 1.5), result());
    expect(right.vx).toBeGreaterThan(8);

    const left = car(0, 20, -0.2);
    resolveCollision(left, solid(0, 1.5), result());
    expect(left.vx).toBeLessThan(-8);
  });

  it('asks for the escape tangent, which the player caps at 30° over the recoil window', () => {
    const body = car(0, 20, 0.2);
    const hit = result();
    resolveCollision(body, solid(0, 1.5), hit);
    const deflect = hit.deflect ?? 0;
    // The tangent runs along the trunk, a right angle from the approach.
    expect(deflect / DEG).toBeGreaterThan(75);
    expect(deflect / DEG).toBeLessThan(90);
    expect(Math.abs(deflect)).toBeGreaterThan(COLLIDE.solid.deflectYaw);
  });

  it('a 15° graze keeps at least 90% of the speed and asks for no nudge', () => {
    // Normal at 75° to the travel direction: the car meets the tangent at 15°.
    const prop = solid(-1.236, 0.331);
    const body = car(0, 20);
    const hit = result();
    expect(resolveCollision(body, prop, hit)).toBe(true);
    expect(hit.strength).toBeLessThan(6);
    expect(speedOf(body)).toBeGreaterThan(0.9 * 20);
    expect(hit.deflect).toBe(0);
  });

  it('clears a 20 m/s head-on and is back above 10 m/s within 1 s, throttle held', () => {
    const run = headOnRecovery(20);
    expect(run.hitAt).toBeGreaterThan(0);
    expect(run.speedAtHit).toBeGreaterThan(8.4);
    expect(run.speedAfter).toBeGreaterThan(10);
    // Never pinned: the race's stuck rule is speed < 1 for 2 s, and the car never stops.
    expect(run.minSpeed).toBeGreaterThan(1);
  });

  it('never tunnels through the trunk, even at 30 m/s', () => {
    const run = headOnRecovery(30);
    expect(run.hitAt).toBeGreaterThan(0);
    expect(run.minClearance).toBeGreaterThanOrEqual(CAR_RADIUS + 0.5 - 1e-9);
  });
});

describe('smash hits', () => {
  it('costs 10% of the speed and reports the smash', () => {
    const body = car(0, 20);
    const hit = result();
    expect(resolveCollision(body, smashable(0, 1.4), hit)).toBe(true);
    expect(hit.kind).toBe('smash');
    expect(hit.strength).toBeCloseTo(20, 6);
    expect(speedOf(body)).toBeCloseTo(18, 6);
  });

  it('honours a per-prop keep of 0.75 for a snowbank', () => {
    const body = car(0, 20);
    resolveCollision(body, smashable(0, 1.4, 0.4, 0.75), result());
    expect(speedOf(body)).toBeCloseTo(15, 6);
  });

  it('a smashed prop the car is airborne over is untouched', () => {
    const body = car(0, 20, 0, 1.4, 1.5);
    expect(resolveCollision(body, smashable(0, 0), result())).toBe(false);
    expect(speedOf(body)).toBe(20);
  });
});

describe('determinism', () => {
  it('gives identical results for identical inputs', () => {
    const a = car(3, 18);
    const b = car(3, 18);
    const prop = solid(0.7, 1.4);
    const ra = result();
    const rb = result();
    resolveCollision(a, prop, ra);
    resolveCollision(b, prop, rb);
    expect(a).toEqual(b);
    expect(ra).toEqual(rb);
  });
});

describe('handling integration', () => {
  it('slides clear after stepCar instead of being clamped to a dead stop', () => {
    const state = createCarState(0, 0, 0);
    state.vz = 20;
    resolveCollision(state, solid(0, 1.5), result());
    stepCar(state, PINNED, 'road', FIXED_DT);
    expect(Math.hypot(state.vx, state.vz)).toBeGreaterThan(8);
    expect(Math.abs(state.x)).toBeGreaterThan(0.05);
  });

  it('a glancing hit never needs the recoil window', () => {
    const state = createCarState(0, 0, 0);
    state.vz = 20;
    resolveCollision(state, solid(1.5, 0.2), result());
    expect(state.vz).toBeGreaterThan(15);
  });
});
