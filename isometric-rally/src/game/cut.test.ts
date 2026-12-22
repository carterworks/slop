import { describe, expect, it } from 'vitest';
import { createGround } from '../track/ground';
import { createTerrainHeightAt } from '../track/terrainMesh';
import { createTrack } from '../track/track';
import { alpine } from '../world/biomes/alpineBiome';
import { buildColliderGrid } from '../world/colliders';
import { createPlayer } from './player';
import { createRace, type RaceFrame } from './race';
import type { World } from './world';

const FRAME = 1 / 60;
const DRIVE = { throttle: 1, steer: 0, brake: 0 };
const CUT_SPEED = 20;
const MAX_SECONDS = 6;

/**
 * No prop colliders, like `lapSim`'s headless world. With the live snowbanks the car
 * stalls ~22 m out and never reaches the lane divide, which is the branch guard here.
 */
function alpineWorld(): World {
  const track = createTrack(alpine.track);
  const ground = createGround(alpine.terrain, track);
  return {
    biome: alpine,
    track,
    ground,
    terrainHeightAt: createTerrainHeightAt(ground, track),
    colliders: buildColliderGrid([]),
  } as unknown as World;
}

function wrapDelta(delta: number, length: number): number {
  let d = delta % length;
  if (d > length / 2) d -= length;
  else if (d < -length / 2) d += length;
  return d;
}

function emptyFrame(): RaceFrame {
  return {
    s: 0,
    lateral: 0,
    kind: 'road',
    speed: 0,
    drifting: false,
    slip: 0,
    airborne: false,
    landedSloppy: false,
    spun: false,
    hit: false,
  };
}

describe('cutting from alpine lane 1 toward lane 2', () => {
  it('keeps the sampled s on lane 1 and resets the car back onto it', () => {
    const world = alpineWorld();
    const track = world.track;
    const lane1 = track.nearest(-40, -86);
    const lane2 = track.nearest(-30, -140);
    // Arc length between the lane-1 take-off and the lane-2 landing: the gain a
    // branch swap would bank without driving it.
    const shortcut = wrapDelta(lane2.s - lane1.s, track.length);
    expect(Math.abs(shortcut)).toBeGreaterThan(150);

    const player = createPlayer(world);
    const state = player.state;
    player.placeAt(lane1.s, 0);
    // placeAt leaves the car facing the lane tangent; turn it onto the cut line.
    const aim = Math.atan2(-30 - state.x, -140 - state.z);
    state.heading = aim;
    state.vx = Math.sin(aim) * CUT_SPEED;
    state.vz = Math.cos(aim) * CUT_SPEED;

    const race = createRace({
      trackLength: track.length,
      parSeconds: alpine.parSeconds ?? 82,
      countdownSeconds: 0,
    });
    const frame = emptyFrame();

    let prevS = player.sample.s;
    let resetAt = -1;
    let sAtReset = 0;
    let progressAtReset = 0;
    let crossedDivide = false;

    for (let i = 0; i < Math.round(MAX_SECONDS / FRAME) && resetAt < 0; i++) {
      const pose = player.update(FRAME, DRIVE);
      const speed = pose.speed;
      const s = player.sample.s;
      const step = wrapDelta(s - prevS, track.length);
      // The guard: a nearest-branch swap would jump the whole lane gap in one
      // frame. On lane 1 the arc can only advance as far as the car drives.
      expect(step, `s advanced ${step.toFixed(2)} m in a frame at ${speed.toFixed(1)} m/s`)
        .toBeLessThanOrEqual(speed * FRAME + 0.5);
      prevS = s;

      if (!crossedDivide) {
        const globalS = track.nearest(state.x, state.z).s;
        const toLane2 = Math.abs(wrapDelta(globalS - lane2.s, track.length));
        const toLane1 = Math.abs(wrapDelta(globalS - lane1.s, track.length));
        if (toLane2 < toLane1) {
          crossedDivide = true;
          // Past the divide a global-nearest resolver hands the car lane 2's arc.
          expect(Math.abs(wrapDelta(s - lane1.s, track.length))).toBeLessThan(
            Math.abs(shortcut) / 4,
          );
        }
      }

      frame.s = s;
      frame.lateral = player.sample.lateral;
      frame.kind = player.sample.kind;
      frame.speed = speed;
      frame.drifting = state.drifting;
      frame.slip = pose.slip;
      frame.airborne = state.airborne;
      frame.hit = false;
      race.update(FRAME, frame);

      if (race.resetRequested) {
        resetAt = i * FRAME;
        sAtReset = s;
        progressAtReset = race.progress;
        race.ackReset();
        player.placeAt(s, 8);
      }
    }

    const finalSpeed = Math.hypot(state.vx, state.vz);
    const stalled = finalSpeed < 1;
    expect(
      crossedDivide,
      'the cut stopped short of the lane divide, so it never tested the branch guard',
    ).toBe(true);
    expect(
      resetAt >= 0 || stalled,
      `the cut neither reset nor stalled (${finalSpeed.toFixed(1)} m/s)`,
    ).toBe(true);

    // Whatever happened, the run banked only the handful of metres it drove along
    // lane 1, not the lane-2 arc it was aiming for.
    if (resetAt >= 0) {
      expect(progressAtReset).toBeLessThan(Math.abs(shortcut) / 3);
      // resetToTrack places the car at the s it left, which is still lane 1's branch.
      expect(Math.abs(wrapDelta(player.sample.s - sAtReset, track.length))).toBeLessThan(1);
      const respawn = track.nearest(state.x, state.z);
      expect(respawn.dist).toBeLessThan(0.05);
      expect(Math.abs(wrapDelta(respawn.s - lane2.s, track.length))).toBeGreaterThan(
        Math.abs(shortcut) / 2,
      );
    }
  }, 60000);
});
