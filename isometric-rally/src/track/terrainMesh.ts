import * as THREE from 'three';
import type { Biome, TerrainShade, TerrainShadeInput, Track, TrackQuery } from '../core/types';
import type { Ground, GroundSample } from './ground';
import { toonMaterial } from '../render/materials';
import { trackDistanceLowerBound } from './distanceField';

const TILE = 96;
const FAR = 140;
const PAD = 110;
/** Grid divisions per tile: 2 m cells near the road, 4 m cells away from it. */
const FINE_DIV = 48;
const COARSE_DIV = 24;
/** Tiles whose ground reaches within this distance of the centreline get fine cells. */
const FINE_RANGE = 70;
/**
 * A fine tile grades its own cells by distance from the road edge: 2 m inside
 * `GRADE_FINE_EDGE`, 4 m blocks out to `GRADE_MID_EDGE`, 8 m blocks beyond. The whole
 * visible portrait strip is inside the fine band, so only the offscreen slivers of a
 * tile pay for the larger cells. The block margins keep every 2 m cell that is inside
 * 25 m on the fine grid.
 */
const GRADE_FINE_EDGE = 25;
const GRADE_MID_EDGE = 30;
/** 4 m block, in 2 m cells. */
const GRADE_MID_CELLS = 2;
/** 8 m block, in 2 m cells. */
const GRADE_FAR_CELLS = 4;
const GRADE_MID_MARGIN = Math.SQRT2 * GRADE_MID_CELLS;
const GRADE_FAR_MARGIN = Math.SQRT2 * GRADE_FAR_CELLS;
/**
 * Vertical apron at every tile border. LOD borders are stitched, so this only plugs
 * the outer edge of the terrain and any float rounding at a seam.
 */
const SKIRT = 1;
const LOD_SAMPLES = 5;

export interface TerrainOptions {
  /** Cells across a tile next to the road. */
  fineDiv?: number;
  /** Cells across a tile away from the road. */
  coarseDiv?: number;
  /** Centreline distance in metres at which a tile drops to the coarse grid. */
  fineRange?: number;
}

interface TileInfo {
  div: number;
  include: boolean;
}

interface TerrainLayout {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
  fineDiv: number;
  coarseDiv: number;
  /** Grid division for the tile whose south-west corner is (tileX, tileZ). */
  divAt(tileX: number, tileZ: number): number;
  /** Whether that tile is close enough to the track to be drawn. */
  includes(tileX: number, tileZ: number): boolean;
}

interface PointSample {
  height: number;
  edge: number;
}

type CellLevel = 0 | 1 | 2;

interface TerrainCache {
  layout: TerrainLayout;
  /** Raw ground height on the terrain lattice, shared by the mesh and prop placement. */
  heights: Map<number, number>;
  /** Signed road edge distance at the same lattice points. */
  edges: Map<number, number>;
  /** Conservative distance to the road: points past the carve can skip the query. */
  distance: (x: number, z: number) => number;
  /** Detail level of the 2 m cell whose south-west corner is (x, z). */
  cellLevel: (x: number, z: number) => CellLevel;
}

/** The road carve is fully blended out by 16 m past the edge; leave a wide margin. */
const NO_CARVE_DISTANCE = 30;

/**
 * The terrain grid is world-aligned (tile origins are multiples of TILE, which is a
 * multiple of every grid step), so both the mesher and the prop-height sampler land on
 * the same 2 m lattice. Memoising the ground there means the props do not re-run the
 * expensive height query the mesher already did.
 */
const caches = new WeakMap<Ground, Map<string, TerrainCache>>();

function cacheKey(options: TerrainOptions): string {
  return `${options.fineDiv ?? FINE_DIV}/${options.coarseDiv ?? COARSE_DIV}/${options.fineRange ?? FINE_RANGE}`;
}

