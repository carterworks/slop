import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { Biome, Bounds, Track, TrackDef, TrackQuery, TrackSample } from '../core/types';
import { createTrack } from '../track/track';
import { createGround } from '../track/ground';
import { buildTerrainMesh } from '../track/terrainMesh';
import { terrainTiles } from '../track/terrainSurface.test-utils';
import { biomes } from './biomes';
import { propContext } from './propContext';
import { bodyRadius, propHeight } from './props/kit';
import {
  clearOfRoadView,
  clearSightLines,
  coversRoad,
  FAR_TILE,
  NEAR_EDGE,
  propMatrix,
  SHORT_PROP_HEIGHT,
  VIEW_AWAY,
  VIEW_GROUND_PER_HEIGHT,
} from './scatter';

/** Height the mesh draws at (x, z); graded tiles no longer store two triangles per cell. */
function meshSurfaceHeightAt(mesh: THREE.Mesh, x: number, z: number): number {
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
      return w0 * position.getY(t) + w1 * position.getY(t + 1) + w2 * position.getY(t + 2);
    }
  }
  return Number.NaN;
}

function terrainSurfaceHeightAt(group: THREE.Group, x: number, z: number): number {
  for (const tile of terrainTiles(group)) {
    const { tileX, tileZ, div, step } = tile.userData;
    const span = div * step;
    if (x >= tileX && x <= tileX + span && z >= tileZ && z <= tileZ + span) {
      const height = meshSurfaceHeightAt(tile, x, z);
      if (Number.isFinite(height)) return height;
    }
  }
  return Number.NaN;
}

interface PropStats {
  triangles: number;
  /** Triangles of instances within 45 m of the road edge: the band a 30 m zoom can see. */
  nearTriangles: number;
  /** Near-band triangles scaled to a 70 m stretch of road, i.e. roughly one screen. */
  screenTriangles: number;
  instances: number;
  meshes: number;
  minRoadDistance: number;
}

function build(
  biome: Biome,
  def: TrackDef = biome.track,
): { stats: PropStats; root: THREE.Object3D; track: Track } {
  const track = createTrack(def);
  const ground = createGround(biome.terrain, track);
  const root = biome.buildProps(propContext(biome, track, ground));

  let triangles = 0;
  let nearTriangles = 0;
  let instances = 0;
  let meshes = 0;
  let minRoadDistance = Infinity;
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const scale = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const query: TrackQuery = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };

  root.updateMatrixWorld(true);
  root.traverse((object) => {
    if (!(object as THREE.InstancedMesh).isInstancedMesh) return;
    const mesh = object as THREE.InstancedMesh;
    meshes += 1;
    instances += mesh.count;
    const geometry = mesh.geometry;
    const vertexCount = geometry.getAttribute('position')?.count ?? 0;
    const perInstance = vertexCount / 3;
    triangles += perInstance * mesh.count;
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      matrix.decompose(position, quaternion, scale);
      const q = track.nearestInto(position.x, position.z, query);
      const edge = q.dist - q.width / 2;
      if (edge < minRoadDistance) minRoadDistance = edge;
      if (edge < 45) nearTriangles += perInstance;
    }
  });
  const screenTriangles = nearTriangles / (track.length / 70);

  return {
    stats: { triangles, nearTriangles, screenTriangles, instances, meshes, minRoadDistance },
    root,
    track,
  };
}

