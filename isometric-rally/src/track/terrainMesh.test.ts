import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Biome, Track, TrackDef, TrackQuery } from '../core/types';
import { mulberry32 } from '../core/rng';
import { createTrack } from './track';
import { createGround, type Ground } from './ground';
import { buildTerrainMesh, createTerrainHeightAt } from './terrainMesh';
import { buildRoadMesh } from './roadMesh';
import { biomes } from '../world/biomes';

interface Built {
  biome: Biome;
  track: Track;
  ground: Ground;
  terrain: THREE.Group;
}

const built: Partial<Record<Biome['id'], Built>> = {};

function build(id: Biome['id'], def: TrackDef = biomes[id].track): Built {
  const biome = biomes[id];
  const track = createTrack(def);
  const ground = createGround(biome.terrain, track);
  const terrain = buildTerrainMesh(biome, ground, track);
  return { biome, track, ground, terrain };
}

beforeAll(() => {
  for (const id of ['forest', 'desert'] as const) built[id] = build(id);
});

interface TerrainTile extends THREE.Mesh {
  userData: { tileX: number; tileZ: number; div: number; step: number };
}

function terrainTiles(group: THREE.Group): TerrainTile[] {
  return group.children.filter((child) => (child as THREE.Mesh).isMesh) as TerrainTile[];
}

function tileAt(group: THREE.Group, x: number, z: number): TerrainTile {
  for (const tile of terrainTiles(group)) {
    const { tileX, tileZ, div, step } = tile.userData;
    const span = div * step;
    if (x >= tileX && x <= tileX + span && z >= tileZ && z <= tileZ + span) return tile;
  }
  throw new Error(`no terrain tile covers (${x.toFixed(1)}, ${z.toFixed(1)})`);
}

/**
 * Height the mesh draws at (x, z). Triangles are looked up geometrically because a
 * graded tile no longer stores two triangles per cell in cell order.
 */
function tileSurfaceHeightsAt(mesh: THREE.Mesh, x: number, z: number): number[] {
  const position = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
  const heights: number[] = [];
  for (let t = 0; t < position.count; t += 3) {
    const ax = position.getX(t);
    const az = position.getZ(t);
    const bx = position.getX(t + 1);
    const bz = position.getZ(t + 1);
    const cx = position.getX(t + 2);
    const cz = position.getZ(t + 2);
    const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    // A skirt triangle projects onto a line, so it can never win the point test.
    if (Math.abs(den) < 1e-9) continue;
    const w0 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / den;
    const w1 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / den;
    const w2 = 1 - w0 - w1;
    if (w0 >= -1e-6 && w1 >= -1e-6 && w2 >= -1e-6) {
      heights.push(w0 * position.getY(t) + w1 * position.getY(t + 1) + w2 * position.getY(t + 2));
    }
  }
  return heights;
}

function tileSurfaceHeightAt(mesh: THREE.Mesh, x: number, z: number): number {
  return tileSurfaceHeightsAt(mesh, x, z)[0] ?? Number.NaN;
}

function terrainSurfaceHeightAt(group: THREE.Group, x: number, z: number): number {
  return tileSurfaceHeightAt(tileAt(group, x, z), x, z);
}

/** Highest surface any mesh in the group draws at (x, z), skirts excluded. */
function surfaceHeightAt(group: THREE.Group, x: number, z: number): number {
  let best = -Infinity;
  for (const child of group.children) {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) continue;
    const sphere = mesh.geometry.boundingSphere;
    if (sphere) {
      const dx = x - sphere.center.x;
      const dz = z - sphere.center.z;
      if (dx * dx + dz * dz > sphere.radius * sphere.radius) continue;
    }
    const position = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let t = 0; t < position.count; t += 3) {
      const ax = position.getX(t);
      const az = position.getZ(t);
      const bx = position.getX(t + 1);
      const bz = position.getZ(t + 1);
      const cx = position.getX(t + 2);
      const cz = position.getZ(t + 2);
      const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(den) < 1e-9) continue;
      const w0 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / den;
      const w1 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / den;
      const w2 = 1 - w0 - w1;
      if (w0 >= -1e-6 && w1 >= -1e-6 && w2 >= -1e-6) {
        best = Math.max(best, w0 * position.getY(t) + w1 * position.getY(t + 1) + w2 * position.getY(t + 2));
      }
    }
  }
  return best;
}

