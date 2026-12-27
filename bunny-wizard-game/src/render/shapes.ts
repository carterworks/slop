import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { clamp01, fbm, hash2, rng, smooth } from '../core/math';
import { loft, tube, type Ring } from './kit';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
export const TURN = Math.PI * 2;

/** What a part is made of, which its material reads from `aPart.x`. `aPart.y` tells one piece from the next. */
export const WOOD = 0;
export const IRON = 1;
export const COAL = 2;
export const LEAFY = 3;

const part = (g: THREE.BufferGeometry, of: number, seed = 0) => {
  const flat = g.index ? g.toNonIndexed() : g;
  const n = flat.attributes.position.count;
  const a = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) a.set([of, seed], i * 2);
  flat.setAttribute('aPart', new THREE.BufferAttribute(a, 2));
  for (const k of Object.keys(flat.attributes)) if (!['position', 'normal', 'uv', 'aPart'].includes(k)) flat.deleteAttribute(k);
  return flat;
};
/** Joins parts, sharing the corners they have in common so that they cost less to draw. */
const join = (parts: THREE.BufferGeometry[]) => mergeVertices(mergeGeometries(parts)!, 1e-5);
const moved = (g: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) =>
  g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')).setPosition(x, y, z));

/** A ball cut by flat planes and then worn, so that it has faces and corners like broken stone or ice. Radius 1. */
export function hewn(o: { cuts: number; detail: number; soft: number; rough: number; seed: number; deep?: number }) {
  const g = new THREE.IcosahedronGeometry(1, o.detail);
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  const w = mergeVertices(g, 1e-4);
  const r = rng(o.seed);
  const planes = Array.from({ length: o.cuts }, (_, i) => {
    const y = 1 - ((i + 0.5) / o.cuts) * 2;
    const a = i * 2.39996 + r() * 0.7;
    const s = Math.sqrt(1 - y * y);
    return { n: V(Math.cos(a) * s, y + (r() - 0.5) * 0.25, Math.sin(a) * s).normalize(), d: 1 - r() * (o.deep ?? 0.14) };
  });
  const p = w.attributes.position;
  const v = V(0, 0, 0);
  let most = 0;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    let sum = 0;
    for (const q of planes) { const c = v.dot(q.n); if (c > 0.2) sum += (c / q.d) ** (1 / o.soft); }
    const k = sum ** -o.soft * (1 + (fbm(v.x * 2.3 + 9, v.y * 2.1 + v.z * 1.7, 3, o.seed) - 0.5) * o.rough + (fbm(v.z * 7 + 3, v.x * 6 + v.y * 8, 2, o.seed + 1) - 0.5) * o.rough * 0.3);
    v.multiplyScalar(k);
    most = Math.max(most, v.length());
    p.setXYZ(i, v.x, v.y, v.z);
  }
  w.scale(1 / most, 1 / most, 1 / most);
  w.computeVertexNormals();
  return w;
}

/** Set while a coarse copy is being built, for things too far off to show their bevels. */
let plain = false;

/** A sawn board along y, with its grain running up `uv.y` in metres and its corners knocked off. */
const board = (long: number, wide: number, thick: number, seed: number, of = WOOD) => {
  const g = plain ? new THREE.BoxGeometry(wide, long, thick).toNonIndexed() : new RoundedBoxGeometry(wide, long, thick, 1, Math.min(thick, wide) * 0.18);
  const { position: p, normal: n, uv } = g.attributes;
  const twist = (hash2(seed, 3) - 0.5) * 0.02;
  for (let i = 0; i < p.count; i++) {
    const side = Math.abs(n.getX(i)) > 0.7;
    uv.setXY(i, (side ? p.getZ(i) : p.getX(i)) * 0.6 + seed * 0.317, p.getY(i) * 0.6 + seed * 0.193);
    p.setZ(i, p.getZ(i) + p.getX(i) * p.getY(i) * twist * 4);
  }
  return part(g, of, seed);
};

const nail = (x: number, y: number, z: number, seed: number, r = 0.014) => part(new THREE.IcosahedronGeometry(r, 0).scale(1, 1, 0.55).translate(x, y, z), IRON, seed);