describe('biome props', () => {
  for (const id of ['forest', 'desert', 'alpine'] as const) {
    describe(id, () => {
      const biome = biomes[id];
      const { stats } = build(biome);

      it('reports its budget', () => {
        console.log(
          `${id}: ${Math.round(stats.triangles)} triangles (${Math.round(stats.nearTriangles)} near-band, ` +
            `~${Math.round(stats.screenTriangles)} per screen), ${stats.instances} instances, ${stats.meshes} tile meshes, ` +
            `closest prop ${stats.minRoadDistance.toFixed(2)} m beyond the road edge`,
        );
        expect(stats.instances).toBeGreaterThan(1200);
        // Total scene size only guards build time and memory now that terrain and
        // props are LOD'd; what reaches the GPU is the near-band figure below.
        expect(stats.triangles).toBeLessThanOrEqual(600_000);
        expect(stats.screenTriangles).toBeLessThanOrEqual(40_000);
      });

      it('keeps scenery off the driving surface', () => {
        expect(stats.minRoadDistance).toBeGreaterThan(-0.05);
      });

      it('is deterministic for a seed', () => {
        const again = build(biome);
        expect(again.stats.instances).toBe(stats.instances);
        expect(Math.round(again.stats.triangles)).toBe(Math.round(stats.triangles));
        const a = again.root.children.map((c) => c.children.length);
        const b = build(biome).root.children.map((c) => c.children.length);
        expect(a).toEqual(b);
      });

      it('does not throw on a different, smaller track', () => {
        const circle: TrackDef = {
          controlPoints: Array.from({ length: 10 }, (_, i) => {
            const a = (i / 10) * Math.PI * 2;
            return { x: Math.cos(a) * 70, z: Math.sin(a) * 70, y: Math.sin(a * 3) * 2 };
          }),
          defaultWidth: 9,
        };
        const small = build(biome, circle);
        expect(small.stats.instances).toBeGreaterThan(0);
        expect(small.stats.minRoadDistance).toBeGreaterThan(-0.05);
        expect(small.root.children.length).toBeGreaterThan(0);
      });
    });
  }

  it('exports every biome keyed by id', () => {
    expect(biomes.forest.id).toBe('forest');
    expect(biomes.desert.id).toBe('desert');
    expect(biomes.alpine.id).toBe('alpine');
    expect(biomes.forest.name).toBe('Evergreen Forest');
    expect(biomes.desert.name).toBe('Desert Dunes');
    expect(biomes.alpine.name).toBe('Alpine Pass');
  });
});

/** Props are placed on the drawn surface, so every origin must sit within this of it. */
const GROUND_TOLERANCE = 0.25;

describe('props sit on the drawn terrain', () => {
  for (const id of ['forest', 'desert', 'alpine'] as const) {
    it(`${id}: every prop base is within ${GROUND_TOLERANCE} m of the mesh`, () => {
      const biome = biomes[id];
      const track = createTrack(biome.track);
      const ground = createGround(biome.terrain, track);
      const terrain = buildTerrainMesh(biome, ground, track);
      const root = biome.buildProps(propContext(biome, track, ground));

      const tiles = terrainTiles(terrain);
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const tile of tiles) {
        const { tileX, tileZ, div, step } = tile.userData;
        minX = Math.min(minX, tileX);
        maxX = Math.max(maxX, tileX + div * step);
        minZ = Math.min(minZ, tileZ);
        maxZ = Math.max(maxZ, tileZ + div * step);
      }

      const matrix = new THREE.Matrix4();
      const position = new THREE.Vector3();
      const quaternion = new THREE.Quaternion();
      const scale = new THREE.Vector3();
      let worst = { name: '', x: 0, z: 0, delta: 0 };
      let checked = 0;

      const check = (name: string, x: number, y: number, z: number): void => {
        if (x < minX || x > maxX || z < minZ || z > maxZ) return;
        const surface = terrainSurfaceHeightAt(terrain, x, z);
        if (!Number.isFinite(surface)) return;
        const delta = y - surface;
        checked++;
        if (Math.abs(delta) > Math.abs(worst.delta)) worst = { name, x, z, delta };
      };

      root.updateMatrixWorld(true);
      root.traverse((object) => {
        const mesh = object as THREE.Mesh & { isInstancedMesh?: boolean; count?: number };
        if (!mesh.isMesh && !mesh.isInstancedMesh) return;
        const family = mesh.name.split(':')[0] ?? '';
        if (mesh.isInstancedMesh) {
          const instanced = mesh as THREE.InstancedMesh;
          for (let i = 0; i < instanced.count; i++) {
            instanced.getMatrixAt(i, matrix);
            matrix.decompose(position, quaternion, scale);
            check(family, position.x, position.y, position.z);
          }
        } else {
          mesh.getWorldPosition(position);
          check(family, position.x, position.y, position.z);
        }
      });

      expect(checked).toBeGreaterThan(1000);
      expect(
        Math.abs(worst.delta),
        `${worst.name} at (${worst.x.toFixed(1)}, ${worst.z.toFixed(1)}) ` +
          `sits ${worst.delta.toFixed(2)} m off the drawn surface`,
      ).toBeLessThanOrEqual(GROUND_TOLERANCE);
    });
  }
});