function ring(radius: number, count: number): TrackDef {
  const controlPoints = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    controlPoints.push({ x: radius * Math.cos(a), z: radius * Math.sin(a), y: 0 });
  }
  return { controlPoints, defaultWidth: 8 };
}

const edgeQuery: TrackQuery = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };

function roadEdgeAt(track: Track, x: number, z: number): number {
  const q = track.nearestInto(x, z, edgeQuery);
  return q.dist - q.width / 2;
}

describe('terrain LOD seams', () => {
  for (const id of ['forest', 'desert'] as const) {
    it(`${id}: fine and coarse tiles meet without a gap`, () => {
      const { terrain } = built[id]!;
      const tiles = terrainTiles(terrain);
      const byCorner = new Map<string, TerrainTile>();
      for (const tile of tiles) {
        byCorner.set(`${tile.userData.tileX},${tile.userData.tileZ}`, tile);
      }

      let checked = 0;
      let worst = 0;
      for (const tile of tiles) {
        const { tileX, tileZ, step, div } = tile.userData;
        const span = div * step;
        for (const [dx, dz] of [[span, 0], [0, span]] as const) {
          const neighbour = byCorner.get(`${tileX + dx},${tileZ + dz}`);
          if (!neighbour || neighbour.userData.div === div) continue;
          for (let t = 0; t <= span; t += 0.5) {
            const x = tileX + (dz === 0 ? span : t);
            const z = tileZ + (dx === 0 ? span : t);
            const a = tileSurfaceHeightAt(tile, x, z);
            const b = tileSurfaceHeightAt(neighbour, x, z);
            if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
            worst = Math.max(worst, Math.abs(a - b));
            checked++;
          }
        }
      }
      expect(checked).toBeGreaterThan(100);
      expect(worst).toBeLessThan(1e-3);
    });
  }

  for (const id of ['forest', 'desert'] as const) {
    it(`${id}: the prop height sampler matches the drawn surface`, () => {
      const { terrain, ground, track } = built[id]!;
      const heightAt = createTerrainHeightAt(ground, track);
      const rng = mulberry32(0x5eed);
      for (let i = 0; i < 600; i++) {
        const s = rng() * track.length;
        const sample = track.sample(s);
        const lateral = (rng() * 2 - 1) * 130;
        const x = sample.pos.x + sample.right.x * lateral;
        const z = sample.pos.z + sample.right.z * lateral;
        const drawn = terrainSurfaceHeightAt(terrain, x, z);
        const sampled = heightAt(x, z);
        expect(sampled, `(${x.toFixed(1)}, ${z.toFixed(1)})`).toBeCloseTo(drawn, 2);
      }
    });
  }
});

describe('terrain graded seams', () => {
  for (const id of ['forest', 'desert'] as const) {
    it(`${id}: internal 4 m and 8 m block boundaries stay continuous`, () => {
      const { terrain, ground, track } = built[id]!;
      const heightAt = createTerrainHeightAt(ground, track);
      let checked = 0;
      let worst = 0;
      // A few road-side tiles are enough to cross the fine/mid/far boundaries.
      for (const f of [0.1, 0.4, 0.7]) {
        const sample = track.sample(track.length * f);
        const tile = tileAt(terrain, sample.pos.x, sample.pos.z);
        if (tile.userData.div !== 48) continue;
        const { tileX, tileZ } = tile.userData;
        for (let g = 4; g < 96; g += 4) {
          for (let t = 2; t < 96; t += 2) {
            for (const [x, z] of [[tileX + g, tileZ + t], [tileX + t, tileZ + g]] as const) {
              const drawn = tileSurfaceHeightsAt(tile, x, z);
              if (!drawn.length) continue;
              const sampled = heightAt(x, z);
              // Every triangle touching the point must agree: a gap at a block seam
              // shows up as two different heights on the same boundary line.
              const spread = Math.max(...drawn) - Math.min(...drawn);
              worst = Math.max(worst, spread, Math.abs(drawn[0]! - sampled));
              checked++;
            }
          }
        }
      }
      expect(checked).toBeGreaterThan(1000);
      expect(worst).toBeLessThan(0.01);
    });
  }
});

