import { describe, expect, it } from 'vitest';
import { mulberry32 } from '../../core/rng';
import { createTrack } from '../../track/track';
import { ALPINE_TRACK } from './alpine';
import { alpineBaseHeight } from './alpineTerrain';

const track = createTrack(ALPINE_TRACK);
const query = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };

function roadDistance(x: number, z: number): number {
  return track.nearestInto(x, z, query).dist;
}

/** Bilinear reconstruction from the 4 m terrain lattice, the grid the mesher samples. */
function bilinear(x: number, z: number): number {
  const gx = Math.floor(x / 4);
  const gz = Math.floor(z / 4);
  const fx = x / 4 - gx;
  const fz = z / 4 - gz;
  const h00 = alpineBaseHeight(gx * 4, gz * 4);
  const h10 = alpineBaseHeight((gx + 1) * 4, gz * 4);
  const h01 = alpineBaseHeight(gx * 4, (gz + 1) * 4);
  const h11 = alpineBaseHeight((gx + 1) * 4, (gz + 1) * 4);
  return h00 * (1 - fx) * (1 - fz) + h10 * fx * (1 - fz) + h01 * (1 - fx) * fz + h11 * fx * fz;
}

describe('alpine terrain height', () => {
  it('is deterministic', () => {
    const rng = mulberry32(0x1234);
    const points: [number, number][] = [];
    for (let i = 0; i < 300; i++) points.push([rng() * 600 - 300, rng() * 600 - 300]);
    const first = points.map(([x, z]) => alpineBaseHeight(x, z));
    const second = points.map(([x, z]) => alpineBaseHeight(x, z));
    expect(second).toEqual(first);
    expect(alpineBaseHeight(64, -128)).toBe(alpineBaseHeight(64, -128));
  });

  it('is exactly the 4 m lattice the terrain LOD draws', () => {
    const rng = mulberry32(0xbeef);
    for (let i = 0; i < 400; i++) {
      const x = rng() * 600 - 300;
      const z = rng() * 600 - 300;
      expect(alpineBaseHeight(x, z)).toBeCloseTo(bilinear(x, z), 9);
    }
  });

  it('carries no detail finer than the LOD grid', () => {
    // A wave shorter than the lattice aliases into large jumps between nodes and a
    // large bend at the centre of every 8 m cell. Sampling a shipped biome the same
    // way gives forest 20.1 m / 16.8 m and desert 9.4 m / 8.1 m; alpine stays below
    // both, because its mountain mass is authored at ~125-250 m.
    let maxStep = 0;
    let maxBend = 0;
    for (let z = -300; z <= 300; z += 8) {
      for (let x = -300; x <= 300; x += 8) {
        const h00 = alpineBaseHeight(x, z);
        const h10 = alpineBaseHeight(x + 8, z);
        const h01 = alpineBaseHeight(x, z + 8);
        const h11 = alpineBaseHeight(x + 8, z + 8);
        maxStep = Math.max(
          maxStep,
          Math.abs(alpineBaseHeight(x + 4, z) - h00),
          Math.abs(alpineBaseHeight(x, z + 4) - h00),
        );
        const centre = (h00 + h10 + h01 + h11) / 4;
        maxBend = Math.max(maxBend, Math.abs(alpineBaseHeight(x + 4, z + 4) - centre));
      }
    }
    console.log(`alpine lattice: max 4 m step ${maxStep.toFixed(2)} m, max 8 m bend ${maxBend.toFixed(2)} m`);
    expect(maxStep).toBeLessThan(10);
    expect(maxBend).toBeLessThan(6);
  });

  it('reaches mountain scale near the track while the corridor stays a smooth shelf', () => {
    let min = Infinity;
    let max = -Infinity;
    for (let z = -320; z <= 320; z += 4) {
      for (let x = -320; x <= 320; x += 4) {
        if (roadDistance(x, z) > 200) continue;
        const h = alpineBaseHeight(x, z);
        if (h < min) min = h;
        if (h > max) max = h;
      }
    }
    console.log(
      `alpine relief within 200 m of the track: ${min.toFixed(1)}..${max.toFixed(1)} m (${(max - min).toFixed(1)} m)`,
    );
    expect(max - min).toBeGreaterThanOrEqual(60);

    let maxCentreError = 0;
    let maxBump = 0;
    let maxBank = 0;
    for (let s = 0; s < track.length; s += 5) {
      const sample = track.sample(s);
      const centre = alpineBaseHeight(sample.pos.x, sample.pos.z);
      maxCentreError = Math.max(maxCentreError, Math.abs(centre - sample.pos.y));

      // Legitimate road grade is fine; a local shelf or kink in the corridor is not.
      const before = track.sample(s - 10);
      const after = track.sample(s + 10);
      const bump =
        centre -
        (alpineBaseHeight(before.pos.x, before.pos.z) + alpineBaseHeight(after.pos.x, after.pos.z)) / 2;
      maxBump = Math.max(maxBump, Math.abs(bump));

      // Round 4: the camera sits at +X/+Z, so a foreground bank prints over the road.
      const cameraSide = sample.right.x + sample.right.z >= 0 ? 1 : -1;
      for (const out of [2, 8, 16, 30]) {
        const lateral = cameraSide * (sample.width / 2 + out);
        const x = sample.pos.x + sample.right.x * lateral;
        const z = sample.pos.z + sample.right.z * lateral;
        maxBank = Math.max(maxBank, alpineBaseHeight(x, z) - sample.pos.y);
      }
    }
    console.log(
      `alpine corridor: centre error ${maxCentreError.toFixed(2)} m, bump ${maxBump.toFixed(2)} m, ` +
        `camera-side bank ${maxBank.toFixed(2)} m`,
    );
    expect(maxCentreError).toBeLessThan(3);
    expect(maxBump).toBeLessThan(2);
    expect(maxBank).toBeLessThan(6);
  });
});
