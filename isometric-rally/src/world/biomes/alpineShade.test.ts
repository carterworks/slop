import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { TerrainShade, TerrainShadeInput } from '../../core/types';
import { createTrack } from '../../track/track';
import { ALPINE_TRACK } from './alpine';
import { ALPINE_PRINT } from './alpinePrint';
import { alpineShade } from './alpineShade';
import { alpineBaseHeight } from './alpineTerrain';

const track = createTrack(ALPINE_TRACK);
const query = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };

/** Slope and normal exactly as the mesher reports them, from the drawn 4 m grid. */
function gridSlope(x: number, z: number, normal: THREE.Vector3): number {
  const step = 4;
  const dx = (alpineBaseHeight(x + step, z) - alpineBaseHeight(x - step, z)) / (2 * step);
  const dz = (alpineBaseHeight(x, z + step) - alpineBaseHeight(x, z - step)) / (2 * step);
  normal.set(-dx, 1, -dz).normalize();
  return 1 - normal.y;
}

const snowRecipes = new Set(
  (['snowLit', 'snowGlint', 'snowMid', 'snowSlab'] as const).map(
    (role) => ALPINE_PRINT.roles[role]!,
  ),
);
const roleName = new Map<number, string>();
for (const role of [
  'snowLit',
  'snowGlint',
  'snowMid',
  'snowSlab',
  'snowShadow',
  'ice',
  'dirtLit',
  'dirtMid',
  'rockLit',
] as const) {
  const id = ALPINE_PRINT.roles[role];
  if (id !== undefined && !roleName.has(id)) roleName.set(id, role);
}

