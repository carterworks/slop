import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { rng } from '../core/math';

const SHEET_SIZE = 2048;
type Box = readonly [x: number, y: number, w: number, h: number];

/** Where tools/plants.mjs puts things on the sheet, in pixels from the top left. Everything grows upward in its box. */
const SHEET = {
  fronds: [[0, 0, 512, 1024], [512, 0, 512, 1024]],
  bracken: [1024, 0, 512, 1024],
  slim: [[1536, 0, 170, 1024], [1706, 0, 170, 1024], [1876, 0, 172, 1024]],
  blades: [0, 1, 2, 3, 4, 5].map((i): Box => [i * 86, 1024, 86, 512]),
  thin: [[530, 1090, 22, 420], [588, 1100, 24, 400], [654, 1130, 22, 390], [712, 1130, 18, 380]],
  tufts: [0, 1, 2, 3, 4].map((i): Box => [768 + (i % 2) * 256, 1024 + (i >> 1) * 170, 256, 170]),
  sprigs: [0, 1, 2, 3, 4, 5, 6].map((i): Box => [(i % 4) * 128, 1536 + (i >> 2) * 256, 128, 256]),
  sorrel: [[512, 1536, 170, 200], [682, 1536, 170, 200]],
  petals: { white: [512, 1736, 156, 156], pink: [668, 1736, 156, 156], yellow: [824, 1736, 156, 156] },
  round: [[512, 1892, 156, 156], [668, 1892, 156, 156]],
  nettle: [1024, 1536, 170, 200],
  heather: [[1536, 1024, 256, 512], [1792, 1024, 256, 512]],
} as const satisfies Record<string, unknown>;

export async function plantSheet(): Promise<THREE.DataTexture> {
  const read = async (file: string) => {
    const blob = await (await fetch(`${import.meta.env.BASE_URL}scans/${file}`)).blob();
    const image = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const c = new OffscreenCanvas(SHEET_SIZE, SHEET_SIZE).getContext('2d', { willReadFrequently: true })!;
    c.drawImage(image, 0, 0);
    image.close();
    return new Uint8Array(c.getImageData(0, 0, SHEET_SIZE, SHEET_SIZE).data.buffer);
  };
  const [color, cut] = await Promise.all([read('plants.webp'), read('plants.cut.webp')]);
  for (let i = 0; i < color.length; i += 4) color[i + 3] = cut[i];
  const t = new THREE.DataTexture(color, SHEET_SIZE, SHEET_SIZE);
  t.colorSpace = THREE.SRGBColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.needsUpdate = true;
  return t;
}

interface Ribbon {
  long: number;
  wide: number;
  /** Radians from upright at the foot, and how many more it has bent through by the tip. */
  lean: number;
  bend: number;
  segs: number;
  /** How far the two sides are raised, as a share of the width: a frond is a shallow trough. */
  fold?: number;
  twist?: number;
  /** Swing in the wind at the tip. */
  sway?: number;
  /** Shade at the foot and at the tip. */
  shade?: readonly [number, number];
  tone?: number;
  /** Narrows to this share of its width at the tip. */
  taper?: number;
}

/**
 * A strip of the sheet that grows from the origin and arches over toward +z. The colour carries a tone from 0 to 1 that
 * tells one leaf from the next, then the light that reaches it, then how far it swings.
 */
