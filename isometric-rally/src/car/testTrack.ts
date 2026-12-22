import * as THREE from 'three';
import type { Bounds, Track, TrackQuery, TrackSample } from '../core/types';

export interface TestTrackOptions {
  /** Radius of the circle, or of the two stadium ends. */
  radius?: number;
  width?: number;
  shape?: 'circle' | 'stadium';
  /** Straight length per side for the stadium shape. */
  straight?: number;
  elevation?: (s: number, length: number) => number;
  /**
   * The ground steps down by `height` metres at `at` and stays down for `length`
   * metres, then ramps back up so the loop stays continuous at s = 0.
   */
  drop?: { at: number; height: number; length?: number };
}

interface PathPoint {
  x: number;
  z: number;
  heading: number;
  curvature: number;
}

/**
 * Analytic loop used by the car tests, so they do not depend on the real track
 * module. Arc length is horizontal; elevation is layered on afterwards.
 */
export function makeTestTrack(opts: TestTrackOptions = {}): Track {
  const R = opts.radius ?? 40;
  const width = opts.width ?? 10;
  const shape = opts.shape ?? 'circle';
  const straight = opts.straight ?? 60;
  const length =
    shape === 'circle' ? 2 * Math.PI * R : 2 * straight + 2 * Math.PI * R;
  const elevation =
    opts.elevation ??
    ((s: number) => {
      const drop = opts.drop;
      if (!drop) return 0;
      const end = drop.at + (drop.length ?? 40);
      const ramp = 10;
      if (s < drop.at) return 0;
      if (s < end) return -drop.height;
      if (s < end + ramp) return -drop.height * (1 - (s - end) / ramp);
      return 0;
    });

  const wrap = (s: number) => ((s % length) + length) % length;

  function path(s: number): PathPoint {
    const u = wrap(s);
    if (shape === 'circle') {
      const theta = u / R;
      return {
        x: R * Math.cos(theta),
        z: R * Math.sin(theta),
        heading: -theta,
        curvature: -1 / R,
      };
    }
    const arc = Math.PI * R;
    if (u < straight) {
      return { x: -R, z: -straight / 2 + u, heading: 0, curvature: 0 };
    }
    if (u < straight + arc) {
      const theta = (u - straight) / R;
      return {
        x: -R * Math.cos(theta),
        z: straight / 2 + R * Math.sin(theta),
        heading: theta,
        curvature: 1 / R,
      };
    }
    if (u < 2 * straight + arc) {
      return {
        x: R,
        z: straight / 2 - (u - straight - arc),
        heading: Math.PI,
        curvature: 0,
      };
    }
    const theta = (u - 2 * straight - arc) / R;
    return {
      x: R * Math.cos(theta),
      z: -straight / 2 - R * Math.sin(theta),
      heading: Math.PI + theta,
      curvature: 1 / R,
    };
  }

  function slope(s: number): number {
    const d = 0.3;
    return (elevation(wrap(s), length) - elevation(wrap(s - d), length)) / d;
  }

  function sampleInto(s: number, out: TrackSample): TrackSample {
    const p = path(s);
    const y = elevation(wrap(s), length);
    const grade = slope(s);
    const inv = 1 / Math.hypot(1, grade);
    out.s = wrap(s);
    out.pos.set(p.x, y, p.z);
    out.tangent.set(
      Math.sin(p.heading) * inv,
      grade * inv,
      Math.cos(p.heading) * inv,
    );
    out.right.set(-Math.cos(p.heading), 0, Math.sin(p.heading));
    out.width = width;
    out.curvature = p.curvature;
    return out;
  }

  const emptySample = (): TrackSample => ({
    s: 0,
    pos: new THREE.Vector3(),
    tangent: new THREE.Vector3(),
    right: new THREE.Vector3(),
    width: 0,
    curvature: 0,
  });

  function sample(s: number): TrackSample {
    return sampleInto(s, emptySample());
  }

  const steps = Math.max(64, Math.ceil(length / 0.2));
  const dense: { s: number; x: number; z: number }[] = [];
  for (let i = 0; i < steps; i++) {
    const s = (i / steps) * length;
    const p = path(s);
    dense.push({ s, x: p.x, z: p.z });
  }

  const nearestSample = emptySample();

  function nearestInto(x: number, z: number, out: TrackQuery): TrackQuery {
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < dense.length; i++) {
      const d = (dense[i].x - x) ** 2 + (dense[i].z - z) ** 2;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    const p = dense[best];
    const smp = sampleInto(p.s, nearestSample);
    const lateral =
      (x - smp.pos.x) * smp.right.x + (z - smp.pos.z) * smp.right.z;
    out.s = p.s;
    out.dist = Math.abs(lateral);
    out.lateral = lateral;
    out.roadY = smp.pos.y;
    out.width = width;
    return out;
  }

  function nearest(x: number, z: number): TrackQuery {
    return nearestInto(x, z, {
      s: 0,
      dist: 0,
      lateral: 0,
      roadY: 0,
      width: 0,
    });
  }

  function bounds(pad: number): Bounds {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of dense) {
      minX = Math.min(minX, p.x);
      maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z);
      maxZ = Math.max(maxZ, p.z);
    }
    return {
      minX: minX - pad,
      maxX: maxX + pad,
      minZ: minZ - pad,
      maxZ: maxZ + pad,
    };
  }

  const heightQuery = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };

  return {
    length,
    sample,
    sampleInto,
    nearest,
    nearestInto,
    bounds,
    heightAt(x: number, z: number) {
      return elevation(nearestInto(x, z, heightQuery).s, length);
    },
  } as Track & { heightAt(x: number, z: number): number };
}

/** Convenience height lookup for tests: the road surface of a test track. */
export function testHeightAt(track: Track): (x: number, z: number) => number {
  const withHeight = track as Track & { heightAt(x: number, z: number): number };
  return (x, z) => withHeight.heightAt(x, z);
}
