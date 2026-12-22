import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createTrack } from './track';
import { JUMP_LIP, registerJumps } from './jumps';
import { mulberry32 } from '../core/rng';
import type { TrackDef, TrackQuery, TrackSample } from '../core/types';

/**
 * Points are laid out as (R cos a, R sin a) in the XZ plane. With +Y up and
 * right = cross(tangent, +Y), increasing `a` runs clockwise from the driver's
 * seat, so it is a right-hander: curvature is negative.
 */
function ring(radius: number, count: number, direction: 1 | -1 = 1): TrackDef {
  const controlPoints = [];
  for (let i = 0; i < count; i++) {
    const a = ((i / count) * Math.PI * 2) * direction;
    controlPoints.push({ x: radius * Math.cos(a), z: radius * Math.sin(a), y: 0 });
  }
  return { controlPoints, defaultWidth: 8 };
}

describe('createTrack', () => {
  it('builds a closed circle with the right length for both windings', () => {
    const radius = 120;
    for (const direction of [1, -1] as const) {
      const track = createTrack(ring(radius, 16, direction));
      const expected = 2 * Math.PI * radius;
      expect(Math.abs(track.length - expected) / expected).toBeLessThan(0.005);
    }
  });

  it('returns unit tangents and horizontal perpendicular right vectors', () => {
    const track = createTrack(ring(120, 16));
    for (let i = 0; i < 40; i++) {
      const s = (i / 40) * track.length;
      const { tangent, right } = track.sample(s);
      expect(tangent.length()).toBeCloseTo(1, 6);
      expect(right.length()).toBeCloseTo(1, 6);
      expect(right.y).toBe(0);
      expect(right.dot(tangent)).toBeCloseTo(0, 6);

      const horizontal = new THREE.Vector3(tangent.x, 0, tangent.z).normalize();
      const expectedRight = new THREE.Vector3()
        .crossVectors(horizontal, new THREE.Vector3(0, 1, 0))
        .normalize();
      expect(right.x).toBeCloseTo(expectedRight.x, 6);
      expect(right.z).toBeCloseTo(expectedRight.z, 6);
    }
  });

  it('measures curvature with the sign of the turn', () => {
    const radius = 120;
    for (const [direction, sign] of [[1, -1], [-1, 1]] as const) {
      const track = createTrack(ring(radius, 32, direction));
      for (let i = 0; i < 20; i++) {
        const s = (i / 20) * track.length;
        const k = track.sample(s).curvature;
        expect(Math.abs(k - sign / radius)).toBeLessThan((1 / radius) * 0.08);
      }
    }
  });

  it('interpolates width smoothly between control points', () => {
    const def = ring(120, 8);
    def.controlPoints[0].width = 12;
    def.controlPoints[4].width = 4;
    const track = createTrack(def);

    const at0 = track.nearest(def.controlPoints[0].x, def.controlPoints[0].z);
    expect(track.sample(at0.s).width).toBeCloseTo(12, 1);
    const at4 = track.nearest(def.controlPoints[4].x, def.controlPoints[4].z);
    expect(track.sample(at4.s).width).toBeCloseTo(4, 1);

    const mid = track.sample((at0.s + at4.s) / 2);
    expect(mid.width).toBeGreaterThan(4);
    expect(mid.width).toBeLessThan(12);
  });

  it('wraps s, including negative values', () => {
    const track = createTrack(ring(120, 16));
    const L = track.length;

    const a = track.sample(0.3);
    const b = track.sample(0.3 + L);
    expect(a.pos.distanceTo(b.pos)).toBeLessThan(1e-6);

    const c = track.sample(-0.3);
    const d = track.sample(L - 0.3);
    expect(c.pos.distanceTo(d.pos)).toBeLessThan(1e-6);
    expect(c.s).toBeCloseTo(d.s, 6);
    expect(c.s).toBeGreaterThanOrEqual(0);
    expect(c.s).toBeLessThan(L);
  });

  it('finds the nearest point with distance and lateral sign', () => {
    const radius = 120;
    for (const [direction, expectedLateral] of [[1, -3], [-1, 3]] as const) {
      const track = createTrack(ring(radius, 32, direction));
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const x = (radius + 3) * Math.cos(a);
        const z = (radius + 3) * Math.sin(a);
        const q = track.nearest(x, z);
        expect(q.dist).toBeCloseTo(3, 1);
        expect(q.lateral).toBeCloseTo(expectedLateral, 1);
        expect(q.width).toBeCloseTo(8, 1);
        expect(Math.abs(q.roadY)).toBeLessThan(0.01);
      }
    }
  });

  it('matches a brute-force nearest search', () => {
    const track = createTrack(ring(120, 16));
    const rand = mulberry32(7);
    const bounds = track.bounds(0);
    for (let i = 0; i < 200; i++) {
      const x = bounds.minX + rand() * (bounds.maxX - bounds.minX);
      const z = bounds.minZ + rand() * (bounds.maxZ - bounds.minZ);
      const q = track.nearest(x, z);
      const c = track.sample(q.s).pos;
      const brute = Math.hypot(x - c.x, z - c.z);
      expect(brute).toBeCloseTo(q.dist, 1);
    }
  });

  it('adds a kicker lip before a jump control point', () => {
    const def = ring(140, 16);
    def.controlPoints[3].jump = true;
    registerJumps(def, [{ point: 3, kind: 'kicker' }]);
    const track = createTrack(def);

    const jump = def.controlPoints[3];
    const sJump = track.nearest(jump.x, jump.z).s;
    const lip = track.sample(sJump).pos.y;

    expect(lip).toBeCloseTo(JUMP_LIP.kicker, 1);
    expect(lip - track.sample(sJump + 4).pos.y).toBeGreaterThan(1);
    expect(Math.abs(track.sample(sJump - 20).pos.y)).toBeLessThan(0.05);
    expect(Math.abs(track.sample(sJump + 10).pos.y)).toBeLessThan(0.05);
  });

  it('builds a smaller lip for a crest jump than for a kicker', () => {
    const make = (kind: 'crest' | 'kicker') => {
      const def = ring(140, 16);
      def.controlPoints[3].jump = true;
      registerJumps(def, [{ point: 3, kind }]);
      const track = createTrack(def);
      const jump = def.controlPoints[3];
      return track.sample(track.nearest(jump.x, jump.z).s).pos.y;
    };
    expect(make('crest')).toBeLessThan(make('kicker'));
    expect(make('crest')).toBeGreaterThan(0.5);
  });

  it('writes sampleInto and nearestInto into the caller object', () => {
    const track = createTrack(ring(120, 16));

    const sampleInto = track.sampleInto;
    const nearestInto = track.nearestInto;

    const fresh = track.sample(17);
    const out: TrackSample = {
      s: -1,
      pos: new THREE.Vector3(),
      tangent: new THREE.Vector3(),
      right: new THREE.Vector3(),
      width: -1,
      curvature: NaN,
    };
    const sampleResult = sampleInto(17, out);
    expect(sampleResult).toBe(out);
    expect(out.s).toBeCloseTo(fresh.s, 9);
    expect(out.pos.equals(fresh.pos)).toBe(true);
    expect(out.tangent.equals(fresh.tangent)).toBe(true);
    expect(out.right.equals(fresh.right)).toBe(true);
    expect(out.width).toBeCloseTo(fresh.width, 9);
    expect(out.curvature).toBeCloseTo(fresh.curvature, 9);

    const query = track.nearest(50, 20);
    const queryOut: TrackQuery = {
      s: -1,
      dist: -1,
      lateral: 0,
      roadY: 0,
      width: 0,
    };
    const nearestResult = nearestInto(50, 20, queryOut);
    expect(nearestResult).toBe(queryOut);
    expect(queryOut.s).toBeCloseTo(query.s, 9);
    expect(queryOut.dist).toBeCloseTo(query.dist, 9);
    expect(queryOut.lateral).toBeCloseTo(query.lateral, 9);
    expect(queryOut.roadY).toBeCloseTo(query.roadY, 9);
    expect(queryOut.width).toBeCloseTo(query.width, 9);
  });

  it('answers 100k nearest queries quickly', () => {
    const track = createTrack(ring(140, 16));
    const bounds = track.bounds(0);
    const rand = mulberry32(3);
    const start = performance.now();
    let acc = 0;
    for (let i = 0; i < 100_000; i++) {
      const x = bounds.minX + rand() * (bounds.maxX - bounds.minX);
      const z = bounds.minZ + rand() * (bounds.maxZ - bounds.minZ);
      acc += track.nearest(x, z).dist;
    }
    const elapsed = performance.now() - start;
    expect(acc).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(1000);
  });

  it('pads the centreline bounds', () => {
    const track = createTrack(ring(120, 16));
    const bounds = track.bounds(10);
    expect(bounds.minX).toBeCloseTo(-130, 0);
    expect(bounds.maxX).toBeCloseTo(130, 0);
    expect(bounds.minZ).toBeCloseTo(-130, 0);
    expect(bounds.maxZ).toBeCloseTo(130, 0);
  });
});