/** A cube a metre across, about its middle. */
export function crate(far = false) {
  plain = far;
  const parts: THREE.BufferGeometry[] = [part(new THREE.BoxGeometry(0.86, 0.86, 0.86), WOOD, 99)];
  const faces = [[0, 0], [0, Math.PI / 2], [0, Math.PI], [0, -Math.PI / 2], [Math.PI / 2, 0], [-Math.PI / 2, 0]];
  let seed = 1;
  faces.forEach(([rx, ry], f) => {
    const face: THREE.BufferGeometry[] = [];
    let x = -0.42;
    for (let i = 0; i < 5; i++) {
      const wide = 0.168;
      const slip = (hash2(seed, 1) - 0.5) * 0.012;
      face.push(moved(board(0.86, wide - 0.012, 0.035, seed), x + wide / 2, slip, 0.445 + (hash2(seed, 2) - 0.5) * 0.01, 0, 0, (hash2(seed, 4) - 0.5) * 0.012));
      x += wide;
      seed++;
    }
    if (f < 4) {
      for (const s of [-1, 1]) {
        face.push(moved(board(0.99, 0.13, 0.05, seed++), s * 0.428, 0, 0.475));
        face.push(moved(board(0.73, 0.12, 0.045, seed++), 0, s * 0.43, 0.472, 0, 0, Math.PI / 2));
        for (const t of [-1, 1]) for (const k of [0.4, 0.46]) face.push(nail(s * (0.8 - k), t * 0.43, 0.497, seed), nail(s * 0.428, t * (k - 0.03), 0.502, seed));
      }
      face.push(moved(board(0.98, 0.115, 0.04, seed++), 0, 0, 0.468, 0, 0, f % 2 ? 0.79 : -0.79));
    } else for (const s of [-1, 1]) face.push(moved(board(0.99, 0.13, 0.045, seed++), s * 0.3, 0, 0.472, 0, 0, Math.PI / 2));
    // Straps folded round every upright corner.
    if (f < 4) for (const s of [-1, 1]) for (const t of [-1, 1]) {
      const strap = far ? new THREE.BoxGeometry(0.19, 0.05, 0.012) : new RoundedBoxGeometry(0.19, 0.05, 0.012, 1, 0.004);
      face.push(moved(part(strap, IRON, seed), s * 0.41, t * 0.33, 0.504), nail(s * 0.345, t * 0.33, 0.512, seed, 0.012), nail(s * 0.44, t * 0.33, 0.512, seed, 0.012));
    }
    for (const g of face) if (!far || g.attributes.position.count > 60 || g.attributes.position.count === 36) parts.push(moved(g, 0, 0, 0, rx, ry, 0));
  });
  return join(parts);
}

/** A ring of forged iron with its flat side out. */
const hoop = (r: number, tall: number, thick: number, sides = 40) =>
  loft([{ y: -tall / 2, rx: r - thick }, { y: -tall / 2, rx: r }, { y: -tall * 0.4, rx: r + thick }, { y: tall * 0.4, rx: r + thick }, { y: tall / 2, rx: r }, { y: tall / 2, rx: r - thick }, { y: -tall / 2, rx: r - thick }], sides, { uv: [r * TURN, 1] });

/** Ten twisted bars in three hoops. In metres, standing on its foot. */
export function cage(far = false) {
  const [r, h] = [1.25, 3.2];
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * TURN;
    const bar = new THREE.BoxGeometry(0.058, h + 0.2, 0.058, 1, far ? 1 : 30, 1);
    const p = bar.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const y = p.getY(k) / h;
      const t = smooth(-0.36, -0.16, y) * 5 + smooth(0.14, 0.34, y) * 5;
      const [x, z] = [p.getX(k), p.getZ(k)];
      const bow = Math.sin(y * 3 + i * 1.9) * 0.014;
      p.setXYZ(k, x * Math.cos(t) - z * Math.sin(t) + bow, p.getY(k), x * Math.sin(t) + z * Math.cos(t));
    }
    bar.computeVertexNormals();
    const spike = new THREE.ConeGeometry(0.05, 0.26, 4, 2).rotateY(Math.PI / 4).translate(0, h / 2 + 0.23, 0);
    const knop = new THREE.IcosahedronGeometry(0.056, far ? 0 : 1).translate(0, h / 2 + 0.09, 0);
    for (const g of [bar, spike, knop]) parts.push(part(moved(g, Math.sin(a) * r, h / 2 - 0.1, Math.cos(a) * r, Math.cos(i * 5) * 0.012, a, Math.sin(i * 3) * 0.012), IRON, i));
    if (!far) for (const y of [0.22, h * 0.5, h - 0.28]) parts.push(part(new THREE.IcosahedronGeometry(0.034, 1).translate(Math.sin(a) * (r + 0.05), y, Math.cos(a) * (r + 0.05)), IRON, i));
  }
  for (const y of [0.22, h * 0.5, h - 0.28]) parts.push(part(hoop(r + 0.035, 0.085, 0.011, far ? 20 : 40).translate(0, y, 0), IRON, y));
  return join(parts);
}