function createLayout(track: Track, options: TerrainOptions): TerrainLayout {
  const bounds = track.bounds(PAD);
  const fineDiv = options.fineDiv ?? FINE_DIV;
  const coarseDiv = options.coarseDiv ?? COARSE_DIV;
  const fineRange = options.fineRange ?? FINE_RANGE;
  const q: TrackQuery = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };
  const tiles = new Map<string, TileInfo>();

  const info = (tileX: number, tileZ: number): TileInfo => {
    const key = `${tileX},${tileZ}`;
    const cached = tiles.get(key);
    if (cached) return cached;
    let minDist = Infinity;
    for (let sj = 0; sj < LOD_SAMPLES; sj++) {
      for (let si = 0; si < LOD_SAMPLES; si++) {
        const x = tileX + (si / (LOD_SAMPLES - 1)) * TILE;
        const z = tileZ + (sj / (LOD_SAMPLES - 1)) * TILE;
        const dist = track.nearestInto(x, z, q).dist;
        if (dist < minDist) minDist = dist;
      }
    }
    // The 5x5 probe overestimates the true minimum inside the tile (it can miss a
    // closer point between samples), so the margin keeps a near tile from being skipped.
    const tile: TileInfo = { div: minDist <= fineRange ? fineDiv : coarseDiv, include: minDist <= FAR + TILE / 2 };
    tiles.set(key, tile);
    return tile;
  };

  return {
    minX: Math.floor(bounds.minX / TILE) * TILE,
    minZ: Math.floor(bounds.minZ / TILE) * TILE,
    maxX: Math.ceil(bounds.maxX / TILE) * TILE,
    maxZ: Math.ceil(bounds.maxZ / TILE) * TILE,
    fineDiv,
    coarseDiv,
    divAt: (tileX, tileZ) => info(tileX, tileZ).div,
    includes: (tileX, tileZ) => info(tileX, tileZ).include,
  };
}

/**
 * Detail level for a 2 m cell. Blocks are world-aligned, so a block never straddles a
 * tile border and two neighbouring tiles always agree on its level. The query is the
 * block centre with its half-diagonal added, which guarantees a coarse block never
 * reaches inside the finer band.
 */
function createCellLevel(track: Track): (x: number, z: number) => CellLevel {
  const midBlocks = new Map<string, boolean>();
  const farBlocks = new Map<string, boolean>();
  const query: TrackQuery = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };
  const edgeAt = (x: number, z: number): number => {
    const q = track.nearestInto(x, z, query);
    return q.dist - q.width / 2;
  };
  const midSize = GRADE_MID_CELLS * 2;
  const farSize = GRADE_FAR_CELLS * 2;
  const mid = (x: number, z: number): boolean => {
    const key = `${x},${z}`;
    let value = midBlocks.get(key);
    if (value === undefined) {
      value = edgeAt(x + midSize / 2, z + midSize / 2) > GRADE_FINE_EDGE + GRADE_MID_MARGIN;
      midBlocks.set(key, value);
    }
    return value;
  };
  const far = (x: number, z: number): boolean => {
    const key = `${x},${z}`;
    let value = farBlocks.get(key);
    if (value === undefined) {
      value = edgeAt(x + farSize / 2, z + farSize / 2) > GRADE_MID_EDGE + GRADE_FAR_MARGIN;
      farBlocks.set(key, value);
    }
    return value;
  };
  return (x, z) => {
    if (far(Math.floor(x / farSize) * farSize, Math.floor(z / farSize) * farSize)) return 2;
    const mx = Math.floor(x / midSize) * midSize;
    const mz = Math.floor(z / midSize) * midSize;
    return mid(mx, mz) ? 1 : 0;
  };
}

function getCache(ground: Ground, track: Track, options: TerrainOptions): TerrainCache {
  let byKey = caches.get(ground);
  if (!byKey) {
    byKey = new Map();
    caches.set(ground, byKey);
  }
  const key = cacheKey(options);
  let cache = byKey.get(key);
  if (!cache) {
    cache = {
      layout: createLayout(track, options),
      heights: new Map(),
      edges: new Map(),
      distance: trackDistanceLowerBound(track),
      cellLevel: createCellLevel(track),
    };
    byKey.set(key, cache);
  }
  return cache;
}

/** Lattice key at the shared 2 m resolution. Coordinates stay well inside the safe integer range. */
function latticeKey(x: number, z: number): number {
  return (Math.round(x / 2) + 4096) * 8192 + (Math.round(z / 2) + 4096);
}

/**
 * `far` skips the nearest query and road carve for coarse tiles. A coarse tile's 5x5
 * probe already puts every vertex tens of metres beyond the blend, so `baseHeight` is
 * the same value the carve would return — and the nearest lookup is the single most
 * expensive thing in the build.
 */