describe('alpine terrain shade', () => {
  it('writes a valid recipe id and a small bias across a synthetic sweep', () => {
    const normal = new THREE.Vector3(0, 1, 0);
    const input: TerrainShadeInput = {
      x: 0,
      z: 0,
      height: 0,
      slope: 0,
      roadEdgeDist: 0,
      normal,
    };
    const out: TerrainShade = { recipe: -1, bias: 0 };
    let seen = 0;
    for (let i = 0; i < 24; i++) {
      for (let j = 0; j < 24; j++) {
        for (const [slope, edge] of [
          [0, 40],
          [0.2, 8],
          [0.5, 1],
          [0.7, 0.2],
          [0.9, -2],
        ] as const) {
          input.x = -240 + (480 * i) / 23;
          input.z = -240 + (480 * j) / 23;
          input.height = Math.sin(i * 0.7 + j * 0.3) * 12;
          input.slope = slope;
          input.roadEdgeDist = edge;
          normal.set(0.2, 1 - slope, 0.1).normalize();
          alpineShade(input, out);
          expect(Number.isInteger(out.recipe), `${input.x},${input.z}`).toBe(true);
          expect(out.recipe).toBeGreaterThanOrEqual(0);
          expect(out.recipe).toBeLessThan(ALPINE_PRINT.recipes.length);
          expect(Number.isInteger(out.bias)).toBe(true);
          expect(Math.abs(out.bias)).toBeLessThanOrEqual(1);
          seen++;
        }
      }
    }
    expect(seen).toBeGreaterThan(1000);
  });

  it('keeps snow the dominant cover, with no single recipe owning the frame', () => {
    const normal = new THREE.Vector3();
    const input: TerrainShadeInput = {
      x: 0,
      z: 0,
      height: 0,
      slope: 0,
      roadEdgeDist: 0,
      normal,
    };
    const out: TerrainShade = { recipe: -1, bias: 0 };
    const counts = new Map<number, number>();
    let total = 0;
    let snow = 0;

    const bounds = track.bounds(90);
    for (let z = bounds.minZ; z <= bounds.maxZ; z += 4) {
      for (let x = bounds.minX; x <= bounds.maxX; x += 4) {
        const dist = track.nearestInto(x, z, query).dist - query.width / 2;
        // The road deck is not terrain; shade the shelf outside the shoulder.
        if (dist < 1.5 || dist > 90) continue;
        input.x = x;
        input.z = z;
        input.height = alpineBaseHeight(x, z);
        input.slope = gridSlope(x, z, normal);
        input.roadEdgeDist = dist;
        alpineShade(input, out);
        counts.set(out.recipe, (counts.get(out.recipe) ?? 0) + 1);
        total++;
        if (snowRecipes.has(out.recipe)) snow++;
      }
    }

    expect(total).toBeGreaterThan(4000);

    const shares = [...counts]
      .map(([id, count]) => [roleName.get(id) ?? `#${id}`, count / total] as const)
      .sort((a, b) => b[1] - a[1]);
    console.log(
      `alpine shade shares over ${total} points: ` +
        shares.map(([role, share]) => `${role} ${(share * 100).toFixed(1)}%`).join(', '),
    );

    expect(snow / total).toBeGreaterThan(0.6);
    // The 35% rule is a *frame* rule, measured on the cel target in the README pose
    // sweep; this uniform map sample is all open terrain and runs a few points hot
    // (38.5% mid here against 32.3% in the worst frame), so its ceiling is 40%.
    for (const [, share] of shares) expect(share).toBeLessThan(0.4);

    // Slabs are an accent, not a field: the lavender patches must stay sparse on the
    // map as well as in the frame, or the pass reads pink (round 8 A1).
    const slabShare = counts.get(ALPINE_PRINT.roles.snowSlab!) ?? 0;
    expect(slabShare / total).toBeLessThan(0.1);

    // Gold glint is the sparkle, not the cover: broad pale-yellow fields read as
    // desert sand instead of sunlit snow.
    const glint = counts.get(ALPINE_PRINT.roles.snowGlint!) ?? 0;
    expect(glint / total).toBeGreaterThanOrEqual(0.08);
    expect(glint / total).toBeLessThanOrEqual(0.12);

    // Each patch field is reachable: glint, drift, slab, scree and steep rock all appear.
    for (const role of ['snowGlint', 'snowMid', 'snowSlab', 'dirtLit', 'rockLit'] as const) {
      const id = ALPINE_PRINT.roles[role]!;
      expect(counts.get(id) ?? 0, role).toBeGreaterThan(total * 0.01);
    }

    // Slabs are lit ground: the away-face recipe must never be a base colour again.
    expect(counts.get(ALPINE_PRINT.roles.snowShadow!) ?? 0).toBe(0);
  });

  it('writes snowSlab on a drift slab and glosses it as a lit tint', () => {
    const slab = ALPINE_PRINT.recipes[ALPINE_PRINT.roles.snowSlab!]!;
    const shadow = ALPINE_PRINT.recipes[ALPINE_PRINT.roles.snowShadow!]!;
    // One ink level under the away face on C, none on M: a pale lavender, not a bruise.
    expect(slab.c).toBe(shadow.c - 1);
    expect(slab.m).toBe(shadow.m);
  });

  it('puts glint only where the sun catches the slope', () => {
    const normal = new THREE.Vector3();
    const input: TerrainShadeInput = {
      x: 0,
      z: 0,
      height: 0,
      slope: 0,
      roadEdgeDist: 12,
      normal,
    };
    const out: TerrainShade = { recipe: -1, bias: 0 };
    const glintId = ALPINE_PRINT.roles.snowGlint!;
    const bounds = track.bounds(80);
    let glintPoints = 0;
    let awayGlint = 0;

    for (let z = bounds.minZ; z <= bounds.maxZ; z += 8) {
      for (let x = bounds.minX; x <= bounds.maxX; x += 8) {
        input.x = x;
        input.z = z;
        input.height = alpineBaseHeight(x, z);
        input.slope = gridSlope(x, z, normal);
        if (alpineShade(input, out).recipe !== glintId) continue;
        glintPoints++;
        // Same point, same crest probe, but a face turned away from the sun.
        normal.set(0.6, 0.8, -0.6).normalize();
        if (alpineShade(input, out).recipe === glintId) awayGlint++;
      }
    }

    expect(glintPoints).toBeGreaterThan(20);
    expect(awayGlint, 'glint on a slope turned away from the sun').toBe(0);
  });
});