/** Clear ground required beyond the road edge; matches the road mesh's shoulder ribbon. */
const SHOULDER = 1.5;
/** Car roof height. Only deliberate verge pines may cross the shoulder below this. */
const VERGE_CANOPY = 1.2;
const BODY_HEIGHT = 3;

/**
 * The widest vertex of a prop in each of 16 angular sectors below `belowY`, i.e. the
 * outline a car could actually hit. Sector extremes rather than a bounding circle so a
 * long thin ribbon laid along the road is not judged as a 3 m-wide obstacle.
 */
function bodyOutline(geometry: THREE.BufferGeometry, belowY: number): { x: number; z: number; r: number }[] {
  const position = geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!position) return [];
  const sectors: ({ x: number; z: number; r: number } | undefined)[] = new Array(16);
  for (let i = 0; i < position.count; i++) {
    if (position.getY(i) >= belowY) continue;
    const x = position.getX(i);
    const z = position.getZ(i);
    const r = Math.hypot(x, z);
    const sector = Math.floor(((Math.atan2(z, x) + Math.PI) / (Math.PI * 2)) * 16) % 16;
    const current = sectors[sector];
    if (!current || r > current.r) sectors[sector] = { x, z, r };
  }
  return sectors.filter((p): p is { x: number; z: number; r: number } => p !== undefined);
}

interface WorstBody {
  name: string;
  x: number;
  z: number;
  clearance: number;
  radius: number;
}

/**
 * Signed clearance of every prop body from the road ribbon: negative means the body is
 * on the driving surface. Uses the nearest centreline query, whose `dist - width / 2`
 * is signed, so the middle of the road cannot score as clear.
 */
function worstBodyClearance(root: THREE.Object3D, track: Track): WorstBody {
  const query: TrackQuery = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const local = new THREE.Vector3();
  const vertex = new THREE.Vector3();
  let worst: WorstBody = { name: '', x: 0, z: 0, clearance: Infinity, radius: 0 };

  const check = (name: string, x: number, z: number, radius: number): void => {
    const q = track.nearestInto(x, z, query);
    const clearance = q.dist - q.width / 2 - SHOULDER;
    if (clearance < worst.clearance) worst = { name, x, z, clearance, radius };
  };

  root.updateMatrixWorld(true);
  root.traverse((object) => {
    const mesh = object as THREE.Mesh & { isInstancedMesh?: boolean; count?: number };
    if (!mesh.isMesh && !mesh.isInstancedMesh) return;
    const family = mesh.name.split(':')[0] ?? '';
    const verge = family.startsWith('pine-verge');
    const outline = bodyOutline(mesh.geometry, verge ? VERGE_CANOPY : BODY_HEIGHT);
    if (!outline.length) return;

    if (mesh.isInstancedMesh) {
      const instanced = mesh as THREE.InstancedMesh;
      for (let i = 0; i < instanced.count; i++) {
        instanced.getMatrixAt(i, matrix);
        matrix.decompose(position, quaternion, scale);
        const spread = Math.max(Math.abs(scale.x), Math.abs(scale.z));
        for (const point of outline) {
          local.set(point.x * scale.x, 0, point.z * scale.z).applyQuaternion(quaternion);
          check(family, position.x + local.x, position.z + local.z, point.r * spread);
        }
      }
    } else {
      for (const point of outline) {
        vertex.set(point.x, 0, point.z).applyMatrix4(mesh.matrixWorld);
        check(family, vertex.x, vertex.z, 0);
      }
    }
  });
  return worst;
}

describe('scenery leaves the road clear', () => {
  for (const id of ['forest', 'desert', 'alpine'] as const) {
    it(`${id}: no prop body inside the road + ${SHOULDER} m shoulder`, () => {
      const { root, track } = build(biomes[id]);
      const worst = worstBodyClearance(root, track);
      expect(
        worst.clearance,
        `${worst.name} body at (${worst.x.toFixed(1)}, ${worst.z.toFixed(1)}), ` +
          `widest part ${worst.radius.toFixed(2)} m`,
      ).toBeGreaterThanOrEqual(-1e-2);
    });
  }

  it('flags a prop planted in the middle of the road', () => {
    const track = createTrack(biomes.forest.track);
    const sample = track.sample(track.length * 0.3);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1, 1.5), new THREE.MeshBasicMaterial());
    mesh.position.set(sample.pos.x, 0, sample.pos.z);
    const root = new THREE.Group();
    root.add(mesh);
    expect(worstBodyClearance(root, track).clearance).toBeLessThan(-3);
  });
});

