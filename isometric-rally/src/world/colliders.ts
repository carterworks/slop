import * as THREE from 'three';
import type { ColliderKind } from '../car/collide';
import { createChunkedInstances, type ChunkedInstanceOptions } from './scatter';

/** A prop obstacle to emit while placing scenery. Circles are XZ only. */
export interface ColliderSpec {
  x: number;
  z: number;
  r: number;
  kind: ColliderKind;
  /** World Y of the prop's base. */
  y: number;
  /** Metres above the base at which the car flies clear. */
  height: number;
  /** Smash only: fraction of the car's speed kept on impact; see `CollideCircle`. */
  keep?: number;
}

export interface PropCollider extends ColliderSpec {
  active: boolean;
  hide: (() => void) | null;
  show: (() => void) | null;
}

export interface ColliderSink {
  readonly list: PropCollider[];
  add(spec: ColliderSpec): PropCollider;
}

export function createColliderSink(): ColliderSink {
  const list: PropCollider[] = [];
  return {
    list,
    add(spec) {
      const collider: PropCollider = {
        x: spec.x,
        z: spec.z,
        r: spec.r,
        kind: spec.kind,
        y: spec.y,
        height: spec.height,
        ...(spec.keep === undefined ? {} : { keep: spec.keep }),
        active: true,
        hide: null,
        show: null,
      };
      list.push(collider);
      return collider;
    },
  };
}

/** Cell edge of the static hash, metres. A car query touches one or two cells per axis. */
export const COLLIDER_CELL = 8;

/**
 * Props this far beyond the road edge stop being obstacles: the race runs the corridor,
 * so the collider grid only pays for what the car can reach.
 */
export const COLLIDER_EDGE_LIMIT = 30;

const key = (gx: number, gz: number): number => (gx + 1024) * 2048 + (gz + 1024);

export interface ColliderGrid {
  readonly colliders: readonly PropCollider[];
  readonly solids: number;
  readonly smashables: number;
  /** Visits every active collider whose circle meets the query circle; zero allocation. */
  forEachNear(
    x: number,
    z: number,
    radius: number,
    visit: (collider: PropCollider) => void,
  ): void;
  /** Removes a prop until reset: hidden, inert, and no longer visited. */
  smash(collider: PropCollider): boolean;
  /** Restores every smashed prop (map rebuild / restart). */
  reset(): void;
}

export function buildColliderGrid(list: readonly PropCollider[]): ColliderGrid {
  const cells = new Map<number, PropCollider[]>();
  let maxRadius = 0;
  let solids = 0;
  let smashables = 0;
  for (const collider of list) {
    if (collider.kind === 'solid') solids++;
    else smashables++;
    if (collider.r > maxRadius) maxRadius = collider.r;
    const k = key(Math.floor(collider.x / COLLIDER_CELL), Math.floor(collider.z / COLLIDER_CELL));
    const bucket = cells.get(k);
    if (bucket) bucket.push(collider);
    else cells.set(k, [collider]);
  }

  return {
    colliders: list,
    solids,
    smashables,
    forEachNear(x, z, radius, visit) {
      const reach = radius + maxRadius;
      const x0 = Math.floor((x - reach) / COLLIDER_CELL);
      const x1 = Math.floor((x + reach) / COLLIDER_CELL);
      const z0 = Math.floor((z - reach) / COLLIDER_CELL);
      const z1 = Math.floor((z + reach) / COLLIDER_CELL);
      for (let gz = z0; gz <= z1; gz++) {
        for (let gx = x0; gx <= x1; gx++) {
          const bucket = cells.get(key(gx, gz));
          if (!bucket) continue;
          for (let i = 0; i < bucket.length; i++) {
            const collider = bucket[i]!;
            if (!collider.active) continue;
            const dx = collider.x - x;
            const dz = collider.z - z;
            const sum = radius + collider.r;
            if (dx * dx + dz * dz <= sum * sum) visit(collider);
          }
        }
      }
    },
    smash(collider) {
      if (!collider.active) return false;
      collider.active = false;
      collider.hide?.();
      return true;
    },
    reset() {
      for (const collider of list) {
        if (collider.active) continue;
        collider.active = true;
        collider.show?.();
      }
    },
  };
}

const hiddenMatrix = new THREE.Matrix4().makeScale(0, 0, 0);

function hideInstance(mesh: THREE.InstancedMesh, instance: number): void {
  mesh.setMatrixAt(instance, hiddenMatrix);
  mesh.instanceMatrix.needsUpdate = true;
}

function showInstance(mesh: THREE.InstancedMesh, instance: number, matrix: THREE.Matrix4): void {
  mesh.setMatrixAt(instance, matrix);
  mesh.instanceMatrix.needsUpdate = true;
}

/**
 * Like `createChunkedInstances`, but `specs[i]` collides with the car (or is null).
 * A smashed collider zero-scales its own instance; reset restores it, so nothing has
 * to rebuild the scene.
 */
export function createColliderInstances(
  sink: ColliderSink | null,
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  matrices: THREE.Matrix4[],
  specs: readonly (ColliderSpec | null)[],
  tileSize: number,
  options: ChunkedInstanceOptions = {},
): THREE.Group {
  if (!sink) return createChunkedInstances(geometry, material, matrices, tileSize, options);
  return createChunkedInstances(geometry, material, matrices, tileSize, {
    ...options,
    onInstance(index, mesh, instance) {
      const spec = specs[index];
      if (!spec) return;
      const collider = sink.add(spec);
      const matrix = matrices[index]!;
      collider.hide = () => hideInstance(mesh, instance);
      collider.show = () => showInstance(mesh, instance, matrix);
    },
  });
}