function memoHeight(cache: TerrainCache, ground: Ground, x: number, z: number, far = false): number {
  const key = latticeKey(x, z);
  const cached = cache.heights.get(key);
  if (cached !== undefined) return cached;
  if (far || cache.distance(x, z) > NO_CARVE_DISTANCE) {
    cache.heights.set(key, ground.baseHeightAt(x, z));
    cache.edges.set(key, Infinity);
    return cache.heights.get(key)!;
  }
  const sample = ground.sampleInto(x, z, memoScratch);
  cache.heights.set(key, sample.height);
  cache.edges.set(key, sample.dist - sample.width / 2);
  return sample.height;
}

function memoPoint(cache: TerrainCache, ground: Ground, x: number, z: number, out: PointSample, far = false): PointSample {
  out.height = memoHeight(cache, ground, x, z, far);
  out.edge = cache.edges.get(latticeKey(x, z))!;
  return out;
}

const memoScratch: GroundSample = {
  s: 0,
  dist: 0,
  lateral: 0,
  roadY: 0,
  width: 0,
  height: 0,
};

/**
 * Height of a fine-grid vertex snapped onto the coarse edge its fine tile shares. The
 * coarse tile draws a straight line between its own 4 m vertices; putting the fine
 * vertices on that same line removes the LOD crack instead of hiding it under a skirt.
 */
function snapToCoarseEdge(
  cache: TerrainCache,
  ground: Ground,
  baseX: number,
  baseZ: number,
  dirX: number,
  dirZ: number,
  distance: number,
  coarseStep: number,
): number {
  const c = distance / coarseStep;
  const j = Math.min(cache.layout.coarseDiv - 1, Math.max(0, Math.floor(c)));
  const f = c - j;
  const ax = baseX + dirX * j * coarseStep;
  const az = baseZ + dirZ * j * coarseStep;
  const a = memoHeight(cache, ground, ax, az, true);
  const b = memoHeight(cache, ground, ax + dirX * coarseStep, az + dirZ * coarseStep, true);
  return a + (b - a) * f;
}

/** Raw heights for one tile, with the fine side of every fine/coarse border stitched. */
function tileHeights(
  cache: TerrainCache,
  ground: Ground,
  tileX: number,
  tileZ: number,
  div: number,
  step: number,
): Float32Array {
  const vx = div + 1;
  const heights = new Float32Array(vx * vx);
  const far = div === cache.layout.coarseDiv;
  for (let j = 0; j < vx; j++) {
    for (let i = 0; i < vx; i++) {
      heights[j * vx + i] = memoHeight(cache, ground, tileX + i * step, tileZ + j * step, far);
    }
  }
  const { layout } = cache;
  if (div === layout.coarseDiv) return heights;

  const coarseStep = TILE / layout.coarseDiv;
  const coarseNeighbour = (nx: number, nz: number): boolean =>
    nx >= layout.minX &&
    nx < layout.maxX &&
    nz >= layout.minZ &&
    nz < layout.maxZ &&
    layout.divAt(nx, nz) === layout.coarseDiv;

  const stitch = (
    baseX: number,
    baseZ: number,
    dirX: number,
    dirZ: number,
    slot: (k: number) => number,
  ): void => {
    const coarse = new Float32Array(layout.coarseDiv + 1);
    for (let c = 0; c <= layout.coarseDiv; c++) {
      coarse[c] = memoHeight(cache, ground, baseX + dirX * c * coarseStep, baseZ + dirZ * c * coarseStep, true);
    }
    for (let k = 0; k <= div; k++) {
      const c = (k * step) / coarseStep;
      const j = Math.min(layout.coarseDiv - 1, Math.max(0, Math.floor(c)));
      const f = c - j;
      heights[slot(k)] = coarse[j]! + (coarse[j + 1]! - coarse[j]!) * f;
    }
  };

  if (coarseNeighbour(tileX, tileZ - TILE)) {
    stitch(tileX, tileZ, 1, 0, (k) => k);
  }
  if (coarseNeighbour(tileX, tileZ + TILE)) {
    stitch(tileX, tileZ + TILE, 1, 0, (k) => div * vx + k);
  }
  if (coarseNeighbour(tileX - TILE, tileZ)) {
    stitch(tileX, tileZ, 0, 1, (k) => k * vx);
  }
  if (coarseNeighbour(tileX + TILE, tileZ)) {
    stitch(tileX + TILE, tileZ, 0, 1, (k) => k * vx + div);
  }
  return heights;
}