/** A bowl of coals on three legs, 0.4 across and 1.3 tall. */
export function brazier(far = false) {
  const parts: THREE.BufferGeometry[] = [];
  const dent = (a: number, _: number, y: number) => 1 + Math.sin(a * 5 + y * 30) * 0.008 + Math.sin(a * 13) * 0.006;
  parts.push(part(loft([{ y: 0.84, rx: 0.02 }, { y: 0.85, rx: 0.13 }, { y: 0.91, rx: 0.25 }, { y: 1.02, rx: 0.345 }, { y: 1.15, rx: 0.385 }, { y: 1.2, rx: 0.41 }, { y: 1.215, rx: 0.42 }, { y: 1.225, rx: 0.4 }, { y: 1.19, rx: 0.375 }, { y: 1.08, rx: 0.335 }, { y: 1.0, rx: 0.2 }], far ? 14 : 36, { smooth: far ? 1 : 2, shape: dent, uv: [2.4, 1] }), IRON, 1));
  parts.push(part(hoop(0.4, 0.05, 0.012, 36).translate(0, 1.13, 0), IRON, 2));
  parts.push(part(hoop(0.2, 0.035, 0.01, 24).translate(0, 0.42, 0), IRON, 3));
  for (let i = 0; i < 3; i++) {
    const a = i * 2.094 + 0.5;
    const o = (d: number, y: number, t = 0) => V(Math.sin(a + t) * d, y, Math.cos(a + t) * d);
    parts.push(part(tube([o(0.46, 0.1), o(0.44, 0.02), o(0.38, 0.02), o(0.27, 0.22), o(0.2, 0.42), o(0.23, 0.68), o(0.35, 0.9), o(0.415, 1.12)], 0.021, 0.016, far ? 4 : 7, far ? 9 : 26, [0.2, 1]), IRON, i + 4));
    parts.push(part(new THREE.IcosahedronGeometry(0.032, 1).translate(Math.sin(a) * 0.46, 0.11, Math.cos(a) * 0.46), IRON, i));
  }
  for (let i = 0; i < 12; i++) parts.push(part(new THREE.IcosahedronGeometry(0.014, 0).translate(Math.sin(i * TURN / 12) * 0.413, 1.13, Math.cos(i * TURN / 12) * 0.413), IRON, i));
  for (let i = 0; i < 34; i++) {
    const k = Math.sqrt((i + 0.5) / 34);
    const d = k * 0.31;
    const lump = new THREE.IcosahedronGeometry(1, far ? 0 : 1);
    const p = lump.attributes.position;
    for (let q = 0; q < p.count; q++) { const s = 0.75 + fbm(p.getX(q) * 1.7 + i * 7, p.getY(q) * 1.7 + p.getZ(q), 2, 88) * 0.5; p.setXYZ(q, p.getX(q) * s, p.getY(q) * s, p.getZ(q) * s); }
    lump.computeVertexNormals();
    const s = 0.05 + hash2(i, 4) * 0.035;
    parts.push(part(moved(lump.scale(s * 1.3, s, s), Math.sin(i * 2.4) * d, 1.13 + (1 - k * k) * 0.11 + hash2(i, 5) * 0.02, Math.cos(i * 2.4) * d, i, i * 2, i * 3), COAL, i));
  }
  return join(parts);
}

