import * as THREE from 'three';
import type { Bounds, Track, TrackQuery } from '../core/types';
import { trackDistanceLowerBound } from '../track/distanceField';
import { AZIMUTH, ELEVATION } from '../render/isoCamera';

export interface ScatterArea {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export interface ScatterPoint {
  x: number;
  z: number;
  /** Unsigned distance from the centreline. */
  dist: number;
  /** Distance beyond the road edge; points on the road are negative. */
  edgeDist: number;
  /** Signed lateral offset, positive right of the centreline. */
  lateral: number;
  /** Arc length of the nearest centreline point, 0..track.length. */
  s: number;
}

export interface ScatterOptions {
  rng: () => number;
  area: ScatterArea;
  /** Grid cell size before jitter, in metres. */
  cell: number;
  /** Jitter as a fraction of the cell, 0..0.5. */
  jitter?: number;
  /** Metres of clear ground kept beyond the road edge. */
  clearance: number;
  /**
   * Radius of the placed prop's own body in metres, added to `clearance`: the body,
   * not just its origin, has to clear the road.
   */
  footprint?: number;
  /** Optional outer limit, measured beyond the road edge. */
  maxEdgeDist?: number;
  /** Fraction of candidates that survive, 0..1. */
  density?: number;
  /** Rejection filter run after the road test; receives the edge distance. */
  falloff?: (edgeDist: number, rng: () => number) => boolean;
}

/** Width of the road mesh's soft shoulder ribbon, in metres. */
export const ROAD_SHOULDER = 1.5;

/**
 * Distance past the road edge where the full-model band ends. Inside it scenery keeps its
 * own geometry, a shadow and the occluder cut-out; beyond it are ~20-triangle background
 * silhouettes with no shadow, no discard and no collider.
 */
export const NEAR_EDGE = 26;

/**
 * Default culling tile for scenery: near props are full models (a pine is 28 triangles),
 * so a 48 m tile's tighter culling is worth the draw it adds.
 */
export const DEFAULT_TILE = 48;

/**
 * Culling tile for background silhouettes. They are ~18 triangles and hundreds sit within
 * one tile, so the forest portrait frame (draw-bound, M3a) gains far more from fewer tiles
 * than it loses to looser culling: 104 m costs ~4% more triangles at the reviewed points
 * and takes the far families' draws from 39 to 24 per frame.
 */
export const FAR_TILE = 104;

/** Horizontal unit vector pointing away from the camera: where a prop's silhouette lands. */
export const VIEW_AWAY = { x: -Math.sin(AZIMUTH), z: -Math.cos(AZIMUTH) };

/**
 * Ground metres hidden behind every metre of prop height. The 2:1 dimetric camera looks
 * down at atan(0.5), so a 10 m pine prints over 20 m of ground behind it.
 */
export const VIEW_GROUND_PER_HEIGHT = Math.cos(ELEVATION) / Math.sin(ELEVATION);

/** A prop at or below this height is ground cover: it cannot hide enough road to matter. */
export const SHORT_PROP_HEIGHT = 2;

export interface ViewDirection {
  x: number;
  z: number;
}

export interface ScatterSpot {
  x: number;
  z: number;
}

/**
 * Whether a prop of `height` at (x, z) hides part of the road deck from this camera. Its
 * top projects `height * VIEW_GROUND_PER_HEIGHT` metres of ground behind it, away from
 * the camera, so the silhouette lands on the carriageway whenever that band reaches
 * across it. `radius` widens the band to the prop's own width, not just its centreline.
 * `heightAt` adds the ground the prop stands on above the deck it might hide: on a bank a
 * prop tops the road by its own height plus the bank, so its silhouette reaches further.
 */
export function coversRoad(
  x: number,
  z: number,
  height: number,
  track: Track,
  viewDir: ViewDirection = VIEW_AWAY,
  radius = 0,
  heightAt?: (x: number, z: number) => number,
): boolean {
  const query: TrackQuery = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };
  // Distance to the centreline is 1-Lipschitz, so a base this far out cannot hide it.
  const base = track.nearestInto(x, z, query);
  const lift = heightAt ? Math.max(0, heightAt(x, z) - base.roadY) : 0;
  const reach = (height + lift) * VIEW_GROUND_PER_HEIGHT;
  if (base.dist - base.width / 2 > reach + radius) return false;
  const step = 1.5;
  for (let t = 0; ; t += step) {
    const span = Math.min(t, reach);
    const q = track.nearestInto(x + viewDir.x * span, z + viewDir.z * span, query);
    if (q.dist - q.width / 2 <= radius) return true;
    if (span >= reach) return false;
  }
}

/**
 * Moves a tall prop out along its road normal until its silhouette leaves the deck, which
 * takes `VIEW_GROUND_PER_HEIGHT * height` metres in the worst case. Returns null when it
 * cannot clear within `maxEdgeDist`; the caller then plants a short variant instead.
 */
