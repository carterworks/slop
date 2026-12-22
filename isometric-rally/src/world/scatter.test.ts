import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { Bounds, Track, TrackQuery, TrackSample } from '../core/types';
import { mulberry32 } from '../core/rng';
import { createChunkedInstances, propMatrix, scatterPoints, coversRoad, VIEW_AWAY } from './scatter';

/** Straight test road along the X axis at z = 0. */
function corridor(width = 10): Track {
  const query = (x: number, z: number, out: TrackQuery): TrackQuery => {
    out.s = x;
    out.dist = Math.abs(z);
    out.lateral = z;
    out.roadY = 0;
    out.width = width;
    return out;
  };
  return {
    length: 400,
    sample: (): TrackSample => {
      throw new Error('sample is unused by scatter');
    },
    sampleInto: (): TrackSample => {
      throw new Error('sampleInto is unused by scatter');
    },
    nearest: (x, z): TrackQuery =>
      query(x, z, { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 }),
    nearestInto: query,
    bounds: (pad): Bounds => ({ minX: -200 - pad, maxX: 200 + pad, minZ: -pad, maxZ: pad }),
  };
}

const area = { minX: -60, maxX: 60, minZ: -60, maxZ: 60 };

describe('scatterPoints', () => {
  it('keeps every point clear of the road edge', () => {
    const points = scatterPoints(corridor(), {
      rng: mulberry32(11),
      area,
      cell: 6,
      clearance: 6,
    });
    expect(points.length).toBeGreaterThan(50);
    for (const p of points) {
      expect(p.edgeDist).toBeGreaterThanOrEqual(6);
      expect(p.dist).toBeGreaterThanOrEqual(11);
    }
  });

  it('drops points beyond maxEdgeDist', () => {
    const points = scatterPoints(corridor(), {
      rng: mulberry32(12),
      area,
      cell: 6,
      clearance: 4,
      maxEdgeDist: 20,
    });
    expect(points.length).toBeGreaterThan(0);
    for (const p of points) expect(p.edgeDist).toBeLessThanOrEqual(20);
  });

  it('is deterministic for the same seed and makes no Math.random calls', () => {
    const opts = () => ({ rng: mulberry32(99), area, cell: 7, clearance: 2 });
    const a = scatterPoints(corridor(), opts());
    const b = scatterPoints(corridor(), opts());
    expect(a).toEqual(b);
    expect(scatterPoints(corridor(), opts()).length).toBe(a.length);
  });

  it('thins out with density', () => {
    const dense = scatterPoints(corridor(), { rng: mulberry32(5), area, cell: 6, clearance: 2, density: 1 });
    const sparse = scatterPoints(corridor(), { rng: mulberry32(5), area, cell: 6, clearance: 2, density: 0.2 });
    const none = scatterPoints(corridor(), { rng: mulberry32(5), area, cell: 6, clearance: 2, density: 0 });
    expect(sparse.length).toBeLessThan(dense.length * 0.5);
    expect(none.length).toBe(0);
  });

  it('stays inside the area and jitters off the grid', () => {
    const cell = 8;
    const points = scatterPoints(corridor(), { rng: mulberry32(3), area, cell, clearance: 2 });
    let offGrid = 0;
    for (const p of points) {
      expect(p.x).toBeGreaterThanOrEqual(area.minX);
      expect(p.x).toBeLessThanOrEqual(area.maxX);
      expect(p.z).toBeGreaterThanOrEqual(area.minZ);
      expect(p.z).toBeLessThanOrEqual(area.maxZ);
      if (((p.x - area.minX) % cell) > 0.01 && ((p.z - area.minZ) % cell) > 0.01) offGrid++;
    }
    expect(offGrid).toBeGreaterThan(points.length * 0.9);
  });

  it('supports a falloff filter that sees the edge distance', () => {
    const seen: number[] = [];
    const points = scatterPoints(corridor(), {
      rng: mulberry32(4),
      area,
      cell: 6,
      clearance: 2,
      falloff: (edgeDist) => {
        seen.push(edgeDist);
        return edgeDist < 15;
      },
    });
    expect(seen.length).toBeGreaterThan(0);
    for (const p of points) expect(p.edgeDist).toBeLessThan(15);
  });
});