/**
 * Lattice indices around a graded block, in the winding of the fine cells. A side gains
 * a station wherever the block across it is finer, so both sides share every vertex and
 * the boundary cannot crack.
 */
interface BlockFan {
  perimeter: number[];
  /** Centre lattice index when the fan has to surround the block; null = fan from perimeter[0]. */
  centre: number | null;
}

function blockFan(
  i0: number,
  j0: number,
  span: number,
  level: CellLevel,
  div: number,
  vx: number,
  levelAt: (i: number, j: number) => CellLevel,
): BlockFan {
  const spacingOf = (l: CellLevel): number => (l === 0 ? 1 : l === 1 ? GRADE_MID_CELLS : GRADE_FAR_CELLS);
  const own = spacingOf(level);
  /**
   * Stations along one side, measured from its first corner. A finer neighbour lends
   * its own stations only over the stretch where it actually is that fine, so a side
   * that is partly fine and partly coarse never gains a station the coarse part lacks.
   */
  const side = (neighbour: (k: number) => CellLevel): number[] => {
    const offsets = new Set<number>();
    for (let k = 0; k <= span; k += own) offsets.add(k);
    for (let k = 0; k < span; k++) {
      const theirs = spacingOf(neighbour(k));
      if (theirs >= own) continue;
      for (let m = k; m <= k + 1; m++) {
        if (m % theirs === 0) offsets.add(m);
      }
    }
    offsets.add(span);
    return [...offsets].sort((a, b) => a - b);
  };
  // A tile border always splits at the 2 m lattice: the neighbour may be a coarse tile
  // whose border was already snapped onto its 4 m edge.
  const south = side((k) => (j0 === 0 ? 0 : levelAt(i0 + k, j0 - 1)));
  const north = side((k) => (j0 + span === div ? 0 : levelAt(i0 + k, j0 + span)));
  const west = side((k) => (i0 === 0 ? 0 : levelAt(i0 - 1, j0 + k)));
  const east = side((k) => (i0 + span === div ? 0 : levelAt(i0 + span, j0 + k)));

  const points: number[] = [];
  const push = (i: number, j: number): void => {
    points.push(j * vx + i);
  };
  for (const o of west) push(i0, j0 + o);
  for (const o of north) if (o > 0) push(i0 + o, j0 + span);
  for (const o of east) if (o > 0) push(i0 + span, j0 + span - o);
  const southDescending = [...south].reverse();
  for (const o of southDescending) if (o > 0 && o < span) push(i0 + o, j0);

  // A fan from a corner drops any station on the two sides touching it, so only use a
  // corner whose own sides carry no extra stations. Otherwise fan from the centre,
  // which is a 2 m lattice point for both block sizes.
  const corners: [number, number, number[], number[]][] = [
    [i0, j0, south, west],
    [i0, j0 + span, west, north],
    [i0 + span, j0 + span, north, east],
    [i0 + span, j0, east, south],
  ];
  for (const [ci, cj, a, b] of corners) {
    if (a.length === 2 && b.length === 2) {
      const start = points.indexOf(cj * vx + ci);
      if (start > 0) {
        const rotated = points.slice(start).concat(points.slice(0, start));
        return { perimeter: rotated, centre: null };
      }
      return { perimeter: points, centre: null };
    }
  }
  return { perimeter: points, centre: (j0 + span / 2) * vx + i0 + span / 2 };
}

/**
 * Height of the surface `buildTerrainMesh` actually draws at (x, z): the tile grid's
 * LOD, the graded block fan, the stitched border vertices and the same triangle
 * diagonal are all reproduced. Props use this so they sit on the rendered ground
 * rather than on the analytic field.
 */
