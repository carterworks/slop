import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import list from '../../assets.json';
import { litMaterial, U, type MatOptions } from './shared';
import { SURFACES } from './surfaces';

const SIZE = 1024;
const url = (file: string) => `${import.meta.env.BASE_URL}scans/${file}`;

async function pixels(file: string, height: number) {
  const blob = await (await fetch(url(file))).blob();
  const image = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const c = new OffscreenCanvas(SIZE, height).getContext('2d', { willReadFrequently: true })!;
  c.drawImage(image, 0, 0);
  image.close();
  return new Uint32Array(c.getImageData(0, 0, SIZE, height).data.buffer);
}

/** Fills the two arrays that `scan()` reads. Rows are turned over so that v runs up, as the normals expect. */
export async function loadSurfaces() {
  const N = SIZE * SIZE;
  const looks = new Uint32Array(N * SURFACES.length);
  const feels = new Uint32Array(N * SURFACES.length);
  await Promise.all(SURFACES.map(async (name, layer) => {
    const [color, data] = await Promise.all([pixels(`${name}.webp`, SIZE), pixels(`${name}.data.webp`, SIZE * 5)]);
    for (let y = 0; y < SIZE; y++) {
      const from = y * SIZE;
      const to = layer * N + (SIZE - 1 - y) * SIZE;
      for (let x = 0; x < SIZE; x++) {
        const i = from + x;
        looks[to + x] = (color[i] & 0xffffff) | ((data[i + N * 4] & 255) << 24);
        feels[to + x] = (data[i] & 255) | ((data[i + N] & 255) << 8) | ((data[i + N * 2] & 255) << 16) | ((data[i + N * 3] & 255) << 24);
      }
    }
  }));
  const array = (data: Uint32Array<ArrayBuffer>, space: THREE.ColorSpace) => {
    const t = new THREE.DataArrayTexture(new Uint8Array(data.buffer), SIZE, SIZE, SURFACES.length);
    t.colorSpace = space;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 8;
    t.needsUpdate = true;
    return t;
  };
  U.uScanA.value = array(looks, THREE.SRGBColorSpace);
  U.uScanB.value = array(feels, THREE.NoColorSpace);
}

export interface Part {
  name: string;
  /** From the finest down, in metres, standing on the origin the scan came with. */
  lods: THREE.BufferGeometry[];
  maps: { map: THREE.Texture | null; normalMap: THREE.Texture | null; armMap: THREE.Texture | null };
}

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);

/** The parts of one of the models in assets.json. A part with several materials gives one entry for each. */
export async function loadModel(name: keyof typeof list.models): Promise<Part[]> {
  const { scene } = await loader.loadAsync(url(`${name}.glb`));
  scene.updateMatrixWorld(true);
  const parts = new Map<string, Part>();
  scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const material = o.material as THREE.MeshStandardMaterial;
    const at = /^(.*)_lod(\d)/.exec(o.name) ?? /^(.*)_lod(\d)/.exec(o.parent!.name)!;
    const key = `${at[1]}:${material.name}`;
    const part = parts.get(key) ?? { name: at[1], lods: [], maps: { map: material.map, normalMap: material.normalMap, armMap: material.roughnessMap } };
    for (const t of Object.values(part.maps)) if (t) t.anisotropy = 8;
    // The file keeps positions as small integers and the size in the node, which instancing would lose.
    const g = new THREE.BufferGeometry().setIndex((o.geometry as THREE.BufferGeometry).index);
    for (const k of ['position', 'normal', 'uv']) {
      const a = (o.geometry as THREE.BufferGeometry).attributes[k];
      const f = new Float32Array(a.count * a.itemSize);
      for (let i = 0; i < a.count; i++) for (let j = 0; j < a.itemSize; j++) f[i * a.itemSize + j] = a.getComponent(i, j);
      g.setAttribute(k, new THREE.BufferAttribute(f, a.itemSize));
    }
    part.lods[+at[2]] = g.applyMatrix4(o.matrixWorld);
    parts.set(key, part);
  });
  return [...parts.values()];
}

/**
 * The material a scanned model came with. `fragment` runs after its maps are read, with `albedo`, `n`, `rough` and
 * `open` set from them and `alpha` from its cutout, so moss, tint or wetness can go on top.
 */
export const scannedMaterial = (maps: Part['maps'], o: Partial<MatOptions> = {}) =>
  litMaterial({
    ...o,
    uniforms: { uMap: { value: maps.map }, uNormalMap: { value: maps.normalMap }, uArm: { value: maps.armMap }, ...o.uniforms },
    head: `uniform sampler2D uMap,uNormalMap,uArm; ${o.head ?? ''}`,
    fragment: /* glsl */ `
      vec4 look=texture(uMap,vUv); albedo=look.rgb; alpha=look.a;
      ${maps.armMap ? 'vec3 arm=texture(uArm,vUv).rgb; open=arm.r; rough=arm.g;' : 'rough=.8;'}
      // In glTF v runs down the picture while its normals point up it.
      ${maps.normalMap ? 'n=bumped((texture(uNormalMap,vUv).xyz*2.-1.)*vec3(1.,-1.,1.),n,p,vUv);' : ''}
      ${o.fragment ?? ''}`,
  });
