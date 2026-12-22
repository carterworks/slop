import { describe, expect, it } from 'vitest';
import { CAR_RADIUS } from '../car/collide';
import type { Bounds, Track, TrackQuery, TrackSample } from '../core/types';
import { buildColliderGrid, createColliderSink } from '../world/colliders';
import { createPlayer } from './player';
import type { World } from './world';

const DEG = Math.PI / 180;
const FRAME = 1 / 60;
const DRIVE = { throttle: 1, steer: 0, brake: 0 };

/** Straight test road along +Z at x = 0, flat, 10 m wide. */
function straightTrack(): Track {
  const query = (x: number, z: number, out: TrackQuery): TrackQuery => {
    out.s = z;
    out.dist = Math.abs(x);
    out.lateral = -x;
    out.roadY = 0;
    out.width = 10;
    return out;
  };
  return {
    length: 400,
    sample: (): TrackSample => {
      throw new Error('sample is unused by the player');
    },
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
}

/** One trunk astride the centreline, 30 m ahead of the start. */
function trunkWorld(): World {
  const sink = createColliderSink();
  sink.add({ x: 0, z: 30, r: 0.5, kind: 'solid', y: 0, height: 6 });
  const flat = { heightAt: () => 0 };
  return {
    track: straightTrack(),
    ground: flat,
    terrainHeightAt: () => 0,
    colliders: buildColliderGrid(sink.list),
  } as unknown as World;
}

describe('player meets a trunk head-on', () => {
  it('deflects, gets back above 10 m/s within a second and is never pinned', () => {
    const player = createPlayer(trunkWorld());
    player.placeAt(0, 20);
    const state = player.state;
    const reach = CAR_RADIUS + 0.5;

    let hitFrame = -1;
    let strength = 0;
    let minSpeed = Infinity;
    let minClearance = Infinity;
    const speeds: number[] = [];
    for (let i = 0; i < Math.round(3 / FRAME); i++) {
      player.update(FRAME, DRIVE);
      const speed = Math.hypot(state.vx, state.vz);
      speeds.push(speed);
      if (player.events.hit && hitFrame < 0) {
        hitFrame = i;
        strength = player.events.hit.strength;
        expect(player.events.hit.kind).toBe('solid');
      }
      if (hitFrame >= 0) {
        minSpeed = Math.min(minSpeed, speed);
        minClearance = Math.min(minClearance, Math.hypot(state.x, state.z - 30));
      }
    }

    expect(hitFrame).toBeGreaterThan(0);
    expect(strength).toBeGreaterThan(19);
    // The race's stuck rule is speed < 1 for 2 s; a deflected car never gets near it.
    expect(minSpeed).toBeGreaterThan(1);
    expect(speeds[hitFrame + 60]!).toBeGreaterThan(10);
    // It slid clear instead of riding the trunk: 1.4 m past the contact point.
    expect(Math.hypot(state.x, state.z - 30)).toBeGreaterThan(reach + 1.4);
    // No tunnelling: the contact circle never overlapped the trunk after a substep.
    expect(minClearance).toBeGreaterThanOrEqual(reach - 1e-9);
  });

  it('nudges the nose toward the escape side and does not spin the car', () => {
    const player = createPlayer(trunkWorld());
    player.placeAt(0, 20);
    let maxHeading = 0;
    for (let i = 0; i < Math.round(3 / FRAME); i++) {
      player.update(FRAME, DRIVE);
      maxHeading = Math.max(maxHeading, Math.abs(player.state.heading));
    }
    expect(maxHeading).toBeGreaterThan(10 * DEG);
    // The 30° nudge cap plus whatever the handling model adds: nowhere near a spin.
    expect(maxHeading).toBeLessThan(45 * DEG);
  });
});