/** One drum of a pillar, a metre tall about its middle and one across its foot, with its edges broken by age. */
export function drum(sides: number, steps: number, seed: number) {
  const rings: Ring[] = [{ y: -0.5, rx: 0.001 }, { y: -0.5, rx: 0.93 }, ...Array.from({ length: steps + 1 }, (_, i) => ({ y: -0.485 + (i / steps) * 0.97, rx: 1 })), { y: 0.5, rx: 0.93 }, { y: 0.505, rx: 0.5 }, { y: 0.5, rx: 0.001 }];
  return loft(rings, sides, {
    shape: (a, _, y) => {
      const edge = smooth(0.3, 0.5, Math.abs(y));
      const bite = fbm(Math.sin(a) * 3 + 7 + seed, Math.cos(a) * 3 + y * 1.6, 3, 31 + seed);
      return 0.985 - edge * (0.03 + smooth(0.48, 0.75, bite) * 0.13) + (fbm(Math.sin(a) * 1.4 + seed, Math.cos(a) * 1.4 + y * 2, 3, 77) - 0.5) * 0.09;
    },
  });
}

/** A round slab to be trodden on, one across and one tall about its middle. */
export const roundel = () => {
  const g = loft([{ y: -0.5, rx: 0.9 }, { y: 0.1, rx: 1 }, { y: 0.36, rx: 0.995 }, { y: 0.47, rx: 0.975 }, { y: 0.5, rx: 0.945 }, { y: 0.5, rx: 0.6 }, { y: 0.5, rx: 0.3 }, { y: 0.5, rx: 0.001 }], 72, {
    shape: (a, k) => 1 - (k < 0.62 ? smooth(0.55, 0.8, fbm(Math.sin(a) * 4 + 5, Math.cos(a) * 4, 3, 19)) * 0.06 : 0),
  });
  return g;
};

/** A pan of ice, one across and one tall about its middle: level on top, and broken off in flat chips below. */
export function pan() {
  const sides = 34;
  const g = loft([{ y: -0.5, rx: 0.001 }, { y: -0.5, rx: 0.34 }, { y: -0.36, rx: 0.62 }, { y: -0.08, rx: 0.86 }, { y: 0.2, rx: 0.97 }, { y: 0.42, rx: 1 }, { y: 0.5, rx: 0.955 }, { y: 0.505, rx: 0.6 }, { y: 0.5, rx: 0.001 }], sides);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const s = i % (sides + 1) % sides;
    const ring = Math.floor(i / (sides + 1));
    const a = (s / sides) * TURN;
    const run = ((a / TURN) * 9 + 0.3 * Math.sin(a * 2 + 1)) % 1;
    const chip = ring > 5 ? 0 : hash2(s, ring, 45) - 0.5;
    const k = ring > 6 || !ring ? 1 : 0.92 + Math.abs(run - 0.5) * 0.15 + chip * 0.13;
    p.setXYZ(i, p.getX(i) * k, p.getY(i) + (ring > 4 ? 0 : (hash2(s, ring, 46) - 0.5) * 0.2), p.getZ(i) * k);
  }
  const flat = g.toNonIndexed();
  flat.computeVertexNormals();
  return flat;
}

/** A leaf a metre long from its stalk at nothing, along +y and arching over, folded at the rib. `uv` is the leaf laid flat. */
export function leaf(steps = 7, across = 2) {
  const pos: number[] = [];
  const uv: number[] = [];
  const index: number[] = [];
  const row = across * 2 + 1;
  for (let i = 0; i <= steps; i++) {
    const k = i / steps;
    const wide = 0.4 * Math.sin(Math.PI * clamp01(0.04 + k * 0.96) ** 0.72) ** 0.85 * (1 - k * 0.12);
    for (let j = -across; j <= across; j++) {
      const s = j / across;
      const wave = Math.sin(k * 11 + (j > 0 ? 1.2 : 0)) * 0.018 * Math.abs(s);
      pos.push(s * wide, k * (1 - k * 0.14), Math.abs(s) * wide * 0.42 - s * s * wide * 0.2 - k * k * 0.34 + wave);
      uv.push(s, k);
      if (i < steps && j < across) { const a = i * row + j + across; index.push(a, a + 1, a + row, a + 1, a + row + 1, a + row); }
    }
  }
  const g = new THREE.BufferGeometry().setIndex(index);
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

const thorn = (at: THREE.Vector3, out: THREE.Vector3, long: number) => {
  const g = new THREE.ConeGeometry(long * 0.2, long, 3, 1, true).translate(0, long * 0.45, 0);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), out));
  return g.translate(at.x, at.y, at.z);
};

