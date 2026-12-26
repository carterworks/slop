import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { tinted, type Rgb } from './kit';
import { loadModel, scannedMaterial, type Part } from './scans';

export interface Piece { name: string; geometry: THREE.BufferGeometry; maps: Part['maps'] }

/** A scanned prop as pieces, one for each part and material. */
export const loadProp = async (name: Parameters<typeof loadModel>[0]): Promise<Piece[]> =>
  (await loadModel(name)).map((p) => ({ name: p.name, geometry: p.lods[0], maps: p.maps }));

export interface Copy { at: THREE.Matrix4; tint?: Rgb; only?: (name: string) => boolean }

/** Stands copies of a prop about, as one mesh for each material it has. */
export function strew(pieces: Piece[], copies: Copy[], o: { outside?: boolean; cutout?: boolean } = {}): THREE.Mesh[] {
  const byMap = new Map<THREE.Texture | null, { maps: Part['maps']; list: THREE.BufferGeometry[] }>();
  for (const c of copies) for (const p of pieces) {
    if (c.only && !c.only(p.name)) continue;
    const group = byMap.get(p.maps.map) ?? { maps: p.maps, list: [] };
    byMap.set(p.maps.map, group);
    group.list.push(tinted(p.geometry.clone(), c.tint ?? [1, 1, 1]).applyMatrix4(c.at));
  }
  return [...byMap.values()].map(({ maps, list }) => {
    const m = scannedMaterial(maps, {
      side: THREE.DoubleSide, cutout: o.cutout,
      fragment: /* glsl */ `
        albedo*=vColor; ${maps.armMap ? 'metal=arm.b;' : ''}
        ${o.outside ? 'soak(albedo,rough,uWet,.5*(1.-metal));' : ''}`,
    });
    m.vertexColors = true;
    return new THREE.Mesh(mergeGeometries(list)!, m);
  });
}