describe('terrain graded detail', () => {
  for (const id of ['forest', 'desert'] as const) {
    it(`${id}: keeps 2 m cells within 25 m of the road and coarsens beyond`, () => {
      const { terrain, track } = built[id]!;
      let near = 0;
      let coarse = 0;
      for (const tile of terrainTiles(terrain)) {
        if (tile.userData.div !== 48) continue;
        const position = tile.geometry.getAttribute('position') as THREE.BufferAttribute;
        for (let t = 0; t < position.count; t += 3) {
          const ax = position.getX(t);
          const ay = position.getY(t);
          const az = position.getZ(t);
          const bx = position.getX(t + 1);
          const by = position.getY(t + 1);
          const bz = position.getZ(t + 1);
          const cx = position.getX(t + 2);
          const cy = position.getY(t + 2);
          const cz = position.getZ(t + 2);
          // Skirts are vertical walls; the surface triangles are the flat ones.
          if (ay === by && by === cy) continue;
          const longEdge = Math.max(
            Math.hypot(bx - ax, bz - az),
            Math.hypot(cx - bx, cz - bz),
            Math.hypot(ax - cx, az - cz),
          );
          const edge = roadEdgeAt(track, (ax + bx + cx) / 3, (az + bz + cz) / 3);
          if (edge < 20) {
            expect(longEdge, `near-road triangle at ${edge.toFixed(1)} m`).toBeLessThan(2.9);
            near++;
          } else if (edge > 60) {
            if (longEdge >= 5) coarse++;
          }
        }
      }
      expect(near).toBeGreaterThan(100);
      expect(coarse).toBeGreaterThan(50);
    });
  }

  for (const id of ['forest', 'desert'] as const) {
    it(`${id}: grading cuts the built triangles well below the uniform grid`, () => {
      const { terrain } = built[id]!;
      let graded = 0;
      let uniform = 0;
      for (const tile of terrainTiles(terrain)) {
        const { div } = tile.userData;
        const position = tile.geometry.getAttribute('position') as THREE.BufferAttribute;
        graded += position.count / 3;
        // Surface cells plus the four skirts the uniform mesher used to draw.
        uniform += div * div * 2 + div * 8;
      }
      expect(graded).toBeLessThan(uniform * 0.8);
    });
  }
});

/** Worst height the terrain draws above the road shoulder across its band. */
function shoulderOverhang(
  terrain: THREE.Group,
  road: THREE.Group,
  track: Track,
  from: number,
  to: number,
  step: number,
  minCurvature = 0,
): number {
  let worst = -Infinity;
  for (let s = from; s < to; s += step) {
    const sample = track.sample(s);
    if (Math.abs(sample.curvature) < minCurvature) continue;
    for (const side of [1, -1]) {
      for (let d = 0; d <= 1.5; d += 0.1) {
        const lat = side * (sample.width / 2 + d);
        const x = sample.pos.x + sample.right.x * lat;
        const z = sample.pos.z + sample.right.z * lat;
        const shoulder = surfaceHeightAt(road, x, z);
        if (!Number.isFinite(shoulder)) continue;
        worst = Math.max(worst, surfaceHeightAt(terrain, x, z) - shoulder);
      }
    }
  }
  return worst;
}

describe('terrain under the road shoulder', () => {
  it('a 2 m lattice cannot bridge a bank above the shoulder ribbon', () => {
    // A tight ring on a steep cross-slope: right outside the road the carve's blend
    // climbs fast, so without the flat shoulder pad a lattice triangle bridges it and
    // prints over the beige shoulder as a sawtooth.
    const def = ring(22, 24);
    const terrain: Biome['terrain'] = {
      baseHeight: (x, z) => 0.6 * x + 0.8 * Math.sin(z * 0.03),
      shade: (_input, out) => out,
    };
    const biome: Biome = { ...biomes.forest, track: def, terrain };
    const track = createTrack(def);
    const ground = createGround(terrain, track);
    const mesh = buildTerrainMesh(biome, ground, track);
    const road = buildRoadMesh(biome, track, ground);
    expect(shoulderOverhang(mesh, road, track, 0, track.length, 2)).toBeLessThan(0.02);
  });

  it('alpine: no tight bend lets the terrain print over its shoulder', () => {
    // The pass switchback (the review's switchback 4) is the tightest of these. The bound
    // is one cel pixel at the default zoom (~0.11 m); the old sawtooth reached 0.31 m.
    const alpine = build('alpine');
    const road = buildRoadMesh(alpine.biome, alpine.track, alpine.ground);
    const worst = shoulderOverhang(
      alpine.terrain,
      road,
      alpine.track,
      0,
      alpine.track.length,
      0.5,
      1 / 40,
    );
    expect(worst).toBeLessThan(0.08);
  });
});