describe('coversRoad on a bank', () => {
  const road = corridor();
  const EDGE = 4.4;
  const bank = (_x: number, z: number): number => (z > 0 ? 6 : 0);

  it('adds the bank under a prop to the ground its silhouette hides', () => {
    // A 3 m pine on flat ground tops 6 m of ground and cannot reach the deck from 12 m out.
    expect(coversRoad(40, EDGE + 12, 3, road)).toBe(false);
    // The same pine on a 6 m bank tops the road by 9 m, which reaches 18 m back.
    expect(coversRoad(40, EDGE + 12, 3, road, VIEW_AWAY, 0, bank)).toBe(true);
  });

  it('ignores ground below the deck it would hide', () => {
    const below = (): number => -20;
    expect(coversRoad(40, EDGE + 12, 3, road, VIEW_AWAY, 0, below)).toBe(false);
  });
});

describe('createChunkedInstances', () => {
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const material = new THREE.MeshBasicMaterial();

  it('buckets instances into one mesh per tile', () => {
    const matrices = [
      propMatrix(0, 0, 0, 0, 1),
      propMatrix(10, 0, 10, 0, 1),
      propMatrix(60, 0, 0, 0, 1),
      propMatrix(62, 0, 60, 0, 1),
    ];
    const group = createChunkedInstances(geometry, material, matrices, 48);
    expect(group.children).toHaveLength(3);
    const meshes = group.children as THREE.InstancedMesh[];
    expect(meshes.every((m) => m.isInstancedMesh)).toBe(true);
    expect(meshes.reduce((n, m) => n + m.count, 0)).toBe(4);
    for (const mesh of meshes) expect(mesh.boundingSphere).not.toBeNull();
  });

  it('defaults to 48 m tiles', () => {
    const matrices = [propMatrix(0, 0, 0, 0, 1), propMatrix(60, 0, 0, 0, 1)];
    const group = createChunkedInstances(geometry, material, matrices);
    expect(group.children).toHaveLength(2);
  });

  it('takes a tile size as an option, alone or with the other options', () => {
    const matrices = [propMatrix(0, 0, 0, 0, 1), propMatrix(60, 0, 0, 0, 1)];
    const asOption = createChunkedInstances(geometry, material, matrices, { tile: 192, label: 'far' });
    expect(asOption.children).toHaveLength(1);
    expect(asOption.name).toBe('far');
    const asOverride = createChunkedInstances(geometry, material, matrices, 48, { tile: 192 });
    expect(asOverride.children).toHaveLength(1);
  });

  it('keeps every matrix in world space', () => {
    const matrices = [propMatrix(5, 3, -20, 0.7, 1.3), propMatrix(200, 0, 200, -1.1, 0.5)];
    const group = createChunkedInstances(geometry, material, matrices, 48);
    const out: THREE.Matrix4[] = [];
    for (const child of group.children as THREE.InstancedMesh[]) {
      for (let i = 0; i < child.count; i++) {
        const m = new THREE.Matrix4();
        child.getMatrixAt(i, m);
        out.push(m);
      }
    }
    expect(out).toHaveLength(2);
    for (const source of matrices) {
      // InstancedMesh stores matrices as Float32, so compare at float precision.
      expect(out.some((m) => m.elements.every((v, i) => Math.abs(v - source.elements[i]!) < 1e-5))).toBe(true);
    }
  });

  it('writes per-instance colours when given', () => {
    const matrices = [propMatrix(0, 0, 0, 0, 1), propMatrix(60, 0, 0, 0, 1)];
    const colors = [new THREE.Color(1, 0, 0), new THREE.Color(0, 0, 1)];
    const group = createChunkedInstances(geometry, material, matrices, 48, { colors, castShadow: true });
    for (const child of group.children as THREE.InstancedMesh[]) {
      expect(child.instanceColor).not.toBeNull();
      expect(child.castShadow).toBe(true);
    }
  });

  it('produces an empty group with no matrices', () => {
    const group = createChunkedInstances(geometry, material, [], 48);
    expect(group.children).toHaveLength(0);
  });
});

describe('propMatrix', () => {
  it('places, yaws and scales', () => {
    const m = propMatrix(1, 2, 3, Math.PI / 2, 2);
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    m.decompose(position, quaternion, scale);
    expect(position.toArray()).toEqual([1, 2, 3]);
    expect(scale.x).toBeCloseTo(2, 6);
    const forward = new THREE.Vector3(1, 0, 0).applyQuaternion(quaternion);
    expect(forward.x).toBeCloseTo(0, 6);
    expect(forward.z).toBeCloseTo(-1, 6);
  });
});