/**
 * A thicket of briars, one across at the foot and one tall. Canes come up all over it, arch across each other and go
 * back down, and thinner ones climb through them. `aPart.y` is how old the wood is: 1 at the root and 0 at the tip.
 */
export function thicket(o: { canes: number; sides: number; steps: number; thorns: number; leaves: number }) {
  const r = rng(4021);
  const parts: THREE.BufferGeometry[] = [];
  const aged = (g: THREE.BufferGeometry, of: number, old: (i: number) => number) => {
    const q = part(g, of);
    const a = q.attributes.aPart;
    for (let i = 0; i < a.count; i++) a.setY(i, old(i));
    parts.push(q);
  };
  for (let c = 0; c < o.canes; c++) {
    const a = c * 2.39996 + r() * 0.8;
    const foot = 0.2 + 0.66 * Math.sqrt((c + 0.5) / o.canes);
    const thick = c < o.canes * 0.35 ? 0.011 + r() * 0.009 : 0.005 + r() * 0.005;
    const tall = (1.06 - foot * 0.3) * (0.6 + r() * 0.45);
    const way = a + (r() - 0.5) * 2.6 + (r() < 0.5 ? 1.7 : -1.7);
    const reach = 0.4 + r() * 0.7;
    const pts = [V(Math.sin(a) * foot, -0.07, Math.cos(a) * foot)];
    for (let i = 1; i <= 6; i++) {
      const k = i / 6;
      const swing = way + Math.sin(k * 6 + c) * 0.95;
      const rise = Math.sin(Math.PI * Math.min(1, k * 0.86)) ** 0.7;
      const p = V(pts[0].x + Math.sin(swing) * reach * k ** 1.3 + (r() - 0.5) * 0.06, rise * tall + (r() - 0.5) * 0.07, pts[0].z + Math.cos(swing) * reach * k ** 1.3 + (r() - 0.5) * 0.06);
      const l = Math.hypot(p.x, p.z);
      const most = 1.04 - p.y * 0.25;
      if (l > most) { p.x *= most / l; p.z *= most / l; }
      pts.push(p);
    }
    const line = new THREE.CatmullRomCurve3(pts);
    const g = tube(pts, thick, thick * 0.28, o.sides, o.steps, [thick * 12, 1.4]);
    const flat = g.toNonIndexed();
    const long = line.getLength() * 1.4;
    aged(flat, WOOD, (i) => 1 - flat.attributes.uv.getY(i) / long);
    const n = Math.round(o.thorns * (0.6 + reach));
    for (let i = 0; i < n; i++) {
      const k = (i + r()) / n;
      const at = line.getPoint(k);
      const along = line.getTangent(k);
      const out = V(r() - 0.5, r() - 0.5, r() - 0.5).cross(along).normalize().addScaledVector(along, -0.45).normalize();
      aged(thorn(at.addScaledVector(out, thick * (1 - k * 0.7) * 0.7), out, 0.012 + r() * 0.016), WOOD, () => 0.35 - k * 0.3);
    }
    for (let i = 0; i < o.leaves; i++) {
      const k = 0.3 + 0.7 * r();
      const at = line.getPoint(k);
      for (let t = -1; t <= 1; t++) {
        const s = 0.028 + r() * 0.026;
        aged(leaf(3, 1).scale(s * 1.2, s, s).applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(0.7 + r() * 0.9, i * 2.4 + c + t * 0.9, 0, 'YXZ'))).translate(at.x, at.y, at.z), LEAFY, () => (c * 0.37 + i * 0.21) % 1);
      }
    }
  }
  return join(parts);
}

/** A strip of the air round a circle: `position.x` goes round it once and `position.y` across it, from -1 to 1. */
export const ribbon = (steps: number) => {
  const g = new THREE.PlaneGeometry(1, 2, steps, 1).translate(0.5, 0, 0);
  return g;
};
