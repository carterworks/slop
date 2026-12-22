import { describe, expect, it } from 'vitest';
import type { Biome, TrackDef } from '../core/types';
import { createGround } from '../track/ground';
import { createTerrainHeightAt } from '../track/terrainMesh';
import { createTrack } from '../track/track';
import { biomes } from '../world/biomes';
import {
  createSurfaceQuery,
  SURFACE_DECK_LIFT,
  SURFACE_SHOULDER_WIDTH,
  type SurfaceSample,
} from './surface';
import { makeTestTrack, type TestTrackOptions } from './testTrack';

const terrain: Biome['terrain'] = {
  baseHeight: (x, z) => 1.5 * Math.sin(x * 0.01) + 1.2 * Math.cos(z * 0.013),
  shade: (_input, out) => out,
};

const blank = (): SurfaceSample => ({
  kind: 'road',
  height: 0,
  normalX: 0,
  normalY: 1,
  normalZ: 0,
  s: 0,
  lateral: 0,
  tangentX: 1,
  tangentZ: 0,
  roadSlope: 0,
  roadCurvatureY: 0,
});

const wrapDelta = (d: number, length: number): number =>
  ((((d + length / 2) % length) + length) % length) - length / 2;

function setup(opts: TestTrackOptions = {}) {
  const track = makeTestTrack({ radius: 40, width: 10, ...opts });
  const ground = createGround(terrain, track);
  return { track, ground };
}

/**
 * Two straights 8 m apart joined by U-turns: the road runs alongside itself with a
 * genuine near-miss, far apart in s. Loose enough not to overlap once carved.
 */
function paperclip(): TrackDef {
  const controlPoints = [
    { x: 0, y: 0, z: -4 },
    { x: 100, y: 0, z: -4 },
    { x: 120, y: 0, z: 0 },
    { x: 100, y: 0, z: 4 },
    { x: 0, y: 0, z: 4 },
    { x: -20, y: 0, z: 0 },
  ];
  return { controlPoints, defaultWidth: 8 };
}