export function createTerrainHeightAt(
  ground: Ground,
  track: Track,
  options: TerrainOptions = {},
): (x: number, z: number) => number {
  const cache = getCache(ground, track, options);
  const { layout } = cache;
  const coarseStep = TILE / layout.coarseDiv;

  const inBounds = (tileX: number, tileZ: number): boolean =>
    tileX >= layout.minX && tileX < layout.maxX && tileZ >= layout.minZ && tileZ < layout.maxZ;

  const corner = (x: number, z: number, tileX: number, tileZ: number, div: number): number => {
    let height = memoHeight(cache, ground, x, z, div === layout.coarseDiv);
    if (div === layout.coarseDiv) return height;
    const alongX = x - tileX;
    const alongZ = z - tileZ;
    if (z === tileZ && inBounds(tileX, tileZ - TILE) && layout.divAt(tileX, tileZ - TILE) === layout.coarseDiv) {
      height = snapToCoarseEdge(cache, ground, tileX, tileZ, 1, 0, alongX, coarseStep);
    } else if (z === tileZ + TILE && inBounds(tileX, tileZ + TILE) && layout.divAt(tileX, tileZ + TILE) === layout.coarseDiv) {
      height = snapToCoarseEdge(cache, ground, tileX, tileZ + TILE, 1, 0, alongX, coarseStep);
    }
    if (x === tileX && inBounds(tileX - TILE, tileZ) && layout.divAt(tileX - TILE, tileZ) === layout.coarseDiv) {
      height = snapToCoarseEdge(cache, ground, tileX, tileZ, 0, 1, alongZ, coarseStep);
    } else if (x === tileX + TILE && inBounds(tileX + TILE, tileZ) && layout.divAt(tileX + TILE, tileZ) === layout.coarseDiv) {
      height = snapToCoarseEdge(cache, ground, tileX + TILE, tileZ, 0, 1, alongZ, coarseStep);
    }
    return height;
  };

  const cellHeight = (x: number, z: number, tileX: number, tileZ: number, div: number, step: number): number => {
    let u = (x - tileX) / step;
    let v = (z - tileZ) / step;
    let i = Math.floor(u);
    let j = Math.floor(v);
    if (i < 0) i = 0;
    else if (i >= div) i = div - 1;
    if (j < 0) j = 0;
    else if (j >= div) j = div - 1;
    u -= i;
    v -= j;
    const x0 = tileX + i * step;
    const z0 = tileZ + j * step;
    const h00 = corner(x0, z0, tileX, tileZ, div);
    const h10 = corner(x0 + step, z0, tileX, tileZ, div);
    const h01 = corner(x0, z0 + step, tileX, tileZ, div);
    const h11 = corner(x0 + step, z0 + step, tileX, tileZ, div);
    if ((i + j) % 2 === 0) {
      // Diagonal from the south-west corner to the north-east one.
      return u >= v
        ? h00 + u * (h10 - h00) + v * (h11 - h10)
        : h00 + v * (h01 - h00) + u * (h11 - h01);
    }
    return u + v <= 1
      ? h00 + u * (h10 - h00) + v * (h01 - h00)
      : h11 + (1 - u) * (h01 - h11) + (1 - v) * (h10 - h11);
  };

  const blockHeight = (
    x: number,
    z: number,
    tileX: number,
    tileZ: number,
    div: number,
    step: number,
    level: CellLevel,
  ): number => {
    const vx = div + 1;
    const span = level === 1 ? GRADE_MID_CELLS : GRADE_FAR_CELLS;
    const i0 = Math.max(0, Math.min(div - span, Math.floor((x - tileX) / step / span) * span));
    const j0 = Math.max(0, Math.min(div - span, Math.floor((z - tileZ) / step / span) * span));
    const levelAt = (i: number, j: number): CellLevel =>
      cache.cellLevel(tileX + i * step, tileZ + j * step);
    const { perimeter, centre } = blockFan(i0, j0, span, level, div, vx, levelAt);
    const at = (index: number): [number, number, number] => {
      const px = tileX + (index % vx) * step;
      const pz = tileZ + Math.floor(index / vx) * step;
      return [px, corner(px, pz, tileX, tileZ, div), pz];
    };
    const test = (a: number, b: number, c: number): number | null => {
      const [ax, ay, az] = at(a);
      const [bx, by, bz] = at(b);
      const [cx, cy, cz] = at(c);
      const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(den) < 1e-9) return null;
      const w0 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / den;
      const w1 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / den;
      const w2 = 1 - w0 - w1;
      if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) return null;
      return w0 * ay + w1 * by + w2 * cy;
    };
    if (centre === null) {
      const p0 = perimeter[0]!;
      for (let k = 1; k < perimeter.length - 1; k++) {
        const height = test(p0, perimeter[k]!, perimeter[k + 1]!);
        if (height !== null) return height;
      }
    } else {
      for (let k = 0; k < perimeter.length; k++) {
        const height = test(centre, perimeter[k]!, perimeter[(k + 1) % perimeter.length]!);
        if (height !== null) return height;
      }
    }
    return cellHeight(x, z, tileX, tileZ, div, step);
  };

  return (x: number, z: number): number => {
    const tileX = Math.floor(x / TILE) * TILE;
    const tileZ = Math.floor(z / TILE) * TILE;
    const div = layout.divAt(tileX, tileZ);
    const step = TILE / div;
    if (div === layout.coarseDiv) return cellHeight(x, z, tileX, tileZ, div, step);
    const level = cache.cellLevel(Math.floor(x / 2) * 2, Math.floor(z / 2) * 2);
    return level === 0
      ? cellHeight(x, z, tileX, tileZ, div, step)
      : blockHeight(x, z, tileX, tileZ, div, step, level);
  };
}

