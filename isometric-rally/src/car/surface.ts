import * as THREE from 'three';
import type { Track, TrackQuery, TrackSample } from '../core/types';
import type { Ground } from '../track/ground';

/** Gravel shoulder either side of the road edge, where the ground carve starts to blend out. */
export const SURFACE_SHOULDER_WIDTH = 1.5;
/** The road ribbon is drawn this far above the centreline so the deck sits on the carve. */
export const SURFACE_DECK_LIFT = 0.02;
/** The road mesh drops its shoulder to the carved ground plus this much at the outer row. */
const VERGE_LIFT = 0.03;
/** Outer metres of the shoulder spent easing into the drawn terrain across the seam. */
const SEAM_BLEND = 0.5;
/** How far either side of the hint the local nearest search looks, in metres of s. */
const HINT_WINDOW = 4;
/** Coarse spacing of that search; two Newton steps refine it to millimetres. */
const HINT_COARSE = 2;
const HINT_STEPS = Math.ceil(HINT_WINDOW / HINT_COARSE);
/** Finite-difference span for the surface normal. */
const NORMAL_EPS = 0.25;
/** Probe for dy/ds and d²y/ds², matching the autopilot's launch probe. */
const SLOPE_PROBE = 1;

export interface SurfaceSample {
  kind: 'road' | 'shoulder' | 'deep';
  /** Ground y under the car: road deck on road/shoulder, drawn terrain off-road. */
  height: number;
  normalX: number;
  normalY: number;
  normalZ: number;
  /** Arc length of the nearest centreline point, wrapped into [0, length). */
  s: number;
  /** Signed metres from the centreline; positive = right = cross(tangent, +Y). */
  lateral: number;
  /** Unit horizontal tangent. */
  tangentX: number;
  tangentZ: number;
  /** dy/ds of the centreline at s. */
  roadSlope: number;
  /** d²y/ds² of the centreline at s. */
  roadCurvatureY: number;
}

export interface SurfaceQuery {
  /**
   * Fills `out` and returns it; no allocation of its own. `hintS` is last substep's `out.s`
   * and keeps the nearest search local (a few metres either side); omit it after a reset
   * or teleport so the query re-locates globally.
   */
  sampleInto(x: number, z: number, out: SurfaceSample, hintS?: number): SurfaceSample;
}

const emptySample = (): TrackSample => ({
  s: 0,
  pos: new THREE.Vector3(),
  tangent: new THREE.Vector3(),
  right: new THREE.Vector3(),
  width: 0,
  curvature: 0,
});

function smoothstep01(t: number): number {
  const x = t < 0 ? 0 : t > 1 ? 1 : t;
  return x * x * (3 - 2 * x);
}

/**
 * What the car at (x, z) is driving on, for the physics substep. `terrainHeightAt` is the
 * drawn terrain (`createTerrainHeightAt`), so off-road the car never floats above or sinks
 * into the printed surface; it defaults to the analytic carve for synthetic tests.
 */