export function clearOfRoadView(
  track: Track,
  x: number,
  z: number,
  height: number,
  radius = 0,
  maxEdgeDist = Infinity,
  heightAt?: (x: number, z: number) => number,
): ScatterSpot | null {
  const query: TrackQuery = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };
  let px = x;
  let pz = z;
  // Curvature can keep a sight line on the deck after the local normal maths says it is
  // clear, so verify and push again rather than trusting one frame.
  for (let attempt = 0; attempt < 4; attempt++) {
    if (!coversRoad(px, pz, height, track, VIEW_AWAY, radius, heightAt)) return { x: px, z: pz };
    const q = track.nearestInto(px, pz, query);
    // The bank under the prop counts as height: pushing it outward can also lift it, so
    // the reach is measured where it now stands.
    const lift = heightAt ? Math.max(0, heightAt(px, pz) - q.roadY) : 0;
    const reach = (height + lift) * VIEW_GROUND_PER_HEIGHT;
    const centre = track.sample(q.s).pos;
    const dx = px - centre.x;
    const dz = pz - centre.z;
    const length = Math.hypot(dx, dz);
    if (length < 1e-6) return null;
    const nx = dx / length;
    const nz = dz / length;
    // Only the part of the sight line that points at the road has to be cleared.
    const inward = Math.max(0, -(VIEW_AWAY.x * nx + VIEW_AWAY.z * nz));
    const wanted = Math.max(
      q.width / 2 + radius + inward * reach + 0.25,
      q.dist + 1,
    );
    px = centre.x + nx * wanted;
    pz = centre.z + nz * wanted;
    const moved = track.nearestInto(px, pz, query);
    if (moved.dist - moved.width / 2 > maxEdgeDist) return null;
  }
  return null;
}

/** A background family's parallel instance lists: a moved prop is appended here. */
export interface SightLineFar {
  matrices: THREE.Matrix4[];
  colors?: THREE.Color[];
}

export interface SightLineOptions {
  /** Per-instance colours, kept in step with `matrices`. */
  colors?: THREE.Color[];
  /**
   * A prop this pass moves past `farEdge` lands here instead of staying in this family:
   * it is background scenery, so it drops its collider and its near treatment.
   */
  far?: SightLineFar;
  /** Metres past the road edge beyond which a moved prop is background scenery. */
  farEdge?: number;
  /** Metres a moved prop's base sinks below the ground. */
  sink?: number;
}

/**
 * Pulls a placed tall-prop family out of the road's sight line, moving each collider
 * spec (anchor) with its matrix. Mutates the parallel arrays in place, dropping anything
 * that cannot clear `maxEdgeDist`, and returns how many props moved. A prop pushed past
 * `farEdge` goes to `far` instead of staying in the near band.
 */
export function clearSightLines(
  track: Track,
  matrices: THREE.Matrix4[],
  anchors: ({ x: number; z: number; y: number } | null)[],
  heightAt: (x: number, z: number) => number,
  height: number,
  radius: number,
  maxEdgeDist = Infinity,
  options: SightLineOptions = {},
): number {
  const sink = options.sink ?? 0.15;
  const colors = options.colors;
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  let kept = 0;
  let moved = 0;
  for (let i = 0; i < matrices.length; i++) {
    const matrix = matrices[i]!;
    matrix.decompose(position, quaternion, scale);
    const top = height * Math.abs(scale.y);
    const spot =
      top > SHORT_PROP_HEIGHT
        ? clearOfRoadView(
            track,
            position.x,
            position.z,
            top,
            radius * Math.max(Math.abs(scale.x), Math.abs(scale.z)),
            maxEdgeDist,
            heightAt,
          )
        : { x: position.x, z: position.z };
    if (!spot) continue;
    const color = colors?.[i];
    const anchor = anchors[i] ?? null;
    let next = matrix;
    if (spot.x !== position.x || spot.z !== position.z) {
      moved++;
      // Only a yaw is ever applied by `propMatrix`, so recover it without another matrix.
      const y = heightAt(spot.x, spot.z) - sink;
      next = propMatrix(spot.x, y, spot.z, 2 * Math.atan2(quaternion.y, quaternion.w), scale.x, scale.y);
      if (anchor) {
        anchor.x = spot.x;
        anchor.z = spot.z;
        anchor.y = y;
      }
      if (options.far && options.farEdge !== undefined) {
        const q = track.nearest(spot.x, spot.z);
        if (q.dist - q.width / 2 > options.farEdge) {
          options.far.matrices.push(next);
          if (options.far.colors && color) options.far.colors.push(color);
          continue;
        }
      }
    }
    matrices[kept] = next;
    if (colors && color) colors[kept] = color;
    anchors[kept] = anchor;
    kept++;
  }
  matrices.length = kept;
  anchors.length = kept;
  if (colors) colors.length = kept;
  return moved;
}

/**
 * Lateral offset from the centreline that puts a prop's body just clear of the road
 * and its shoulder. Use for props placed by hand along the track.
 */
export function vergeOffset(width: number, footprint: number, extra = 0): number {
  return width / 2 + ROAD_SHOULDER + footprint + extra;
}

