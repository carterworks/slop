import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { createCarState, FIXED_DT, HANDLING, stepCar, type CarState } from '../car/physics';
import type { Bounds, Track, TrackQuery, TrackSample } from '../core/types';
import { buildColliderGrid, createColliderSink } from '../world/colliders';
import {
  bodyPitch,
  bodyRoll,
  createPlayer,
  resetDynamics,
  SLIP_REFERENCE,
  slipIntensity,
  smoothSteer,
} from './player';
import type { World } from './world';

const DEG = Math.PI / 180;

/** Straight flat road along +Z at x = 0, 10 m wide, for placeAt's track and surface taps. */
function flatWorld(): World {
  const query = (x: number, z: number, out: TrackQuery): TrackQuery => {
    out.s = z;
    out.dist = Math.abs(x);
    out.lateral = -x;
    out.roadY = 0;
    out.width = 10;
    return out;
  };
  const track: Track = {
    length: 400,
    sample: (s): TrackSample => ({
      s,
      pos: new THREE.Vector3(0, 0, s),
      tangent: new THREE.Vector3(0, 0, 1),
      right: new THREE.Vector3(-1, 0, 0),
      width: 10,
      curvature: 0,
    }),
    sampleInto(s, out) {
      out.s = s;
      out.pos.set(0, 0, s);
      out.tangent.set(0, 0, 1);
      out.right.set(-1, 0, 0);
      out.width = 10;
      out.curvature = 0;
      return out;
    },
    nearest: (x, z): TrackQuery => query(x, z, { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 }),
    nearestInto: query,
    bounds: (pad): Bounds => ({ minX: -pad, maxX: pad, minZ: -pad, maxZ: 400 + pad }),
  };
  const sink = createColliderSink();
  return {
    track,
    ground: { heightAt: () => 0 },
    terrainHeightAt: () => 0,
    colliders: buildColliderGrid(sink.list),
  } as unknown as World;
}

/**
 * Start a slide sideways at 18 m/s and step until it exits cleanly. Returns true if the
 * car ever registered a drift and then paid out a boost target.
 */
function driftToCleanExit(state: CarState): boolean {
  state.vx = -5.5;
  state.vz = 17;
  const input = { throttle: 1, steer: 0, brake: 0 };
  let drifted = false;
  for (let i = 0; i < 240; i++) {
    stepCar(state, input, 'road', FIXED_DT);
    drifted = drifted || state.drifting;
    if (state.boostTarget > 0) return drifted;
  }
  return false;
}

describe('resetDynamics', () => {
  it('clears the banked charge, the burst and the peaked flag', () => {
    const state = createCarState(0, 0, 0);
    state.driftCharge = 0.8;
    state.boost = 0.6;
    state.boostTarget = 0.9;
    state.driftPeaked = true;

    resetDynamics(state);

    expect(state.driftCharge).toBe(0);
    expect(state.boost).toBe(0);
    expect(state.boostTarget).toBe(0);
    expect(state.driftPeaked).toBe(false);
  });
});

describe('placeAt', () => {
  it('leaves no drift charge or burst on the car', () => {
    const player = createPlayer(flatWorld());
    const state = player.state;
    state.driftCharge = 0.9;
    state.boost = 0.8;
    state.boostTarget = 0.8;
    state.driftPeaked = true;

    player.placeAt(0, 0);

    expect(state.driftCharge).toBe(0);
    expect(state.boost).toBe(0);
    expect(state.boostTarget).toBe(0);
    expect(state.driftPeaked).toBe(false);
  });

  it('lets the next clean exit after a spun drift pay again', () => {
    const player = createPlayer(flatWorld());
    const state = player.state;
    // A spin forfeits the bank and sets driftPeaked; the respawn must not keep it.
    state.drifting = true;
    state.driftCharge = 0;
    state.driftPeaked = true;
    state.boost = 0.7;
    state.boostTarget = 0.7;

    player.placeAt(0, 18);

    expect(driftToCleanExit(state)).toBe(true);
  });
});

describe('slipIntensity', () => {
  it('maps 0 to 0 and the 25° reference to 1', () => {
    expect(slipIntensity(0)).toBe(0);
    expect(slipIntensity(SLIP_REFERENCE)).toBeCloseTo(1, 6);
    expect(slipIntensity(12.5 * DEG)).toBeCloseTo(0.5, 6);
  });

  it('is sign-agnostic and clamps past the reference', () => {
    expect(slipIntensity(-12.5 * DEG)).toBeCloseTo(0.5, 6);
    expect(slipIntensity(60 * DEG)).toBe(1);
    expect(slipIntensity(-60 * DEG)).toBe(1);
  });
});

describe('bodyRoll', () => {
  it('leans out of the corner: a right turn (negative yaw rate) gives positive roll', () => {
    expect(bodyRoll(-1, 20)).toBeGreaterThan(0);
    expect(bodyRoll(1, 20)).toBeLessThan(0);
  });

  it('is zero when the car is not moving', () => {
    expect(bodyRoll(-5, 0)).toBe(0);
  });

  it('clamps to ±0.12 rad so the body never looks tipped over', () => {
    expect(bodyRoll(-10, 30)).toBeCloseTo(0.12, 6);
    expect(bodyRoll(10, 30)).toBeCloseTo(-0.12, 6);
  });
});

describe('bodyPitch', () => {
  it('noses up on a climb and down on a descent', () => {
    expect(bodyPitch(4, 20, 0, false)).toBeGreaterThan(0);
    expect(bodyPitch(-4, 20, 0, false)).toBeLessThan(0);
  });

  it('adds a small nose-lift under acceleration and a dip under braking', () => {
    const level = bodyPitch(0, 20, 0, false);
    expect(bodyPitch(0, 20, 12, false)).toBeGreaterThan(level);
    expect(bodyPitch(0, 20, -12, false)).toBeLessThan(level);
    expect(bodyPitch(0, 20, 100, false) - level).toBeLessThanOrEqual(0.05 + 1e-9);
  });

  it('follows the vertical speed in the air, clamped to ±0.2 rad', () => {
    expect(bodyPitch(4, 20, 0, true)).toBeGreaterThan(0);
    expect(bodyPitch(-4, 20, 0, true)).toBeLessThan(0);
    expect(bodyPitch(100, 1, 0, true)).toBeCloseTo(0.2, 6);
    expect(bodyPitch(-100, 1, 0, true)).toBeCloseTo(-0.2, 6);
  });

  it('clamps the grounded pitch to a readable ±0.35 rad', () => {
    expect(bodyPitch(100, 0.5, 0, false)).toBeCloseTo(0.35, 6);
    expect(bodyPitch(-100, 0.5, 0, false)).toBeCloseTo(-0.35, 6);
  });
});

describe('smoothSteer', () => {
  it('eases toward the target at the stepper’s time constant', () => {
    const expected = 1 - Math.exp(-FIXED_DT / HANDLING.steerTauIn);
    expect(smoothSteer(0, 1, FIXED_DT)).toBeCloseTo(expected, 9);
  });

  it('releases faster than it winds on', () => {
    const wound = smoothSteer(0, 1, FIXED_DT);
    const released = 1 - smoothSteer(1, 0, FIXED_DT);
    expect(released).toBeGreaterThan(wound);
  });

  it('uses the wind-on time constant when the target is further out', () => {
    const out = smoothSteer(0.5, 1, FIXED_DT);
    const expected = 0.5 + 0.5 * (1 - Math.exp(-FIXED_DT / HANDLING.steerTauIn));
    expect(out).toBeCloseTo(expected, 9);
  });
});