describe('surface query', () => {
  it('classifies road, shoulder and deep by lateral distance', () => {
    const { track, ground } = setup();
    const surface = createSurfaceQuery(track, ground);
    const out = blank();
    const p = track.sample(track.length * 0.37);
    const half = p.width / 2;

    const cases: { lateral: number; kind: SurfaceSample['kind'] }[] = [
      { lateral: 0, kind: 'road' },
      { lateral: half - 0.05, kind: 'road' },
      { lateral: -half + 0.05, kind: 'road' },
      { lateral: half + 0.05, kind: 'shoulder' },
      { lateral: -half - 0.05, kind: 'shoulder' },
      { lateral: half + SURFACE_SHOULDER_WIDTH - 0.05, kind: 'shoulder' },
      { lateral: half + SURFACE_SHOULDER_WIDTH + 0.05, kind: 'deep' },
    ];
    for (const c of cases) {
      surface.sampleInto(
        p.pos.x + p.right.x * c.lateral,
        p.pos.z + p.right.z * c.lateral,
        out,
      );
      expect(out.kind, `lateral ${c.lateral.toFixed(2)}`).toBe(c.kind);
      expect(Math.abs(out.lateral)).toBeCloseTo(Math.abs(c.lateral), 2);
      expect(Math.sign(out.lateral)).toBe(Math.sign(c.lateral));
    }
  });

  it('signs lateral to the side given by right = cross(tangent, +Y)', () => {
    const { track, ground } = setup();
    const surface = createSurfaceQuery(track, ground);
    const out = blank();
    const p = track.sample(track.length * 0.2);
    const hl = Math.hypot(p.tangent.x, p.tangent.z);
    expect(p.right.x).toBeCloseTo(-p.tangent.z / hl, 5);
    expect(p.right.z).toBeCloseTo(p.tangent.x / hl, 5);

    surface.sampleInto(p.pos.x + p.right.x * 2, p.pos.z + p.right.z * 2, out);
    expect(out.lateral).toBeCloseTo(2, 2);
    expect(out.tangentX).toBeCloseTo(p.tangent.x / hl, 5);
    expect(out.tangentZ).toBeCloseTo(p.tangent.z / hl, 5);

    surface.sampleInto(p.pos.x - p.right.x * 2, p.pos.z - p.right.z * 2, out);
    expect(out.lateral).toBeCloseTo(-2, 2);

    // Same side, magnitude and station the track's own nearest lookup reports.
    const rightX = p.pos.x + p.right.x * 2;
    const rightZ = p.pos.z + p.right.z * 2;
    surface.sampleInto(rightX, rightZ, out);
    const q = track.nearest(rightX, rightZ);
    expect(out.lateral).toBeCloseTo(q.lateral, 1);
    expect(out.s).toBeCloseTo(q.s, 0);
  });

  it('sits on the road deck on the centreline', () => {
    const { track, ground } = setup({
      radius: 90,
      elevation: (s, length) => 4 * Math.sin((2 * Math.PI * s) / length),
    });
    const surface = createSurfaceQuery(track, ground);
    const out = blank();
    for (let i = 0; i < 12; i++) {
      const s = (i / 12) * track.length;
      const p = track.sample(s);
      surface.sampleInto(p.pos.x, p.pos.z, out);
      expect(out.kind).toBe('road');
      expect(out.height).toBeCloseTo(p.pos.y + SURFACE_DECK_LIFT, 3);
    }
  });

  it('uses the drawn terrain off the road', () => {
    const { track, ground } = setup();
    const drawn = (x: number, z: number) => terrain.baseHeight(x, z) + 0.5;
    const surface = createSurfaceQuery(track, ground, drawn);
    const out = blank();
    for (const s of [0.1, 0.33, 0.62, 0.85]) {
      const p = track.sample(track.length * s);
      for (const sign of [1, -1]) {
        const x = p.pos.x + p.right.x * sign * 12;
        const z = p.pos.z + p.right.z * sign * 12;
        surface.sampleInto(x, z, out);
        expect(out.kind).toBe('deep');
        expect(out.height).toBeCloseTo(drawn(x, z), 6);
      }
    }
  });

  it('meets the drawn terrain across the shoulder edge', () => {
    const { track, ground } = setup();
    // The carved ground is what the drawn lattice shows next to the road.
    const surface = createSurfaceQuery(track, ground, (x, z) => ground.heightAt(x, z));
    const out = blank();
    const p = track.sample(track.length * 0.45);
    const half = p.width / 2;
    const heightAtLateral = (lateral: number) => {
      surface.sampleInto(
        p.pos.x + p.right.x * lateral,
        p.pos.z + p.right.z * lateral,
        out,
      );
      return out.height;
    };

    const deck = p.pos.y + SURFACE_DECK_LIFT;
    const edge = half + SURFACE_SHOULDER_WIDTH;
    expect(heightAtLateral(0)).toBeCloseTo(deck, 3);
    expect(heightAtLateral(half + 0.05)).toBeLessThan(deck);

    let previous = heightAtLateral(0);
    for (let lateral = 0.05; lateral <= edge + 1; lateral += 0.05) {
      const h = heightAtLateral(lateral);
      expect(Math.abs(h - previous), `step at lateral ${lateral.toFixed(2)}`).toBeLessThan(0.05);
      previous = h;
    }
    expect(heightAtLateral(edge + 0.05)).toBeCloseTo(ground.heightAt(
      p.pos.x + p.right.x * (edge + 0.05),
      p.pos.z + p.right.z * (edge + 0.05),
    ), 3);
  });

  it('points normals up on gentle ground', () => {
    const { track, ground } = setup();
    const drawn = (x: number, z: number) => terrain.baseHeight(x, z);
    const surface = createSurfaceQuery(track, ground, drawn);
    const out = blank();
    for (const f of [0.08, 0.31, 0.55, 0.79]) {
      const p = track.sample(track.length * f);
      for (const lateral of [0, 8, -8, 20]) {
        surface.sampleInto(
          p.pos.x + p.right.x * lateral,
          p.pos.z + p.right.z * lateral,
          out,
        );
        expect(out.normalY, `s ${f} lateral ${lateral}`).toBeGreaterThan(0.5);
        expect(Math.hypot(out.normalX, out.normalY, out.normalZ)).toBeCloseTo(1, 5);
      }
    }
  });

  it('reports the sign and size of the known road rise', () => {
    const amplitude = 8;
    const { track, ground } = setup({
      radius: 60,
      elevation: (s, length) =>
        -amplitude * Math.cos((2 * Math.PI * s) / length),
    });
    const surface = createSurfaceQuery(track, ground);
    const out = blank();
    const k = (2 * Math.PI) / track.length;
    const slopeAt = (s: number) => amplitude * k * Math.sin(k * s);

    for (const s of [track.length * 0.25, track.length * 0.4]) {
      const p = track.sample(s);
      surface.sampleInto(p.pos.x, p.pos.z, out);
      expect(out.roadSlope).toBeGreaterThan(0);
      expect(out.roadSlope).toBeCloseTo(slopeAt(s), 2);
    }
    for (const s of [track.length * 0.6, track.length * 0.75]) {
      const p = track.sample(s);
      surface.sampleInto(p.pos.x, p.pos.z, out);
      expect(out.roadSlope).toBeLessThan(0);
      expect(out.roadSlope).toBeCloseTo(slopeAt(s), 2);
    }
  });

  it('reports vertical road curvature positive in a dip and negative over a crest', () => {
    const amplitude = 8;
    const { track, ground } = setup({
      radius: 60,
      elevation: (s, length) =>
        -amplitude * Math.cos((2 * Math.PI * s) / length),
    });
    const surface = createSurfaceQuery(track, ground);
    const out = blank();
    const k = (2 * Math.PI) / track.length;
    const curvatureAt = (s: number) => amplitude * k * k * Math.cos(k * s);

    const dip = track.sample(0);
    surface.sampleInto(dip.pos.x, dip.pos.z, out);
    expect(out.roadCurvatureY).toBeGreaterThan(0);
    expect(out.roadCurvatureY).toBeCloseTo(curvatureAt(0), 6);

    const crest = track.sample(track.length / 2);
    surface.sampleInto(crest.pos.x, crest.pos.z, out);
    expect(out.roadCurvatureY).toBeLessThan(0);
    expect(out.roadCurvatureY).toBeCloseTo(curvatureAt(track.length / 2), 6);
  });

  it('keeps s on its own branch where the track runs alongside itself', () => {
    const track = createTrack(paperclip());
    const ground = createGround(terrain, track);
    const surface = createSurfaceQuery(track, ground);
    const out = blank();

    const nearestX = (target: number, from: number, to: number, step: number) => {
      let best = from;
      let bestD = Infinity;
      for (let s = from; s <= to; s += step) {
        const d = Math.abs(track.sample(s).pos.x - target);
        if (d < bestD) {
          bestD = d;
          best = s;
        }
      }
      return best;
    };
    const sSouth = nearestX(50, 0, track.length / 2, 0.5);
    const sNorth = nearestX(50, track.length / 2, track.length, 0.5);
    const south = track.sample(sSouth);
    const north = track.sample(sNorth);
    const gap = Math.hypot(south.pos.x - north.pos.x, south.pos.z - north.pos.z);
    expect(gap, 'the two straights are a genuine near-miss').toBeLessThan(12);
    expect(Math.abs(wrapDelta(sNorth - sSouth, track.length))).toBeGreaterThan(40);

    // Drive along the south straight carrying the hint: s must stay on that branch.
    let hint = sSouth - 20;
    for (let s = sSouth - 20; s <= sSouth + 20; s += 0.25) {
      const p = track.sample(s);
      surface.sampleInto(p.pos.x + p.right.x * 0.6, p.pos.z + p.right.z * 0.6, out, hint);
      expect(wrapDelta(out.s - s, track.length), `s ${s.toFixed(1)}`).toBeLessThan(0.5);
      expect(wrapDelta(out.s - s, track.length)).toBeGreaterThan(-0.5);
      hint = out.s;
    }

    // A point 60% of the way to the other straight is nearer the far branch, so the
    // unhinted query picks it — while the hint from the south branch holds its own.
    const mx = south.pos.x + (north.pos.x - south.pos.x) * 0.6;
    const mz = south.pos.z + (north.pos.z - south.pos.z) * 0.6;
    surface.sampleInto(mx, mz, out, sSouth);
    expect(Math.abs(wrapDelta(out.s - sSouth, track.length))).toBeLessThan(20);
    const globalS = track.nearest(mx, mz).s;
    expect(Math.abs(wrapDelta(globalS - sNorth, track.length))).toBeLessThan(20);
  });

  it('rides the real forest track: deck on the road, drawn terrain off it', () => {
    const biome = biomes.forest;
    const track = createTrack(biome.track);
    const ground = createGround(biome.terrain, track);
    const drawn = createTerrainHeightAt(ground, track);
    const surface = createSurfaceQuery(track, ground, drawn);
    const out = blank();

    for (let i = 0; i < 12; i++) {
      const s = (i / 12) * track.length;
      const p = track.sample(s);
      surface.sampleInto(p.pos.x, p.pos.z, out);
      expect(out.kind).toBe('road');
      expect(out.height).toBeCloseTo(p.pos.y + SURFACE_DECK_LIFT, 3);
      expect(out.normalY).toBeGreaterThan(0.4);
    }

    let found = 0;
    for (let s = 0; s < track.length && found < 3; s += 17) {
      const p = track.sample(s);
      for (const sign of [1, -1]) {
        const x = p.pos.x + p.right.x * sign * 30;
        const z = p.pos.z + p.right.z * sign * 30;
        if (track.nearest(x, z).dist - track.nearest(x, z).width / 2 < 6) continue;
        surface.sampleInto(x, z, out);
        if (out.kind !== 'deep') continue;
        expect(out.height).toBeCloseTo(drawn(x, z), 6);
        found++;
      }
    }
    expect(found).toBeGreaterThanOrEqual(3);
  });

  it('follows the whole forest lap with a hint without jumping', () => {
    const biome = biomes.forest;
    const track = createTrack(biome.track);
    const ground = createGround(biome.terrain, track);
    const surface = createSurfaceQuery(track, ground, createTerrainHeightAt(ground, track));
    const out = blank();

    let hint = 0;
    for (let s = 0; s < track.length; s += 0.25) {
      const p = track.sample(s);
      surface.sampleInto(p.pos.x + p.right.x * 0.8, p.pos.z + p.right.z * 0.8, out, hint);
      const delta = wrapDelta(out.s - s, track.length);
      expect(delta, `s ${s.toFixed(1)}`).toBeGreaterThan(-1);
      expect(delta, `s ${s.toFixed(1)}`).toBeLessThan(2);
      hint = out.s;
    }
  });

  it('returns the sample object it was given and depends only on its inputs', () => {
    const { track, ground } = setup();
    const surface = createSurfaceQuery(track, ground);
    const p = track.sample(track.length * 0.5);
    const a = blank();
    const b = blank();
    expect(surface.sampleInto(p.pos.x, p.pos.z, a, 0)).toBe(a);
    surface.sampleInto(p.pos.x, p.pos.z, b, 0);
    expect(b).toEqual(a);
  });
});
