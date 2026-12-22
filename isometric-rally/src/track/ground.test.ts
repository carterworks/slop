import { describe, expect, it } from 'vitest';
import { createGround } from './ground';
import { createTrack } from './track';
import type { Biome, TrackDef } from '../core/types';

function ring(radius: number, count: number, direction: 1 | -1 = 1): TrackDef {
  const controlPoints = [];
  for (let i = 0; i < count; i++) {
    const a = ((i / count) * Math.PI * 2) * direction;
    controlPoints.push({ x: radius * Math.cos(a), z: radius * Math.sin(a), y: 0 });
  }
  return { controlPoints, defaultWidth: 8 };
}

const terrain: Biome['terrain'] = {
  baseHeight: (x, z) => 1.5 * Math.sin(x * 0.01) + 1.2 * Math.cos(z * 0.013),
  shade: (_input, out) => out,
};

describe('createGround', () => {
  it('keeps the ground just below the road on the centreline', () => {
    const track = createTrack(ring(150, 32));
    const ground = createGround(terrain, track);
    for (let i = 0; i < 16; i++) {
      const p = track.sample((i / 16) * track.length).pos;
      expect(ground.heightAt(p.x, p.z)).toBeCloseTo(p.y - 0.12, 2);
      expect(ground.heightAt(p.x, p.z)).toBeLessThan(p.y);
    }
  });

  it('reports negative road edge distance on the road', () => {
    const track = createTrack(ring(150, 32));
    const ground = createGround(terrain, track);
    const p = track.sample(track.length * 0.3).pos;
    expect(ground.roadEdgeDist(p.x, p.z)).toBeCloseTo(-4, 1);

    const outside = track.sample(track.length * 0.3);
    const x = outside.pos.x + outside.right.x * 10;
    const z = outside.pos.z + outside.right.z * 10;
    expect(ground.roadEdgeDist(x, z)).toBeCloseTo(6, 1);
  });

  it('settles on the natural terrain far from the road', () => {
    const track = createTrack(ring(150, 32));
    const ground = createGround(terrain, track);
    for (const [x, z] of [[900, 900], [-1200, 400], [0, -1500]]) {
      expect(ground.heightAt(x, z)).toBe(terrain.baseHeight(x, z));
    }
  });

  it('is continuous across the road edge', () => {
    const track = createTrack(ring(150, 32));
    const ground = createGround(terrain, track);
    for (const angle of [0.1, 1.3, 2.7, 4.4, 5.8]) {
      const sample = track.sample((angle / (Math.PI * 2)) * track.length);
      for (const sign of [1, -1]) {
        const origin = sample.pos.clone().addScaledVector(sample.right, sign * 40);
        let previous = ground.heightAt(origin.x, origin.z);
        for (let d = 0.25; d <= 80; d += 0.25) {
          const x = origin.x - sample.right.x * sign * d;
          const z = origin.z - sample.right.z * sign * d;
          const h = ground.heightAt(x, z);
          expect(Math.abs(h - previous)).toBeLessThan(0.5);
          previous = h;
        }
      }
    }
  });

  it('raises a berm on the outside of a tight corner', () => {
    const track = createTrack(ring(20, 24));
    const ground = createGround(terrain, track);
    const sample = track.sample(track.length * 0.2);
    // The berm sits outside the flat shoulder pad, clear of the road ribbon.
    const edge = sample.width / 2 + 5.5;
    // `direction = 1` is a right-hander here, so the outside of the corner is -right.
    const outside = sample.pos.clone().addScaledVector(sample.right, -edge);
    const inside = sample.pos.clone().addScaledVector(sample.right, edge);
    expect(ground.heightAt(outside.x, outside.z)).toBeGreaterThan(
      ground.heightAt(inside.x, inside.z) + 0.1,
    );
  });

  it('holds the carve flat for a whole terrain cell past the shoulder', () => {
    // A steep cross-slope: without the flat pad the 2 m terrain lattice bridges the
    // rising blend right outside the shoulder and prints above the road ribbon.
    const steep: Biome['terrain'] = {
      baseHeight: (x) => 8 + 1.5 * x,
      shade: (_input, out) => out,
    };
    const track = createTrack(ring(150, 32));
    const ground = createGround(steep, track);
    for (let i = 0; i < 32; i++) {
      const sample = track.sample((i / 32) * track.length);
      for (const sign of [1, -1]) {
        for (let d = 0; d <= 2.5; d += 0.5) {
          const lat = sign * (sample.width / 2 + d);
          const x = sample.pos.x + sample.right.x * lat;
          const z = sample.pos.z + sample.right.z * lat;
          const q = track.nearest(x, z);
          expect(ground.heightAt(x, z), `edge ${d}`).toBeCloseTo(q.roadY - 0.12, 6);
        }
      }
    }
  });

  it('uses the road elevation on sloped sections', () => {
    const def = ring(160, 32);
    def.controlPoints.forEach((p, i) => {
      p.y = Math.sin((i / 32) * Math.PI * 2) * 6;
    });
    const track = createTrack(def);
    const ground = createGround(terrain, track);
    for (let i = 0; i < 12; i++) {
      const p = track.sample((i / 12) * track.length).pos;
      expect(ground.heightAt(p.x, p.z)).toBeCloseTo(p.y - 0.12, 2);
    }
  });
});