describe('jump landing crowd', () => {
  for (const id of ['forest', 'desert', 'alpine'] as const) {
    it(`${id}: every landing spectator is pushed clear of the road`, () => {
      const { root, track } = build(biomes[id]);
      const query: TrackQuery = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };
      const matrix = new THREE.Matrix4();
      const position = new THREE.Vector3();
      const quaternion = new THREE.Quaternion();
      const scale = new THREE.Vector3();
      let worst = Infinity;
      let count = 0;
      root.traverse((object) => {
        const mesh = object as THREE.InstancedMesh;
        if (!mesh.isInstancedMesh) return;
        if (!(mesh.name.split(':')[0] ?? '').startsWith('jump-crowd')) return;
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, matrix);
          matrix.decompose(position, quaternion, scale);
          const q = track.nearestInto(position.x, position.z, query);
          worst = Math.min(worst, q.dist - q.width / 2);
          count++;
        }
      });
      expect(count).toBeGreaterThan(0);
      expect(worst).toBeGreaterThanOrEqual(2.2 - 1e-3);
    });
  }
});

describe('prop LOD', () => {
  const FAR_FAMILIES = [
    'pine-far-0',
    'pine-far-1',
    'boulder-far',
    'log-far',
    'stump-far',
    'saguaro-far',
    'pebble-far',
    'rock-far',
  ];
  const SHADOW_NEAR = ['pine-0', 'boulder', 'log', 'stump'];

  for (const id of ['forest', 'desert', 'alpine'] as const) {
    it(`${id}: background props are 24 triangles or fewer and cast no shadow`, () => {
      const { root } = build(biomes[id]);
      let seen = 0;
      root.traverse((object) => {
        const mesh = object as THREE.InstancedMesh;
        if (!mesh.isInstancedMesh) return;
        const family = mesh.name.split(':')[0] ?? '';
        if (FAR_FAMILIES.includes(family)) {
          const triangles = (mesh.geometry.getAttribute('position')?.count ?? 0) / 3;
          expect(triangles, family).toBeLessThanOrEqual(24);
          expect(mesh.castShadow, family).toBe(false);
          seen++;
        }
      });
      if (id === 'forest') expect(seen).toBeGreaterThan(0);
    });
  }

  it('forest keeps shadows on the full-detail props', () => {
    const { root } = build(biomes.forest);
    const withShadows = new Set<string>();
    root.traverse((object) => {
      const mesh = object as THREE.InstancedMesh;
      if (!mesh.isInstancedMesh || !mesh.castShadow) return;
      withShadows.add(mesh.name.split(':')[0] ?? '');
    });
    for (const family of SHADOW_NEAR) expect(withShadows.has(family), family).toBe(true);
  });

  it('desert tyre stacks mark two real hairpins at least 100 m apart', () => {
    const { root, track } = build(biomes.desert);
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const query: TrackQuery = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };
    const stacks: { s: number; curvature: number }[] = [];
    root.traverse((object) => {
      const mesh = object as THREE.InstancedMesh;
      if (!mesh.isInstancedMesh || (mesh.name.split(':')[0] ?? '') !== 'tyres') return;
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix);
        matrix.decompose(position, quaternion, scale);
        const q = track.nearestInto(position.x, position.z, query);
        stacks.push({ s: q.s, curvature: Math.abs(track.sample(q.s).curvature) });
      }
    });
    expect(stacks.length).toBe(8);
    const lapDistance = (a: number, b: number): number => {
      const d = Math.abs(a - b);
      return Math.min(d, track.length - d);
    };
    const groups: { s: number; curvature: number }[][] = [];
    for (const stack of stacks) {
      const group = groups.find((g) => lapDistance(g[0]!.s, stack.s) < 30);
      if (group) group.push(stack);
      else groups.push([stack]);
    }
    expect(groups.map((g) => g.length).sort()).toEqual([4, 4]);
    const centres = groups.map((group) => group.reduce((sum, p) => sum + p.s, 0) / group.length);
    const separation = Math.min(
      Math.abs(centres[0]! - centres[1]!),
      track.length - Math.abs(centres[0]! - centres[1]!),
    );
    expect(separation).toBeGreaterThanOrEqual(100);
    for (const group of groups) {
      expect(Math.max(...group.map((p) => p.curvature))).toBeGreaterThanOrEqual(1 / 45);
    }
  });

  // Families whose near geometry is the full model, with a cheap far counterpart beyond
  // `NEAR_EDGE`. One of these outside the band is a prop that kept its near treatment.
  const LOD_NEAR = [
    'pine-0',
    'pine-1',
    'pine-2',
    'pine-verge-0',
    'pine-verge-1',
    'boulder',
    'log',
    'stump',
    'snag',
    'saguaro',
    'rock',
    'pebble',
  ];

  for (const id of ['forest', 'desert', 'alpine'] as const) {
    it(`${id}: nothing keeps the near treatment outside the near band`, () => {
      const { root, track } = build(biomes[id]);
      const matrix = new THREE.Matrix4();
      const position = new THREE.Vector3();
      const quaternion = new THREE.Quaternion();
      const scale = new THREE.Vector3();
      const query: TrackQuery = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };
      const offenders: string[] = [];
      root.traverse((object) => {
        const mesh = object as THREE.InstancedMesh;
        if (!mesh.isInstancedMesh) return;
        const family = mesh.name.split(':')[0] ?? '';
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, matrix);
          matrix.decompose(position, quaternion, scale);
          const q = track.nearestInto(position.x, position.z, query);
          const edge = q.dist - q.width / 2;
          if (edge <= NEAR_EDGE + 1) continue;
          if (mesh.castShadow) offenders.push(`${family} casts a shadow ${edge.toFixed(1)} m out`);
          else if (LOD_NEAR.includes(family)) {
            offenders.push(`${family} keeps its full model ${edge.toFixed(1)} m out`);
          }
        }
      });
      expect(offenders, `${offenders.length} props out of band`).toEqual([]);
    });
  }

  // The reviewed 48 m split was kept where it pays for itself in culled triangles.
  // Background pines and bushes are on 96 m tiles and near pines on 160 m because the
  // camera's diagonal ground footprint touched ~10 chunks of each family at 48 m, which
  // pushed the visible frame to 141 draw calls; the larger tiles trade culling for draws.
  // `boulder-far` moved to 96 m too: the widened portrait view crossed 15 of its 48 m
  // chunks for only 3.7k triangles. Alpine's far families use `FAR_TILE` (104 m), so the
  // assertion is against the far tile rather than a per-biome constant.
  it('chunks boulders and shrubs into 48 m tiles, background boulders into a far tile', () => {
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    for (const id of ['forest', 'desert', 'alpine'] as const) {
      const { root } = build(biomes[id]);
      const dense = new Set(['boulder', 'shrub']);
      root.traverse((object) => {
        const mesh = object as THREE.InstancedMesh;
        if (!mesh.isInstancedMesh) return;
        const family = mesh.name.split(':')[0] ?? '';
        if (!dense.has(family) && family !== 'boulder-far') return;
        let minX = Infinity;
        let maxX = -Infinity;
        let minZ = Infinity;
        let maxZ = -Infinity;
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, matrix);
          matrix.decompose(position, quaternion, scale);
          minX = Math.min(minX, position.x);
          maxX = Math.max(maxX, position.x);
          minZ = Math.min(minZ, position.z);
          maxZ = Math.max(maxZ, position.z);
        }
        const tile = family === 'boulder-far' ? FAR_TILE : 48;
        expect(maxX - minX, family).toBeLessThanOrEqual(tile);
        expect(maxZ - minZ, family).toBeLessThanOrEqual(tile);
      });
    }
  });
});

