import * as THREE from 'three';

/**
 * Test-only reader for the height a built terrain tile actually draws at (x, z). It
 * reads the triangle vertices straight out of the BufferGeometry (surface triangles are
 * pushed first, two per cell, in cell order), so a test never has to trust the mesher's
 * own sampler.
 */
export function tileSurfaceHeightAt(mesh: THREE.Mesh, x: number, z: number): number {
  const { tileX, tileZ, div, step } = mesh.userData as {
    tileX: number;
    tileZ: number;
    div: number;
    step: number;
  };
  const i = Math.min(div - 1, Math.max(0, Math.floor((x - tileX) / step)));
  const j = Math.min(div - 1, Math.max(0, Math.floor((z - tileZ) / step)));
  const base = (j * div + i) * 2;
  const position = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;

  for (let t = 0; t < 2; t++) {
    const triangle = base + t;
    const a = triangle * 3;
    const b = a + 1;
    const c = a + 2;
    const ax = position.getX(a);
    const az = position.getZ(a);
    const bx = position.getX(b);
    const bz = position.getZ(b);
    const cx = position.getX(c);
    const cz = position.getZ(c);
    const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(den) < 1e-9) continue;
    const w0 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / den;
    const w1 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / den;
    const w2 = 1 - w0 - w1;
    if (w0 >= -1e-6 && w1 >= -1e-6 && w2 >= -1e-6) {
      return w0 * position.getY(a) + w1 * position.getY(b) + w2 * position.getY(c);
    }
  }
  return Number.NaN;
}

export interface TerrainTile extends THREE.Mesh {
  userData: { tileX: number; tileZ: number; div: number; step: number };
}

export function terrainTiles(group: THREE.Group): TerrainTile[] {
  return group.children.filter((child) => (child as THREE.Mesh).isMesh) as TerrainTile[];
}

/** The tile that covers the point (first match; neighbours agree on shared edges). */
export function tileAt(group: THREE.Group, x: number, z: number): TerrainTile {
  const tiles = terrainTiles(group);
  for (const tile of tiles) {
    const { tileX, tileZ, div, step } = tile.userData;
    const span = div * step;
    if (x >= tileX && x <= tileX + span && z >= tileZ && z <= tileZ + span) return tile;
  }
  throw new Error(`no terrain tile covers (${x.toFixed(1)}, ${z.toFixed(1)})`);
}

/** Height of the terrain surface the group draws at (x, z). */
export function terrainSurfaceHeightAt(group: THREE.Group, x: number, z: number): number {
  return tileSurfaceHeightAt(tileAt(group, x, z), x, z);
}