function ribbon([x, y, w, h]: Box, o: Ribbon): THREE.BufferGeometry {
  const cols = o.fold ? 2 : 1;
  const [pos, nor, uv, col, index]: number[][] = [[], [], [], [], []];
  const [dark, light] = o.shade ?? [0.35, 1];
  let [py, pz] = [0, 0];
  for (let i = 0; i <= o.segs; i++) {
    const k = i / o.segs;
    const a = o.lean + o.bend * k ** 1.35;
    if (i) {
      const mid = o.lean + o.bend * ((i - 0.5) / o.segs) ** 1.35;
      py += (Math.cos(mid) * o.long) / o.segs;
      pz += (Math.sin(mid) * o.long) / o.segs;
    }
    const roll = (o.twist ?? 0) * k;
    const over = new THREE.Vector3(0, Math.sin(a), -Math.cos(a));
    const side = new THREE.Vector3(1, 0, 0).applyAxisAngle(new THREE.Vector3(0, Math.cos(a), Math.sin(a)), roll);
    over.applyAxisAngle(new THREE.Vector3(0, Math.cos(a), Math.sin(a)), roll);
    const wide = o.wide * (1 - (1 - (o.taper ?? 1)) * k ** 1.6);
    for (let c = 0; c <= cols; c++) {
      const s = (c / cols) * 2 - 1;
      const lift = Math.abs(s) * (o.fold ?? 0) * wide;
      pos.push((side.x * s * wide) / 2 + over.x * lift, py + (side.y * s * wide) / 2 + over.y * lift, pz + (side.z * s * wide) / 2 + over.z * lift);
      const n = over.clone().addScaledVector(side, -s * (o.fold ?? 0) * 2).normalize();
      nor.push(n.x, n.y, n.z);
      uv.push((x + 1 + ((s + 1) / 2) * (w - 2)) / SHEET_SIZE, (y + h - 1 - k * (h - 2)) / SHEET_SIZE);
      col.push(o.tone ?? 0.5, dark + (light - dark) * Math.min(1, k * 1.25), (o.sway ?? 0.15) * k * k);
      if (i < o.segs && c < cols) {
        const q = i * (cols + 1) + c;
        index.push(q, q + 1, q + cols + 1, q + 1, q + cols + 2, q + cols + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g.setIndex(index);
}

const place = (g: THREE.BufferGeometry, x: number, y: number, z: number, yaw: number) =>
  g.applyMatrix4(new THREE.Matrix4().makeRotationY(yaw).setPosition(x, y, z));

/** Everything here stands on the origin, about as large as the real thing seen by a rabbit: fern fronds reach a metre. */
export type Detail = 'near' | 'mid' | 'far';
type Shape = (detail: Detail, variant: number) => THREE.BufferGeometry;

const GOLDEN = 2.39996;

const shuttlecock = (boxes: readonly Box[], seed: number, o: { count: number; long: number; ratio: number; lean: number; bend: number; tone?: number; fold?: number }): Shape => (detail, variant) => {
  const r = rng(seed + variant * 17);
  const j = (a: number, b: number) => a + r() * (b - a);
  const count = { near: o.count, mid: Math.ceil(o.count * 0.75), far: Math.ceil(o.count * 0.5) }[detail];
  const parts = Array.from({ length: count }, (_, i) => {
    // Young fronds stand up in the middle, and the oldest hang nearly to the ground.
    const age = (i + 0.5) / count;
    const long = o.long * j(0.8, 1.12) * (0.66 + age * 0.34);
    return place(ribbon(boxes[i % boxes.length], {
      long, wide: long * o.ratio * (detail === 'far' ? 1.25 : 1),
      lean: o.lean * (0.3 + age * 0.9) + j(-0.07, 0.07), bend: o.bend * j(0.75, 1.2) * (0.6 + age * 0.55),
      segs: { near: 8, mid: 4, far: 2 }[detail], fold: detail === 'far' ? 0 : (o.fold ?? 0.16) * j(0.5, 1.4), twist: j(-0.5, 0.5),
      sway: 0.16, shade: [0.22, 1], tone: r(),
    }), 0, 0, 0, i * GOLDEN + j(-0.3, 0.3));
  });
  return mergeGeometries(parts);
};

export const fern = shuttlecock(SHEET.fronds, 3, { count: 11, long: 1.05, ratio: 0.42, lean: 0.62, bend: 1.15 });
export const bracken = shuttlecock([SHEET.bracken], 5, { count: 8, long: 1.3, ratio: 0.5, lean: 0.5, bend: 1.45, fold: 0.1 });
export const hardFern = shuttlecock(SHEET.slim, 7, { count: 15, long: 0.62, ratio: 0.17, lean: 0.85, bend: 0.95, fold: 0.12 });

const TUFT = 0.24;
export const grass: Shape = (detail, variant) => {
  const r = rng(71 + variant * 29);
  const j = (a: number, b: number) => a + r() * (b - a);
  if (detail !== 'near') return mergeGeometries(Array.from({ length: detail === 'mid' ? 3 : 2 }, (_, i) => {
    const wide = j(0.62, 0.8) * (detail === 'far' ? 1.35 : 1);
    return place(ribbon(SHEET.tufts[(i * 2 + variant) % 5], { long: j(0.4, 0.62), wide, lean: j(0, 0.2), bend: 0.35, segs: 2, sway: 0.1, shade: [0.3, 1], tone: r() }), j(-0.1, 0.1), 0, j(-0.1, 0.1), i * 1.6 + r());
  }));
  const parts: THREE.BufferGeometry[] = [];
  const BLADES = 36;
  for (let i = 0; i < BLADES; i++) {
    const out = Math.sqrt((i + 0.5) / BLADES);
    const a = i * GOLDEN;
    const old = r() < 0.22;
    const long = j(0.2, 0.62) * (1.1 - out * 0.35);
    // One leaf in five is a scanned blade with its own outline, among many too thin for that to show.
    const whole = r() < 0.2;
    parts.push(place(ribbon(whole ? SHEET.blades[old ? 3 : Math.floor(r() * 6)] : SHEET.thin[old ? 2 : i % 2 ? 0 : 3], {
      long, wide: whole ? long * 0.13 : j(0.007, 0.0135), taper: whole ? 1 : 0.08, lean: out * j(0.05, 0.45), bend: j(0.25, 1.5) * (old ? 1.35 : 1), segs: 4, twist: j(-0.7, 0.7), sway: 0.11,
      shade: [0.18, 1], tone: old ? 1 : r() * 0.8,
    }), Math.sin(a) * out * TUFT, 0, Math.cos(a) * out * TUFT, a + j(-0.8, 0.8)));
  }
  return mergeGeometries(parts);
};

/** Leaves held out flat at the end of thin stalks, and a flower or two above them. */
const leafy = (seed: number, leaves: readonly Box[], o: { count: number; spread: number; tall: number; size: number; petals?: Box; blooms?: number }): Shape => (detail, variant) => {
  const r = rng(seed + variant * 13);
  const j = (a: number, b: number) => a + r() * (b - a);
  const parts: THREE.BufferGeometry[] = [];
  const near = detail === 'near';
  const top = (box: Box, x: number, z: number, y: number, size: number, tone: number, tilt: number) =>
    parts.push(place(ribbon(box, { long: size, wide: size, lean: 1.5 - tilt, bend: 0.5 + tilt, segs: near ? 3 : 1, fold: near ? 0.12 : 0, sway: 0.05, shade: [0.7, 1], tone }), x, y, z, r() * 6.28));
  const stalk = (x: number, z: number, y: number) => {
    if (near) parts.push(place(ribbon(SHEET.thin[1], { long: y * 1.04, wide: 0.007, lean: Math.min(0.5, Math.hypot(x, z) * 0.9), bend: 0, segs: 1, sway: 0.03, shade: [0.2, 0.7], tone: 0.4 }), x * 0.8, 0, z * 0.8, Math.atan2(x, z)));
  };
  for (let i = 0; i < o.count; i++) {
    const out = Math.sqrt((i + 0.5) / o.count);
    const [x, z] = [Math.sin(i * GOLDEN) * out * o.spread, Math.cos(i * GOLDEN) * out * o.spread];
    const y = o.tall * j(0.45, 1) * (1.1 - out * 0.5);
    top(leaves[i % leaves.length], x, z, y, o.size * j(0.7, 1.2), r() * 0.8, j(0, 0.35));
    if (i % 2) stalk(x, z, y);
  }
  for (let i = 0; i < (o.blooms ?? 0); i++) {
    const a = j(0, 6.28);
    const out = o.spread * j(0.1, 0.9);
    const y = o.tall * j(1.15, 1.7);
    top(o.petals!, Math.sin(a) * out, Math.cos(a) * out, y, o.size * j(0.5, 0.7), 0.5, j(0.1, 0.8));
    stalk(Math.sin(a) * out, Math.cos(a) * out, y);
  }
  return mergeGeometries(parts);
};

export const sorrel = leafy(11, SHEET.sorrel, { count: 26, spread: 0.34, tall: 0.15, size: 0.105, petals: SHEET.petals.white, blooms: 3 });
export const celandine = leafy(13, SHEET.round, { count: 22, spread: 0.3, tall: 0.14, size: 0.12, petals: SHEET.petals.yellow, blooms: 2 });
export const blossom = leafy(17, SHEET.round, { count: 12, spread: 0.32, tall: 0.3, size: 0.16, petals: SHEET.petals.pink, blooms: 14 });

export const nettle: Shape = (detail, variant) => {
  const r = rng(19 + variant * 7);
  const j = (a: number, b: number) => a + r() * (b - a);
  const parts: THREE.BufferGeometry[] = [];
  for (let s = 0; s < 6; s++) {
    const tall = j(0.4, 0.85);
    const [x, z] = [j(-0.25, 0.25), j(-0.25, 0.25)];
    if (detail === 'near') parts.push(place(ribbon(SHEET.thin[1], { long: tall, wide: 0.012, lean: 0, bend: 0, segs: 2, sway: 0.12, tone: 0.5 }), x, 0, z, r() * 3));
    const pairs = detail === 'near' ? 7 : 4;
    for (let i = 1; i <= pairs; i++) for (const e of [0, Math.PI]) {
      const k = i / pairs;
      const size = 0.17 * (1.1 - k * 0.62);
      parts.push(place(ribbon(SHEET.nettle, { long: size, wide: size * 0.85, lean: 1.1 - k * 0.4, bend: 1, segs: detail === 'near' ? 2 : 1, sway: 0.03 + k * 0.1, shade: [0.3 + k * 0.4, 0.5 + k * 0.5], tone: r() * 0.7 }), x, tall * k, z, e + i * 1.57 + s));
    }
  }
  return mergeGeometries(parts);
};

export const heather: Shape = (detail, variant) => {
  const r = rng(23 + variant * 7);
  const j = (a: number, b: number) => a + r() * (b - a);
  const n = { near: 13, mid: 7, far: 4 }[detail];
  return mergeGeometries(Array.from({ length: n }, (_, i) => {
    const out = Math.sqrt((i + 0.5) / n);
    const long = j(0.36, 0.56);
    return place(ribbon(SHEET.heather[i % 3 === variant ? 1 : 0], { long, wide: long * j(0.55, 0.75), lean: out * 0.75, bend: 0.25, segs: detail === 'near' ? 3 : 1, twist: j(-0.4, 0.4), sway: 0.07, shade: [0.15, 1], tone: r() }),
      Math.sin(i * GOLDEN) * out * 0.2, 0, Math.cos(i * GOLDEN) * out * 0.2, i * GOLDEN + j(-0.5, 0.5));
  }));
};

export const reed: Shape = (detail, variant) => {
  const r = rng(31 + variant * 7);
  const j = (a: number, b: number) => a + r() * (b - a);
  const n = { near: 34, mid: 14, far: 8 }[detail];
  return mergeGeometries(Array.from({ length: n }, (_, i) => {
    const out = Math.sqrt((i + 0.5) / n);
    const old = r() < 0.4;
    return place(ribbon(old ? SHEET.thin[2] : SHEET.thin[i % 2], { long: j(0.8, 1.6), wide: { near: 0.017, mid: 0.042, far: 0.075 }[detail], taper: detail === 'near' ? 0.6 : 0.9, lean: out * 0.16, bend: j(0.05, 0.55), segs: detail === 'near' ? 5 : 2, sway: 0.24, shade: [0.2, 1], tone: old ? 1 : r() }),
      Math.sin(i * GOLDEN) * out * 0.3, 0, Math.cos(i * GOLDEN) * out * 0.3, i * GOLDEN + j(-0.6, 0.6));
  }));
};

const sprig = (r: () => number, i: number, lean: number) => {
  const long = 0.055 + r() * 0.045;
  return ribbon(SHEET.sprigs[i % 7], { long, wide: long * 0.6, lean, bend: 0.1 + r() * 0.5, segs: 2, sway: 0.004, shade: [0.55, 1], tone: 0.45 + r() * 0.55 });
};

/** A tuft of moss for the top of a stone or a log. */
export const sprigs: Shape = (_detail, variant) => {
  const r = rng(37 + variant * 7);
  const n = 34;
  return mergeGeometries(Array.from({ length: n }, (_, i) => {
    const out = Math.sqrt((i + 0.5) / n);
    return place(sprig(r, i, out * 0.8), Math.sin(i * GOLDEN) * out * 0.15, -0.015, Math.cos(i * GOLDEN) * out * 0.15, i * GOLDEN + r() * 2 - 1);
  }));
};

/** The mounds of one moss cushion: x, z, radius and height. */
export const MOUNDS = [[0, 0, 0.55, 0.2], [0.5, 0.2, 0.36, 0.13], [-0.3, 0.46, 0.4, 0.15]] as const;

/** Sprigs standing all over a cushion and thickest round its foot, so that it has a soft edge. */
export const pelt: Shape = (_detail, variant) => {
  const r = rng(41 + variant * 7);
  const parts: THREE.BufferGeometry[] = [];
  MOUNDS.forEach(([x, z, wide, tall], q) => {
    const n = Math.round(wide * 330);
    for (let i = 0; i < n; i++) {
      const out = Math.sqrt((i + 0.5) / n) * 1.18;
      const a = i * GOLDEN;
      const [px, pz] = [x + Math.sin(a) * out * wide, z + Math.cos(a) * out * wide];
      const y = tall * Math.sqrt(Math.max(0, 1 - out * out));
      if (MOUNDS.some(([mx, mz, mw, mt], m) => m !== q && mt * Math.sqrt(Math.max(0, 1 - ((px - mx) ** 2 + (pz - mz) ** 2) / mw ** 2)) > y)) continue;
      parts.push(place(sprig(r, i, Math.min(1, out ** 3) * 0.9), px, y - 0.02 + (out > 1 ? 0.045 : 0), pz, a + r() - 0.5));
    }
  });
  return mergeGeometries(parts);
};