/** Straight test road along X at z = 0, wide enough to stand in for a stage. */
function corridor(width = 8.8): Track {
  const query = (x: number, z: number, out: TrackQuery): TrackQuery => {
    out.s = x;
    out.dist = Math.abs(z);
    out.lateral = z;
    out.roadY = 0;
    out.width = width;
    return out;
  };
  const sample = (s: number): TrackSample => ({
    s,
    pos: new THREE.Vector3(s, 0, 0),
    tangent: new THREE.Vector3(1, 0, 0),
    right: new THREE.Vector3(0, 0, 1),
    width,
    curvature: 0,
  });
  return {
    length: 400,
    sample,
    sampleInto: (s: number, out: TrackSample): TrackSample => Object.assign(out, sample(s)),
    nearest: (x, z): TrackQuery => query(x, z, { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 }),
    nearestInto: query,
    bounds: (pad): Bounds => ({ minX: -200 - pad, maxX: 200 + pad, minZ: -pad, maxZ: pad }),
  };
}

describe('coversRoad', () => {
  const road = corridor();
  /** Half the carriageway: this camera's blind band starts here. */
  const EDGE = 4.4;

  it('hides the deck from a tall prop on the camera side', () => {
    // A 10 m pine covers 20 m of ground, so 5 m beyond the edge already reaches the deck.
    expect(coversRoad(40, EDGE + 5, 10, road)).toBe(true);
    expect(coversRoad(40, EDGE + 5, 1.4, road)).toBe(false);
  });

  it('measures the blind band at the camera angle, not a guess', () => {
    expect(VIEW_GROUND_PER_HEIGHT).toBeCloseTo(2, 6);
    // The sight line runs diagonally across this test road, so a 10 m prop's 20 m reach
    // only buys 20 / √2 metres of lateral clearance.
    const lateral = 10 * VIEW_GROUND_PER_HEIGHT * Math.SQRT1_2;
    expect(coversRoad(40, EDGE + lateral - 0.5, 10, road)).toBe(true);
    expect(coversRoad(40, EDGE + lateral + 0.5, 10, road)).toBe(false);
    // A prop whose own body already reaches the deck covers it at any height.
    expect(coversRoad(40, EDGE - 0.5, 1, road, VIEW_AWAY, 1)).toBe(true);
  });

  it('never flags the far side of the road', () => {
    expect(coversRoad(40, -(EDGE + 0.5), 12, road)).toBe(false);
    expect(coversRoad(40, -(EDGE + 12), 12, road)).toBe(false);
  });

  it('pushes a tall prop out until the deck is clear again', () => {
    const track = createTrack(biomes.forest.track);
    // Find a camera-side verge spot where a 10 m pine would hide the road ahead.
    let before: { x: number; z: number } | null = null;
    for (let s = 0; s < track.length && !before; s += 3) {
      const sample = track.sample(s);
      const side = sample.right.x + sample.right.z > 0 ? 1 : -1;
      const lateral = (sample.width / 2 + 3) * side;
      const x = sample.pos.x + sample.right.x * lateral;
      const z = sample.pos.z + sample.right.z * lateral;
      if (coversRoad(x, z, 10, track)) before = { x, z };
    }
    expect(before, 'expected at least one covered sight line on the forest lap').not.toBeNull();
    const moved = clearOfRoadView(track, before!.x, before!.z, 10);
    expect(moved).not.toBeNull();
    expect(coversRoad(moved!.x, moved!.z, 10, track)).toBe(false);
    // Outward, and only as far as the 2:1 elevation demands.
    expect(track.nearest(moved!.x, moved!.z).dist).toBeGreaterThan(track.nearest(before!.x, before!.z).dist);
    expect(track.nearest(moved!.x, moved!.z).dist).toBeLessThan(10 * VIEW_GROUND_PER_HEIGHT + EDGE + 2);
  });
});