/**
 * Props are placed from the drawn surface, so build them after the terrain mesh has
 * warmed the shared lattice cache. Standalone use (tests) computes the same heights.
 */
export function buildTerrainMesh(
  biome: Biome,
  ground: Ground,
  track: Track,
  options: TerrainOptions = {},
): THREE.Group {
  const started = performance.now();
  const group = new THREE.Group();
  group.name = 'terrain';

  const cache = getCache(ground, track, options);
  const { layout } = cache;
  // Terrain is not an occluder: its discard would kill early-Z for every ground
  // tile and punch a visible hole through the road right next to the car.
  const material = toonMaterial({ vertexColors: true });
  const normal = new THREE.Vector3();
  const shadeInput: TerrainShadeInput = {
    x: 0,
    z: 0,
    height: 0,
    slope: 0,
    roadEdgeDist: 0,
    normal,
  };
  const shadeResult: TerrainShade = { recipe: 0, bias: 0 };
  const point: PointSample = { height: 0, edge: 0 };

  for (let tileZ = layout.minZ; tileZ < layout.maxZ; tileZ += TILE) {
    for (let tileX = layout.minX; tileX < layout.maxX; tileX += TILE) {
      if (!layout.includes(tileX, tileZ)) continue;

      const div = layout.divAt(tileX, tileZ);
      const step = TILE / div;
      const vx = div + 1;

      const heights = tileHeights(cache, ground, tileX, tileZ, div, step);
      // One shade call per vertex instead of two per face; the grid normal keeps the
      // quantised sun steps aligned with the hill they belong to.
      const vertexRecipes = new Float32Array(vx * vx);
      const vertexBias = new Float32Array(vx * vx);
      for (let j = 0; j < vx; j++) {
        for (let i = 0; i < vx; i++) {
          const x = tileX + i * step;
          const z = tileZ + j * step;
          memoPoint(cache, ground, x, z, point, div === layout.coarseDiv);
          const i0 = i > 0 ? i - 1 : 0;
          const i1 = i < div ? i + 1 : div;
          const j0 = j > 0 ? j - 1 : 0;
          const j1 = j < div ? j + 1 : div;
          const dx = (heights[j * vx + i1]! - heights[j * vx + i0]!) / ((i1 - i0) * step);
          const dz = (heights[j1 * vx + i]! - heights[j0 * vx + i]!) / ((j1 - j0) * step);
          normal.set(-dx, 1, -dz).normalize();
          shadeInput.x = x;
          shadeInput.z = z;
          shadeInput.height = heights[j * vx + i]!;
          shadeInput.slope = 1 - normal.y;
          shadeInput.roadEdgeDist = point.edge;
          biome.terrain.shade(shadeInput, shadeResult);
          const index = j * vx + i;
          vertexRecipes[index] = shadeResult.recipe;
          vertexBias[index] = shadeResult.bias;
        }
      }

      // Preallocate: pushing two million numbers into growable arrays was a measurable
      // slice of the build on its own.
      const totalTriangles = div * div * 2 + div * 8;
      const positions = new Float32Array(totalTriangles * 9);
      const recipes = new Float32Array(totalTriangles * 3);
      const biases = new Float32Array(totalTriangles * 3);
      const normals = new Float32Array(totalTriangles * 9);
      let cursor = 0;
      const pushVertex = (x: number, y: number, z: number, recipe: number, bias: number): void => {
        positions[cursor] = x;
        positions[cursor + 1] = y;
        positions[cursor + 2] = z;
        const vertex = cursor / 3;
        recipes[vertex] = recipe;
        biases[vertex] = bias;
        cursor += 3;
      };
      // Flat face normal written in the same pass as the vertices; this replaces
      // `computeVertexNormals`, which walked another 700k vertices per biome.
      const finishFace = (start: number): void => {
        const ax = positions[start]!;
        const ay = positions[start + 1]!;
        const az = positions[start + 2]!;
        const e1x = positions[start + 3]! - ax;
        const e1y = positions[start + 4]! - ay;
        const e1z = positions[start + 5]! - az;
        const e2x = positions[start + 6]! - ax;
        const e2y = positions[start + 7]! - ay;
        const e2z = positions[start + 8]! - az;
        let nx = e1y * e2z - e1z * e2y;
        let ny = e1z * e2x - e1x * e2z;
        let nz = e1x * e2y - e1y * e2x;
        const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
        nx /= len;
        ny /= len;
        nz /= len;
        for (let v = start; v < start + 9; v += 3) {
          normals[v] = nx;
          normals[v + 1] = ny;
          normals[v + 2] = nz;
        }
      };
      const pushGridVertex = (index: number): void => {
        pushVertex(
          tileX + (index % vx) * step,
          heights[index]!,
          tileZ + Math.floor(index / vx) * step,
          vertexRecipes[index]!,
          vertexBias[index]!,
        );
      };
      const pushTriangle = (a: number, b: number, c: number): void => {
        const start = cursor;
        pushGridVertex(a);
        pushGridVertex(b);
        pushGridVertex(c);
        finishFace(start);
      };

      const emitCell = (i: number, j: number): void => {
        const a = j * vx + i;
        const b = (j + 1) * vx + i;
        const c = j * vx + i + 1;
        const d = (j + 1) * vx + i + 1;
        if ((i + j) % 2 === 0) {
          pushTriangle(a, b, d);
          pushTriangle(a, d, c);
        } else {
          pushTriangle(a, b, c);
          pushTriangle(c, b, d);
        }
      };

      if (div === layout.coarseDiv) {
        for (let j = 0; j < div; j++) {
          for (let i = 0; i < div; i++) emitCell(i, j);
        }
      } else {
        const levelAt = (i: number, j: number): CellLevel =>
          cache.cellLevel(tileX + i * step, tileZ + j * step);
        const emitBlock = (i0: number, j0: number, span: number, level: CellLevel): void => {
          const { perimeter, centre } = blockFan(i0, j0, span, level, div, vx, levelAt);
          if (centre === null) {
            const p0 = perimeter[0]!;
            for (let k = 1; k < perimeter.length - 1; k++) {
              pushTriangle(p0, perimeter[k]!, perimeter[k + 1]!);
            }
          } else {
            for (let k = 0; k < perimeter.length; k++) {
              pushTriangle(centre, perimeter[k]!, perimeter[(k + 1) % perimeter.length]!);
            }
          }
        };

        // 2 m cells only inside the fine band; coarse blocks own the rest.
        for (let j = 0; j < div; j++) {
          for (let i = 0; i < div; i++) {
            if (levelAt(i, j) === 0) emitCell(i, j);
          }
        }
        for (let j = 0; j < div; j += GRADE_MID_CELLS) {
          for (let i = 0; i < div; i += GRADE_MID_CELLS) {
            if (levelAt(i, j) === 1) emitBlock(i, j, GRADE_MID_CELLS, 1);
          }
        }
        for (let j = 0; j < div; j += GRADE_FAR_CELLS) {
          for (let i = 0; i < div; i += GRADE_FAR_CELLS) {
            if (levelAt(i, j) === 2) emitBlock(i, j, GRADE_FAR_CELLS, 2);
          }
        }
      }

      const centreX = tileX + TILE / 2;
      const centreZ = tileZ + TILE / 2;
      const pushSkirt = (
        ax: number, ay: number, az: number,
        bx: number, by: number, bz: number,
        ia: number, ib: number,
      ): void => {
        const ay2 = ay - SKIRT;
        const by2 = by - SKIRT;
        const va = (x: number, y: number, z: number): void =>
          pushVertex(x, y, z, vertexRecipes[ia]!, vertexBias[ia]!);
        const vb = (x: number, y: number, z: number): void =>
          pushVertex(x, y, z, vertexRecipes[ib]!, vertexBias[ib]!);
        // Keep the wall facing away from the tile so backface culling never hides
        // the half that fills a crack.
        const tx = bx - ax;
        const tz = bz - az;
        const facing = tz * ((ax + bx) / 2 - centreX) - tx * ((az + bz) / 2 - centreZ);
        let start = cursor;
        if (facing >= 0) {
          va(ax, ay, az);
          vb(bx, by, bz);
          vb(bx, by2, bz);
          finishFace(start);
          start = cursor;
          va(ax, ay, az);
          vb(bx, by2, bz);
          va(ax, ay2, az);
          finishFace(start);
        } else {
          va(ax, ay, az);
          vb(bx, by2, bz);
          vb(bx, by, bz);
          finishFace(start);
          start = cursor;
          va(ax, ay, az);
          va(ax, ay2, az);
          vb(bx, by2, bz);
          finishFace(start);
        }
      };

      // Interior tile borders are stitched exactly, so only the outer edge of the
      // terrain needs the vertical apron.
      const drawnNeighbour = (nx: number, nz: number): boolean =>
        nx >= layout.minX &&
        nx < layout.maxX &&
        nz >= layout.minZ &&
        nz < layout.maxZ &&
        layout.includes(nx, nz);
      const zS = tileZ;
      const zN = tileZ + TILE;
      const xW = tileX;
      const xE = tileX + TILE;
      const skirtS = !drawnNeighbour(tileX, tileZ - TILE);
      const skirtN = !drawnNeighbour(tileX, tileZ + TILE);
      const skirtW = !drawnNeighbour(tileX - TILE, tileZ);
      const skirtE = !drawnNeighbour(tileX + TILE, tileZ);
      for (let k = 0; k < div; k++) {
        const sa = xW + k * step;
        const sb = sa + step;
        const za = zS + k * step;
        const zb = za + step;
        if (skirtS) pushSkirt(sa, heights[k]!, zS, sb, heights[k + 1]!, zS, k, k + 1);
        if (skirtN) {
          pushSkirt(
            sa, heights[div * vx + k]!, zN, sb, heights[div * vx + k + 1]!, zN,
            div * vx + k, div * vx + k + 1,
          );
        }
        if (skirtW) {
          pushSkirt(xW, heights[k * vx]!, za, xW, heights[(k + 1) * vx]!, zb, k * vx, (k + 1) * vx);
        }
        if (skirtE) {
          pushSkirt(
            xE, heights[k * vx + div]!, za, xE, heights[(k + 1) * vx + div]!, zb,
            k * vx + div, (k + 1) * vx + div,
          );
        }
      }

      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions.slice(0, cursor), 3));
      geometry.setAttribute('aRecipe', new THREE.Float32BufferAttribute(recipes.slice(0, cursor / 3), 1));
      geometry.setAttribute('aStepBias', new THREE.Float32BufferAttribute(biases.slice(0, cursor / 3), 1));
      geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals.slice(0, cursor), 3));
      let minHeight = Infinity;
      let maxHeight = -Infinity;
      for (let i = 0; i < heights.length; i++) {
        const h = heights[i]!;
        if (h < minHeight) minHeight = h;
        if (h > maxHeight) maxHeight = h;
      }
      const halfHeight = (maxHeight - minHeight) / 2 + SKIRT;
      geometry.boundingSphere = new THREE.Sphere(
        new THREE.Vector3(centreX, (minHeight + maxHeight) / 2, centreZ),
        Math.hypot(TILE / 2, TILE / 2, halfHeight) + 0.5,
      );

      const mesh = new THREE.Mesh(geometry, material);
      mesh.name = 'terrain-tile';
      mesh.userData.tileX = tileX;
      mesh.userData.tileZ = tileZ;
      mesh.userData.div = div;
      mesh.userData.step = step;
      // Terrain only receives: casting from a low-poly heightfield onto itself at a
      // 1024 map produces acne speckle, and it is the most expensive caster.
      mesh.receiveShadow = true;
      group.add(mesh);
    }
  }

  console.info(`terrain ${biome.id}: ${(performance.now() - started).toFixed(0)} ms`);
  return group;
}