/**
 * Jittered grid placement with road rejection. Iteration order and rng call
 * order are fixed, so a given rng always produces the same points.
 */
export function scatterPoints(track: Track, opts: ScatterOptions): ScatterPoint[] {
  const jitter = opts.jitter ?? 0.45;
  const density = opts.density ?? 1;
  const maxEdge = opts.maxEdgeDist ?? Infinity;
  const clearance = opts.clearance + (opts.footprint ?? 0);
  const query: TrackQuery = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };
  // A conservative lower bound lets most out-of-range candidates skip `nearest`, which
  // is the expensive part of a scatter pass over a 600 m box.
  const distance = maxEdge === Infinity ? null : trackDistanceLowerBound(track);
  const out: ScatterPoint[] = [];
  for (let cz = opts.area.minZ; cz < opts.area.maxZ; cz += opts.cell) {
    for (let cx = opts.area.minX; cx < opts.area.maxX; cx += opts.cell) {
      const jx = (opts.rng() * 2 - 1) * jitter * opts.cell;
      const jz = (opts.rng() * 2 - 1) * jitter * opts.cell;
      const x = cx + opts.cell / 2 + jx;
      const z = cz + opts.cell / 2 + jz;
      if (opts.rng() > density) continue;
      if (x < opts.area.minX || x > opts.area.maxX || z < opts.area.minZ || z > opts.area.maxZ) continue;
      if (distance && distance(x, z) > maxEdge) continue;
      const q = track.nearestInto(x, z, query);
      const edgeDist = q.dist - q.width / 2;
      if (edgeDist < clearance || edgeDist > maxEdge) continue;
      if (opts.falloff && !opts.falloff(edgeDist, opts.rng)) continue;
      out.push({ x, z, dist: q.dist, edgeDist, lateral: q.lateral, s: q.s });
    }
  }
  return out;
}

export interface ChunkedInstanceOptions {
  /** Per-instance colours, indexed like `matrices`. */
  colors?: THREE.Color[];
  castShadow?: boolean;
  receiveShadow?: boolean;
  /** Names the group and its tile meshes, so a scene walk can attribute draw cost. */
  label?: string;
  /** Metres per culling tile; overrides the positional tile size. */
  tile?: number;
  /** Reports which tile mesh and instance index own an input matrix. */
  onInstance?: (index: number, mesh: THREE.InstancedMesh, instance: number) => void;
}

/**
 * Splits instances into ~`tileSize` metre XZ buckets so the renderer can frustum
 * cull scenery it cannot see. One InstancedMesh is created per non-empty tile.
 * The tile size can also be given as `options.tile`, for callers that pass options only.
 */
export function createChunkedInstances(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  matrices: THREE.Matrix4[],
  tile: number | ChunkedInstanceOptions = DEFAULT_TILE,
  options: ChunkedInstanceOptions = {},
): THREE.Group {
  const opts = typeof tile === 'number' ? options : tile;
  const tileSize = opts.tile ?? (typeof tile === 'number' ? tile : DEFAULT_TILE);
  const group = new THREE.Group();
  group.name = opts.label ?? 'chunked';
  const tiles = new Map<string, number[]>();
  for (let i = 0; i < matrices.length; i++) {
    const m = matrices[i]!;
    const key = `${Math.floor(m.elements[12]! / tileSize)},${Math.floor(m.elements[14]! / tileSize)}`;
    const bucket = tiles.get(key);
    if (bucket) bucket.push(i);
    else tiles.set(key, [i]);
  }

  for (const [key, indices] of tiles) {
    const mesh = new THREE.InstancedMesh(geometry, material, indices.length);
    for (let i = 0; i < indices.length; i++) {
      const src = indices[i]!;
      mesh.setMatrixAt(i, matrices[src]!);
      if (opts.colors) mesh.setColorAt(i, opts.colors[src]!);
      opts.onInstance?.(src, mesh, i);
    }
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = opts.castShadow ?? false;
    mesh.receiveShadow = opts.receiveShadow ?? false;
    mesh.name = `${group.name}:${key}`;
    mesh.computeBoundingSphere();
    group.add(mesh);
  }
  return group;
}

const tmpPosition = new THREE.Vector3();
const tmpQuaternion = new THREE.Quaternion();
const tmpScale = new THREE.Vector3();
const tmpEuler = new THREE.Euler();

export function propMatrix(
  x: number,
  y: number,
  z: number,
  yaw: number,
  scale: number,
  scaleY = scale,
): THREE.Matrix4 {
  tmpPosition.set(x, y, z);
  tmpEuler.set(0, yaw, 0);
  tmpQuaternion.setFromEuler(tmpEuler);
  tmpScale.set(scale, scaleY, scale);
  return new THREE.Matrix4().compose(tmpPosition, tmpQuaternion, tmpScale);
}

export function padBounds(bounds: Bounds, pad: number): ScatterArea {
  return {
    minX: bounds.minX - pad,
    maxX: bounds.maxX + pad,
    minZ: bounds.minZ - pad,
    maxZ: bounds.maxZ + pad,
  };
}