/** Every clear pass mutates parallel lists, so one drifted index miscolours a whole family. */
describe('clearSightLines', () => {
  const road = corridor();
  const color = (r: number): THREE.Color => new THREE.Color(r, 0, 0);
  const anchor = (x: number, z: number) => ({ x, z, y: 0 });

  it('keeps colours and anchors in step when a prop is dropped', () => {
    const matrices = [
      propMatrix(10, 0, 0.5, 0, 1),
      propMatrix(20, 0, -15, 0, 1),
      propMatrix(30, 0, -30, 0, 1),
    ];
    const colors = [color(0.1), color(0.2), color(0.3)];
    const anchors = [anchor(10, 0.5), anchor(20, -15), anchor(30, -30)];
    const moved = clearSightLines(road, matrices, anchors, () => 0, 10, 0.5, 0, { colors });

    expect(moved).toBe(0);
    expect(matrices).toHaveLength(2);
    expect(colors).toHaveLength(2);
    expect(anchors).toHaveLength(2);
    expect(colors.map((c) => c.r)).toEqual([0.2, 0.3]);
    expect(anchors.map((a) => a!.x)).toEqual([20, 30]);
  });

  it('hands a prop pushed out of the near band to the background lists', () => {
    const push = (farEdge: number) => {
      const matrices = [propMatrix(40, 0, 9, 0, 1)];
      const colors = [color(0.25)];
      const anchors = [anchor(40, 9)];
      const farMatrices: THREE.Matrix4[] = [];
      const farColors: THREE.Color[] = [];
      const moved = clearSightLines(road, matrices, anchors, () => 0, 10, 0.5, 100, {
        colors,
        farEdge,
        far: { matrices: farMatrices, colors: farColors },
      });
      return { moved, matrices, colors, anchors, farMatrices, farColors };
    };

    const demoted = push(10);
    expect(demoted.moved).toBe(1);
    expect(demoted.matrices).toHaveLength(0);
    expect(demoted.colors).toHaveLength(0);
    expect(demoted.anchors).toHaveLength(0);
    expect(demoted.farMatrices).toHaveLength(1);
    expect(demoted.farColors.map((c) => c.r)).toEqual([0.25]);
    const far = demoted.farMatrices[0]!;
    const q = road.nearest(far.elements[12]!, far.elements[14]!);
    expect(q.dist - q.width / 2).toBeGreaterThan(10);

    // Still inside the band: the same prop keeps its near treatment.
    const kept = push(20);
    expect(kept.moved).toBe(1);
    expect(kept.matrices).toHaveLength(1);
    expect(kept.colors.map((c) => c.r)).toEqual([0.25]);
    expect(kept.farMatrices).toHaveLength(0);
  });

  it('never demotes a prop it did not move', () => {
    const matrices = [propMatrix(40, 0, -40, 0, 1)];
    const anchors = [anchor(40, -40)];
    const farMatrices: THREE.Matrix4[] = [];
    expect(
      clearSightLines(road, matrices, anchors, () => 0, 10, 0.5, 100, {
        farEdge: 10,
        far: { matrices: farMatrices },
      }),
    ).toBe(0);
    expect(matrices).toHaveLength(1);
    expect(farMatrices).toHaveLength(0);
  });
});