export function createSurfaceQuery(
  track: Track,
  ground: Ground,
  terrainHeightAt: (x: number, z: number) => number = (x, z) => ground.heightAt(x, z),
): SurfaceQuery {
  const length = track.length;

  const main = emptySample();
  const frame = emptySample();
  const probe = emptySample();
  const query: TrackQuery = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };

  const wrapS = (s: number): number => {
    const x = s % length;
    return x < 0 ? x + length : x;
  };

  /**
   * Distance to the centreline at a real-valued s. `sampleInto` wraps, so an unwrapped s
   * still follows the loop continuously across s = 0.
   */
  const dist2At = (s: number, x: number, z: number): number => {
    const p = track.sampleInto(s, frame).pos;
    const dx = p.x - x;
    const dz = p.z - z;
    return dx * dx + dz * dz;
  };

  /**
   * Local nearest point around a hint. A global search snaps to whichever branch of the
   * loop happens to be closest, which is wrong for a car driving the other one, so the
   * coarse window holds the branch and Newton on (p - x)·tangent finds the foot.
   */
  const localS = (x: number, z: number, hintS: number): number => {
    let bestK = 0;
    let bestD2 = Infinity;
    for (let k = -HINT_STEPS; k <= HINT_STEPS; k++) {
      const d2 = dist2At(hintS + k * HINT_COARSE, x, z);
      if (d2 < bestD2) {
        bestD2 = d2;
        bestK = k;
      }
    }
    let s = hintS + bestK * HINT_COARSE;
    // Distance-squared along the curve is locally a parabola, so each step lands within
    // millimetres; the clamp keeps a hairpin from throwing the search off its branch.
    const limit = 1.5 * HINT_COARSE;
    for (let i = 0; i < 2; i++) {
      const smp = track.sampleInto(s, frame);
      const t = smp.tangent;
      const hl = Math.hypot(t.x, t.z) || 1;
      const offset = ((smp.pos.x - x) * t.x + (smp.pos.z - z) * t.z) / hl;
      const step = offset < -limit ? -limit : offset > limit ? limit : offset;
      s -= step;
    }
    return wrapS(s);
  };

  const resolveS = (x: number, z: number, hintS: number | undefined): number => {
    const seed =
      hintS === undefined || !Number.isFinite(hintS)
        ? track.nearestInto(x, z, query).s
        : hintS;
    return localS(x, z, seed);
  };

  /** Height for an already-resolved frame, so the normal taps do not repeat the main lookup. */
  const heightFromFrame = (
    x: number,
    z: number,
    lateral: number,
    half: number,
    roadY: number,
  ): number => {
    const edge = Math.abs(lateral);
    const deck = roadY + SURFACE_DECK_LIFT;
    if (edge <= half) return deck;
    const drawn = terrainHeightAt(x, z);
    if (edge > half + SURFACE_SHOULDER_WIDTH) return drawn;

    const t = (edge - half) / SURFACE_SHOULDER_WIDTH;
    const verge = ground.heightAt(x, z) + VERGE_LIFT;
    const shoulder = deck + (verge - deck) * t;
    const seamStart = 1 - SEAM_BLEND / SURFACE_SHOULDER_WIDTH;
    if (t <= seamStart) return shoulder;
    // The road mesh ends its shoulder on the carved ground while the drawn terrain lattice
    // samples it a little differently; ease the last half metre into the drawn surface so
    // the car never steps off an edge the player can see.
    const w = smoothstep01((t - seamStart) / (1 - seamStart));
    return shoulder + (drawn - shoulder) * w;
  };

  const heightOnly = (x: number, z: number, hintS: number): number => {
    const s = resolveS(x, z, hintS);
    const f = track.sampleInto(s, frame);
    const lateral = (x - f.pos.x) * f.right.x + (z - f.pos.z) * f.right.z;
    return heightFromFrame(x, z, lateral, f.width / 2, f.pos.y);
  };

  return {
    sampleInto(x, z, out, hintS) {
      const s = resolveS(x, z, hintS);
      const f = track.sampleInto(s, main);
      const lateral = (x - f.pos.x) * f.right.x + (z - f.pos.z) * f.right.z;
      const half = f.width / 2;
      const edge = Math.abs(lateral);
      const tangent = f.tangent;
      const horizontal = Math.hypot(tangent.x, tangent.z) || 1;

      out.kind =
        edge <= half
          ? 'road'
          : edge <= half + SURFACE_SHOULDER_WIDTH
            ? 'shoulder'
            : 'deep';
      out.s = s;
      out.lateral = lateral;
      out.tangentX = tangent.x / horizontal;
      out.tangentZ = tangent.z / horizontal;
      out.roadSlope = tangent.y / horizontal;
      out.height = heightFromFrame(x, z, lateral, half, f.pos.y);

      const y0 = f.pos.y;
      const ya = track.sampleInto(s - SLOPE_PROBE, probe).pos.y;
      const yb = track.sampleInto(s + SLOPE_PROBE, probe).pos.y;
      out.roadCurvatureY = (yb - 2 * y0 + ya) / (SLOPE_PROBE * SLOPE_PROBE);

      // Finite differences of the same height field the car is placed on, so the normal
      // can never disagree with the surface. The hint keeps every tap on this branch.
      const east = heightOnly(x + NORMAL_EPS, z, s);
      const west = heightOnly(x - NORMAL_EPS, z, s);
      const north = heightOnly(x, z + NORMAL_EPS, s);
      const south = heightOnly(x, z - NORMAL_EPS, s);
      const gx = (west - east) / (2 * NORMAL_EPS);
      const gz = (south - north) / (2 * NORMAL_EPS);
      const inv = 1 / Math.hypot(gx, 1, gz);
      out.normalX = gx * inv;
      out.normalY = inv;
      out.normalZ = gz * inv;
      return out;
    },
  };
}
