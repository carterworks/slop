import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type Rgb = readonly [number, number, number];

export interface Ring {
  x?: number;
  y: number;
  z?: number;
  rx: number;
  rz?: number;
  color?: Rgb;
}

export interface LoftOptions {
  /** Repeats of the texture round the limb and per metre along it. */
  uv?: [number, number];
  /** Changes a point's radius, for flares and lumps. */
  shape?: (angle: number, k: number, y: number) => number;
  /** Catmull-Rom steps put between the given rings. */
  smooth?: number;
  cap?: boolean;
}

const cr = (a: number, b: number, c: number, d: number, t: number) =>
  0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);

function between(rings: Ring[], steps: number): Ring[] {
  if (steps <= 1) return rings;
  const out: Ring[] = [];
  for (let i = 0; i < rings.length - 1; i++) {
    const [a, b, c, d] = [rings[Math.max(0, i - 1)], rings[i], rings[i + 1], rings[Math.min(rings.length - 1, i + 2)]];
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const of = (f: (r: Ring) => number) => cr(f(a), f(b), f(c), f(d), t);
      const ca = b.color ?? [1, 1, 1];
      const cb = c.color ?? [1, 1, 1];
      out.push({
        x: of((r) => r.x ?? 0), y: of((r) => r.y), z: of((r) => r.z ?? 0),
        rx: Math.max(0.0005, of((r) => r.rx)), rz: Math.max(0.0005, of((r) => r.rz ?? r.rx)),
        color: [ca[0] + (cb[0] - ca[0]) * t, ca[1] + (cb[1] - ca[1]) * t, ca[2] + (cb[2] - ca[2]) * t],
      });
    }
  }
  out.push(rings[rings.length - 1]);
  return out;
}

/** A smooth skin through a stack of ellipses. Angle 0 faces +z. */
export function loft(given: Ring[], sides: number, o: LoftOptions = {}): THREE.BufferGeometry {
  const rings = between(given, o.smooth ?? 1);
  const pos: number[] = [];
  const uv: number[] = [];
  const color: number[] = [];
  const index: number[] = [];
  let along = 0;
  rings.forEach((r, i) => {
    if (i) {
      const q = rings[i - 1];
      along += Math.hypot((r.x ?? 0) - (q.x ?? 0), r.y - q.y, (r.z ?? 0) - (q.z ?? 0));
    }
    for (let s = 0; s <= sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      const k = o.shape ? o.shape(a, i / (rings.length - 1), r.y) : 1;
      pos.push((r.x ?? 0) + Math.sin(a) * r.rx * k, r.y, (r.z ?? 0) + Math.cos(a) * (r.rz ?? r.rx) * k);
      uv.push((s / sides) * (o.uv?.[0] ?? 1), along * (o.uv?.[1] ?? 1));
      color.push(...(r.color ?? [1, 1, 1]));
    }
  });
  const n = sides + 1;
  const up = rings[rings.length - 1].y > rings[0].y;
  for (let i = 0; i < rings.length - 1; i++)
    for (let s = 0; s < sides; s++) {
      const a = i * n + s;
      const b = a + 1;
      const c = a + n;
      const d = c + 1;
      if (up) index.push(a, b, c, b, d, c);
      else index.push(a, c, b, b, c, d);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  // The seam's two edges are separate vertices, so share their normals or it shows.
  const nor = g.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < rings.length; i++) {
    const a = i * n;
    const b = a + sides;
    const v = new THREE.Vector3(nor.getX(a) + nor.getX(b), nor.getY(a) + nor.getY(b), nor.getZ(a) + nor.getZ(b)).normalize();
    nor.setXYZ(a, v.x, v.y, v.z);
    nor.setXYZ(b, v.x, v.y, v.z);
  }
  return g;
}

/** A tube along a curve through `points`, its radius eased from `r0` to `r1`. */
export function tube(points: THREE.Vector3[], r0: number, r1: number, sides: number, steps: number, uv: [number, number] = [1, 1], color: Rgb = [1, 1, 1]) {
  const curve = new THREE.CatmullRomCurve3(points);
  const frames = curve.computeFrenetFrames(steps, false);
  const pos: number[] = [];
  const nor: number[] = [];
  const uvs: number[] = [];
  const cols: number[] = [];
  const index: number[] = [];
  const len = curve.getLength();
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const c = curve.getPoint(t);
    const r = r0 + (r1 - r0) * t;
    for (let s = 0; s <= sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      const d = frames.normals[i].clone().multiplyScalar(Math.cos(a)).addScaledVector(frames.binormals[i], Math.sin(a));
      pos.push(c.x + d.x * r, c.y + d.y * r, c.z + d.z * r);
      nor.push(d.x, d.y, d.z);
      uvs.push((s / sides) * uv[0], t * len * uv[1]);
      cols.push(...color);
      if (i < steps && s < sides) {
        const q = i * (sides + 1) + s;
        index.push(q, q + 1, q + sides + 1, q + 1, q + sides + 2, q + sides + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  g.setIndex(index);
  return g;
}

/** Gives any geometry a flat vertex colour and drops attributes the others lack, so it can be merged. */
export function tinted(g: THREE.BufferGeometry, c: Rgb): THREE.BufferGeometry {
  const n = g.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set(c, i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}

export function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const same = parts.map((p) => {
    const g = p.index ? p.toNonIndexed() : p;
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(name)) g.deleteAttribute(name);
    if (!g.attributes.color) tinted(g, [1, 1, 1]);
    return g;
  });
  return mergeGeometries(same)!;
}

export const at = (g: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) =>
  g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')).setPosition(x, y, z));

export function paint(size: [number, number], draw: (c: CanvasRenderingContext2D, w: number, h: number) => void): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = size;
  const c = canvas.getContext('2d')!;
  draw(c, ...size);
  // Bleeding colour under the transparent texels stops dark fringes in the mips.
  const im = c.getImageData(0, 0, ...size);
  const d = im.data;
  let [r, g, b, n] = [0, 0, 0, 0];
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] > 128) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
  for (let i = 0; i < d.length; i += 4) if (d[i + 3] < 8) { d[i] = r / n; d[i + 1] = g / n; d[i + 2] = b / n; }
  const t = new THREE.DataTexture(new Uint8Array(d.buffer.slice(0)), ...size);
  t.flipY = false;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t as unknown as THREE.CanvasTexture;
}