/**
 * The camera side of the road has to stay readable (review round 1, item F12): a 10 m
 * pine hides ~20 m of ground at this elevation. Tall props are either pushed out of the
 * sight line or replaced by a short variant; nothing taller than a bush may hide the deck.
 */
describe('the camera side of the road stays readable', () => {
  for (const id of ['forest', 'desert', 'alpine'] as const) {
    it(`${id}: no tall prop hides the road ahead`, () => {
      const { root, track } = build(biomes[id]);
      const matrix = new THREE.Matrix4();
      const position = new THREE.Vector3();
      const quaternion = new THREE.Quaternion();
      const scale = new THREE.Vector3();
      const offenders: string[] = [];
      let checked = 0;

      root.traverse((object) => {
        const mesh = object as THREE.InstancedMesh;
        if (!mesh.isInstancedMesh) return;
        // Only scattered scenery: the desert's road arch spans the deck overhead on
        // purpose (you drive under it) and is a plain mesh, not an instance.
        const family = mesh.name.split(':')[0] ?? '';
        const height = propHeight(mesh.geometry);
        const radius = bodyRadius(mesh.geometry, Infinity);
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, matrix);
          matrix.decompose(position, quaternion, scale);
          const top = height * Math.abs(scale.y);
          if (top <= SHORT_PROP_HEIGHT) continue;
          checked++;
          const spread = radius * Math.max(Math.abs(scale.x), Math.abs(scale.z));
          if (!coversRoad(position.x, position.z, top, track, VIEW_AWAY, spread)) continue;
          offenders.push(
            `${family} at (${position.x.toFixed(1)}, ${position.z.toFixed(1)}), ${top.toFixed(1)} m tall`,
          );
        }
      });

      console.log(`${id}: ${checked} props taller than ${SHORT_PROP_HEIGHT} m checked`);
      expect(awayFromTheRoad(offenders), `${offenders.length} tall props hide the deck`).toEqual([]);
    });
  }
});

/** Keeps the failure message readable when a whole verge fails at once. */
function awayFromTheRoad(offenders: string[]): string[] {
  return offenders.length > 8 ? [...offenders.slice(0, 8), `... and ${offenders.length - 8} more`] : offenders;
}
