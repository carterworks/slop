import * as THREE from 'three';
import { noise2, rng, smooth } from '../core/math';
import { TREE_SIZE } from '../world/forest';
import { BOUGH } from './boughs';

type Vec = THREE.Vector3;
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
const flat = (a: number, y = 0) => V(Math.sin(a), y, Math.cos(a));

/** 0 is for under your paws, 1 for the wood around you, 2 for what the mist half hides. */
export type Detail = 0 | 1 | 2;

export interface Model {
  bark: THREE.BufferGeometry;
  leaf: THREE.BufferGeometry;
}

class Skin {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly uv: number[] = [];
  readonly col: number[] = [];
  readonly index: number[] = [];

  get count() { return this.pos.length / 3; }

  vertex(p: Vec, n: Vec, u: number, v: number, c: readonly [number, number, number]) {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(...(n.lengthSq() > 0.01 ? n : UP).toArray());
    this.uv.push(u, v);
    this.col.push(...c);
  }

  /** Joins the last `rows` rows of `across` vertices each. */
  weave(from: number, rows: number, across: number) {
    for (let i = 0; i < rows - 1; i++)
      for (let k = 0; k < across - 1; k++) {
        const a = from + i * across + k;
        this.index.push(a, a + 1, a + across, a + 1, a + across + 1, a + across);
      }
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.index);
    return g;
  }
}

/** Metres of bark that one tile of the scan covers. */
const TILE = 2;

interface Trunk {
  height: number;
  /** Radius at a height, before roots and lumps. */
  radius: (y: number) => number;
  lean: (y: number) => Vec;
  roots: { a: number; size: number; reach: number }[];
  flare: number;
  seed: number;
  /** Where it broke off, if it did. */
  broken?: boolean;
  burls: { a: number; y: number; size: number }[];
  sway: number;
}

const angleGap = (a: number, b: number) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

function thickness(t: Trunk, a: number, y: number) {
  const r = t.radius(y);
  let k = 1 + 0.045 * noise2(Math.sin(a) * 2.2 + 7, y * 0.16 + Math.cos(a) * 2.2, t.seed) + 0.035 * noise2(Math.sin(a) * 5, y * 0.35 + Math.cos(a) * 5, t.seed + 1);
  const low = Math.max(0, 1 - y / t.flare);
  for (const q of t.roots) {
    const w = 0.17 + 0.13 * low;
    k += q.size * low ** 2.3 * Math.exp(-((angleGap(a, q.a) / w) ** 2));
    // The fluting of a root runs on up the trunk long after the root itself has gone.
    k += 0.05 * q.size * Math.exp(-((angleGap(a, q.a + Math.sin(y * 0.2) * 0.3) / 0.22) ** 2)) * Math.max(0, 1 - y / (t.flare * 5));
  }
  let out = r * k;
  for (const b of t.burls) out += b.size * Math.exp(-(((angleGap(a, b.a) * r) / b.size / 1.1) ** 2) - ((y - b.y) / b.size / 1.25) ** 2);
  return out;
}

/** The colour's red is how squeezed the bark would be round here, green the moss, and blue the sway. */
function trunk(s: Skin, t: Trunk, detail: Detail) {
  const sides = [36, 12, 6][detail];
  const around = 2 ** Math.round(Math.log2((2 * Math.PI * t.radius(2)) / TILE));
  const ys: number[] = [];
  const top = t.height;
  if (detail === 0) {
    for (let y = -1; y < t.flare * 1.4; y += 0.27) ys.push(y);
    for (let y = t.flare * 1.4; y < top; y += 0.8 + y * 0.05) ys.push(y);
  } else if (detail === 1) ys.push(-1, 0, 0.35, 0.9, 1.7, 2.8, 4.5, 7, 10, 14, 19, 25, 31, 37);
  else ys.push(-1, 0, 0.9, 2.6, 6, 14, 26);
  while (ys[ys.length - 1] > top - 0.4) ys.pop();
  ys.push(top);
  const from = s.count;
  const p = V(0, 0, 0);
  const n = V(0, 0, 0);
  const at = (a: number, y: number, out: Vec) => {
    const jag = t.broken ? (Math.abs(noise2(Math.sin(a) * 2.6 + 3, Math.cos(a) * 2.6, t.seed)) * 3.4 - 0.4) * smooth(top - 2.5, top, y) : 0;
    const r = thickness(t, a, y);
    return out.set(Math.sin(a) * r, y + jag, Math.cos(a) * r).add(t.lean(y));
  };
  const q = V(0, 0, 0);
  const w = V(0, 0, 0);
  for (const y of ys) {
    for (let i = 0; i <= sides; i++) {
      const a = ((i % sides) / sides) * Math.PI * 2;
      at(a, y, p);
      at(a + 0.05, y, q).sub(at(a - 0.05, y, n));
      at(a, y + 0.06, w).sub(at(a, y - 0.06, n));
      n.crossVectors(w, q).normalize().negate();
      if (n.x * Math.sin(a) + n.z * Math.cos(a) < 0) n.negate();
      const squeeze = Math.min(1, (2 * Math.PI * t.radius(y)) / (TILE * around));
      s.vertex(p, n, (i / sides) * around, y / TILE, [squeeze, 1 - 0.75 * smooth(1, t.flare * 4.5, y), t.sway * (Math.max(0, y) / top) ** 2]);
    }
  }
  s.weave(from, ys.length, sides + 1);
}

/** A limb through `points`. `clasp` makes it follow the ground instead of the sky, as a root does. */
function limb(s: Skin, points: Vec[], radii: number[], sides: number, sway: number[], moss: number, clasp = false) {
  const from = s.count;
  let side = V(0, 0, 0);
  let along = 0;
  points.forEach((p, i) => {
    const d = points[Math.min(points.length - 1, i + 1)].clone().sub(points[Math.max(0, i - 1)]).normalize();
    if (!i) side = V(0.3, 0.2, 1).cross(d).normalize();
    side.addScaledVector(d, -side.dot(d)).normalize();
    const up = d.clone().cross(side);
    if (i) along += p.distanceTo(points[i - 1]);
    for (let k = 0; k <= sides; k++) {
      const a = (k / sides) * Math.PI * 2;
      const n = side.clone().multiplyScalar(Math.cos(a)).addScaledVector(up, Math.sin(a));
      // The bark is mirrored halfway round, so a limb has no seam however thin it grows.
      const u = (Math.abs(k / sides - 0.5) * 2 * Math.PI * Math.max(radii[i], 0.05)) / TILE;
      s.vertex(p.clone().addScaledVector(n, radii[i]), n, u, along / TILE + points[0].y, [1, moss, clasp ? -smooth(0, 0.35, i / (points.length - 1)) : sway[i]]);
    }
  });
  s.weave(from, points.length, sides + 1);
}

function roots(s: Skin, t: Trunk, r: () => number, detail: Detail) {
  if (detail === 2) return;
  const base = t.radius(0.5);
  for (const q of t.roots) {
    const run = (a: number, from: number, reach: number, fat: number, forks: number) => {
      const pts: Vec[] = [];
      const radii: number[] = [];
      const steps = detail ? 4 : 10;
      const bend = (r() - 0.5) * 1.1;
      const wild = r() * 9;
      for (let i = 0; i <= steps; i++) {
        const k = i / steps;
        const d = from + reach * k;
        const turn = a + bend * k * k + 0.16 * Math.sin(k * 7 + wild) * k;
        const rad = fat * (1 - k) ** 0.8 + 0.03;
        pts.push(flat(turn).multiplyScalar(d).setY(fat * 0.9 * Math.exp(-k * 4.5) + rad * 0.25 - 0.32 * smooth(0.6, 1, k) + 0.05 * Math.sin(k * 11 + wild) * (1 - k)));
        radii.push(rad);
      }
      limb(s, pts, radii, detail ? 4 : 8, [], 1, true);
      if (forks) run(a + bend * 0.2 + (bend > 0 ? -0.24 : 0.24), from + reach * 0.3, reach * 0.65, fat * 0.55, 0);
    };
    run(q.a, base * (0.8 + q.size * 0.4), q.reach, base * 0.22 * (0.6 + q.size * 0.6), detail ? 0 : 1);
  }
}

interface Sheet {
  cell: number;
  /** The line down the middle, from the foot out. */
  spine: Vec[];
  width: number;
  /** Which way the sheet lies: across the spine. */
  side: Vec;
  /** How far its edges fall below the spine, as a share of its half width. */
  arch: number;
  across: 2 | 3;
  light: [number, number];
  sway: [number, number];
  /** Part of the cell that is used, across and along. */
  u?: [number, number];
  v?: [number, number];
}

function sheet(s: Skin, o: Sheet) {
  const from = s.count;
  const last = o.spine.length - 1;
  const [u0, u1] = o.u ?? [0, 1];
  const [v0, v1] = o.v ?? [0, 0.97];
  const n = V(0, 0, 0);
  o.spine.forEach((p, i) => {
    const k = i / last;
    const d = o.spine[Math.min(last, i + 1)].clone().sub(o.spine[Math.max(0, i - 1)]).normalize();
    const side = o.side.clone().addScaledVector(d, -o.side.dot(d)).normalize();
    const down = side.clone().cross(d);
    if (down.y > 0) down.negate();
    for (let j = 0; j < o.across; j++) {
      const x = (j / (o.across - 1)) * 2 - 1;
      const q = p.clone().addScaledVector(side, (x * o.width) / 2).addScaledVector(down, Math.abs(x) * o.arch * o.width * 0.5);
      n.copy(down).negate().addScaledVector(side, x * o.arch).normalize();
      s.vertex(q, n, u0 + ((x + 1) / 2) * (u1 - u0), v0 + k * (v1 - v0), [
        o.cell / 8, o.light[0] + (o.light[1] - o.light[0]) * Math.min(1, k * (0.75 + 0.25 * Math.abs(x)) + 0.1 * Math.abs(x)), o.sway[0] + (o.sway[1] - o.sway[0]) * k * k,
      ]);
    }
  });
  s.weave(from, o.spine.length, o.across);
}

/** What hangs under a bough or a branch: an upright strip whose cell runs along `spine` or across it. */
function drape(s: Skin, cell: number, spine: Vec[], drop: number, light: number, sway: [number, number], turned: boolean, out: Vec) {
  const from = s.count;
  const last = spine.length - 1;
  spine.forEach((p, i) => {
    const k = i / last;
    for (const h of [0, 1]) {
      const q = p.clone();
      q.y -= h * drop;
      q.addScaledVector(out, h * drop * 0.12);
      s.vertex(q, out, turned ? h * 0.96 : k, turned ? k * 0.97 : h * 0.97, [cell / 8, light * (0.7 + 0.3 * h), sway[0] + (sway[1] - sway[0]) * k + h * drop * 0.035]);
    }
  });
  s.weave(from, spine.length, 2);
}

/** Turns normals away from the heart of the crown, so that it lights as one soft body and not as many sheets. */
function puff(s: Skin, y: number, up: number, amount: number, from = 0) {
  const v = V(0, 0, 0);
  const w = V(0, 0, 0);
  for (let i = from; i < s.count; i++) {
    v.set(s.pos[i * 3], (s.pos[i * 3 + 1] - y) * up + 0.01, s.pos[i * 3 + 2]).normalize();
    w.set(s.nor[i * 3], s.nor[i * 3 + 1], s.nor[i * 3 + 2]);
    if (w.dot(v) < 0 && w.y < 0.3) w.negate();
    w.lerp(v, amount);
    if (w.lengthSq() < 0.01) w.copy(v);
    w.normalize();
    s.nor[i * 3] = w.x; s.nor[i * 3 + 1] = w.y; s.nor[i * 3 + 2] = w.z;
  }
}

function spread(r: () => number, n: number, size: number, reach: number) {
  const turn = r() * 6.28;
  return Array.from({ length: n }, (_, i) => ({ a: turn + ((i + (r() - 0.5) * 0.6) / n) * Math.PI * 2, size: size * (0.6 + r() * 0.7), reach: reach * (0.6 + r() * 0.8) }));
}

/** Beards of lichen caught along a branch. */
function beards(leaf: Skin, r: () => number, a: Vec, b: Vec, n: number, long: number, sway: number) {
  const d = b.clone().sub(a);
  for (let i = 0; i < n; i++) {
    const w = 0.3 + r() * 0.45;
    const k = r() * 0.8 + 0.1;
    const turn = V(d.x, 0, d.z).normalize().applyAxisAngle(UP, (r() - 0.5) * 1.1).multiplyScalar(w / 2);
    const p = a.clone().addScaledVector(d, k).add(V(0, 0.03, 0));
    drape(leaf, BOUGH.beard, [p.clone().sub(turn).setY(p.y - (d.y * w) / 4 / d.length()), p.clone().add(turn).setY(p.y + (d.y * w) / 4 / d.length())], long * (0.5 + r()), 0.85, [sway, sway], false, V(-turn.z, 0, turn.x).normalize());
  }
}

interface Conifer {
  seed: number;
  height: number;
  /** Height of the lowest living bough. */
  skirt: number;
  reach: number;
  boughs: number;
  young: boolean;
  /** Share of the crown that wind or age has taken. */
  bare: number;
  deadTop?: boolean;
  trunk: (r: () => number) => Trunk;
}

function conifer(o: Conifer, detail: Detail): Model {
  const r = rng(o.seed);
  const bark = new Skin();
  const leaf = new Skin();
  const t = o.trunk(r);
  trunk(bark, t, detail);
  roots(bark, t, rng(o.seed + 5), detail);
  const lop = r() * 6.28;
  const crown = o.height - o.skirt;
  for (let i = 0; i < o.boughs; i++) {
    // Draw every number first, so that all details of one tree lose and keep the same boughs.
    const [q0, q1, q2, q3, q4, q5, q6] = [r(), r(), r(), r(), r(), r(), r()];
    const k = Math.min(0.995, (i + q0 * 0.9) / o.boughs);
    const y = o.skirt + crown * k ** 0.9;
    const a = i * 2.39996 + q1 * 0.9;
    const thin = noise2(Math.sin(a) * 1.3 + o.seed, y * 0.22 + Math.cos(a) * 1.3, 77);
    if (thin < -0.62 + o.bare && k < 0.93) continue;
    const swell = Math.min(1, 0.55 + k * 4) * (1 - k) ** 0.78;
    const len = (o.reach * swell + 0.5 + (o.young ? 0 : 0.35)) * (0.7 + q2 * 0.45) * (1 + 0.2 * Math.cos(a - lop) + thin * 0.35);
    const base = t.lean(y);
    if (detail === 2 && i % 2 && k < 0.9) continue;
    const grow = detail === 2 ? 1.22 : 1;
    const dir = flat(a);
    const side = flat(a + Math.PI / 2, (q3 - 0.5) * 0.5);
    // Old boughs leave level and sag under their own weight, then lift again at the tip; the leader's reach for light.
    const rise = -0.12 + k * k * 1.0 + (q4 - 0.5) * 0.22;
    const sag = (o.young ? 0.3 : 0.62) * (1 - k * 0.7);
    const lift = (o.young ? 0.12 : 0.27) * (1 - k * 0.5);
    const on = (x: number) => dir.clone().multiplyScalar(len * x * (1 - 0.12 * x * sag)).add(base).setY(y + len * (rise * x - sag * x * x + lift * x ** 3.2));
    const rows = [5, 3, 3][detail];
    const spine = Array.from({ length: rows }, (_, j) => on(j / (rows - 1)));
    const shade = 0.42 + 0.58 * k ** 0.7;
    const bend = 0.06 + len * 0.035;
    const still = t.sway * (y / o.height) ** 2;
    const width = Math.min(len * (o.young ? 0.6 : 0.6), 3.8) * grow * (0.85 + q5 * 0.35);
    const cell = o.young ? BOUGH.young : q6 < 0.55 ? BOUGH.fir : BOUGH.thinFir;
    const flip = q5 < 0.5;
    sheet(leaf, { cell, spine, width, side, arch: 0.32 + (1 - k) * 0.32, across: 3, light: [0.12 * shade, shade], sway: [still, still + bend], u: flip ? [1, 0] : [0, 1] });
    // Sprays leave the bough at every slant and hang below it, so that from no side is it ever a flat thing.
    const sprays = len < 1.3 ? 0 : [o.young ? 4 : 6, 2, i % 3 ? 0 : 1][detail];
    for (let j = 0; j < sprays; j++) {
      const w = rng(o.seed * 31 + i * 13 + j);
      const x = 0.2 + (0.62 * (j + w() * 0.8)) / sprays;
      const hand = j % 2 ? 1 : -1;
      const foot = on(x);
      const long = Math.min(2.7, len * (0.3 + w() * 0.2)) * (detail ? 1.35 : 1);
      const way = flat(a + hand * (0.45 + w() * 0.75));
      const fall = 0.25 + w() * (o.young ? 0.35 : 0.75);
      const out = (q: number) => foot.clone().addScaledVector(way, long * q * (1 - 0.35 * q * fall)).add(V(0, long * (0.1 * q - fall * q * q), 0));
      const bent = still + bend * x * x;
      sheet(leaf, { cell: w() < 0.6 ? BOUGH.young : BOUGH.thinFir, spine: detail ? [out(0), out(1)] : [out(0), out(0.4), out(0.75), out(1)], width: long * 0.62, side: flat(a + hand * 0.8 + 1.57, (w() - 0.5) * 1.6), arch: 0.25 + w() * 0.3, across: detail ? 2 : 3, light: [shade * (0.1 + 0.35 * x), shade * (0.45 + 0.4 * x)], sway: [bent, bent + long * 0.06], u: w() < 0.5 ? [0, 1] : [1, 0] });
    }
    if (detail < 2 && len > 1.5 && k < 0.85) {
      const steps = detail ? 2 : 3;
      const fat = 0.028 + len * 0.011;
      limb(bark, Array.from({ length: steps + 1 }, (_, j) => on((j / steps) * 0.8).add(V(0, -0.02, 0))), Array.from({ length: steps + 1 }, (_, j) => fat * (1 - (j / steps) * 0.75)), detail ? 3 : 4, Array.from({ length: steps + 1 }, (_, j) => still + bend * ((j / steps) * 0.8) ** 2), 0.55);
    }
    if (!o.young && detail < 2 && q4 < 0.35 && k < 0.6) beards(leaf, rng(o.seed * 99 + i), on(0.1), on(0.65), detail ? 1 : 2, 1.6, still + bend * 0.2);
  }
  puff(leaf, o.skirt + crown * 0.22, 0.5, 0.6);

  // Below the living crown stand the bones of boughs that the shade has killed.
  const bones = rng(o.seed + 9);
  const from = leaf.count;
  for (let i = 0; i < (o.young ? 7 : 26); i++) {
    const [b0, b1, b2, b3, b4] = [bones(), bones(), bones(), bones(), bones()];
    const y = o.young ? 0.6 + b0 * 2.4 : 3.4 + b0 * (o.skirt + 3 - 3.4);
    const a = b1 * 6.28;
    const far = b2 ** 1.6 * (o.young ? 1.1 : 3.6) + 0.35;
    const rad = t.radius(y);
    if (detail === 2 && (o.young || i % 3)) continue;
    const root = flat(a).multiplyScalar(rad * 0.7).setY(y).add(t.lean(y));
    const on = (x: number) => root.clone().addScaledVector(flat(a + x * (b3 - 0.5) * 0.7), rad * 0.3 * Math.min(1, x * 4) + far * x).add(V(0, far * (0.12 * x - (0.2 + b4 * 0.35) * x * x), 0));
    const fat = Math.min(rad * 0.22, 0.035 + far * 0.022);
    if (detail < 2) limb(bark, [on(0), on(0.33), on(0.66), on(1)], [fat * 1.6, fat, fat * 0.65, fat * 0.22], detail ? 3 : 5, [0, 0, 0.02, 0.04], 0.6);
    if (far > 1) {
      sheet(leaf, { cell: BOUGH.dead, spine: detail ? [on(0.05), on(1.1)] : [on(0.05), on(0.5), on(1.15)], width: far * 0.62, side: flat(a + 1.57, (b3 - 0.5) * 1.4), arch: 0.15, across: 2, light: [0.6, 0.85], sway: [0, 0.05] });
      if (!o.young && detail < 2) beards(leaf, rng(o.seed * 77 + i), on(0.1), on(0.95), detail ? 1 : 3, 1.2, 0.02);
    }
  }
  if (o.deadTop && detail < 2) for (let i = 0; i < 7; i++) {
    const y = o.height - 0.6 - i * 0.75;
    const root = t.lean(y).setY(y);
    const end = root.clone().addScaledVector(flat(i * 2.4 + 1), 0.7 + i * 0.25).add(V(0, 0.5, 0));
    limb(bark, [root, root.clone().lerp(end, 0.5).add(V(0, -0.1, 0)), end], [0.06, 0.04, 0.012], detail ? 3 : 5, [t.sway, t.sway, t.sway], 0.2);
  }
  puff(leaf, o.skirt * 0.5, 0.2, 0.5, from);
  return { bark: bark.geometry(), leaf: leaf.geometry() };
}

function burls(r: () => number, n: number, size: number, top: number) {
  return Array.from({ length: n }, () => ({ a: r() * 6.28, y: 1 + r() ** 1.3 * top, size: size * (0.5 + r() * 0.8) }));
}

const wavering = (seed: number, much: number, top: number) => (y: number) => {
  const k = Math.max(0, y) / top;
  return V(noise2(k * 2.6, 1.5, seed) * much * k, 0, noise2(k * 2.6, 9.5, seed) * much * k);
};

const giant = (seed: number, skirt: number, bare: number, deadTop: boolean) => (detail: Detail) => {
  const height = TREE_SIZE[0].height;
  return conifer({
    seed, height, skirt, reach: 6.4, boughs: 118, young: false, bare, deadTop,
    trunk: (r) => ({
      height, seed, flare: 3.3, sway: 0.28, lean: wavering(seed, 1.5, height), roots: spread(r, 6, 1.0, 3), burls: burls(r, 5, 0.42, 9),
      radius: (y) => Math.max(0.03, 1.3 * (1 - Math.max(0, y) / height) ** 0.82 + 0.1 * Math.exp(-Math.max(0, y) / 1.4)),
    }),
  }, detail);
};

const spruce = (seed: number, reach: number, bare: number) => (detail: Detail) => {
  const height = TREE_SIZE[2].height;
  return conifer({
    seed, height, skirt: 1.1, reach, boughs: 104, young: true, bare,
    trunk: (r) => ({
      height, seed, flare: 0.9, sway: 0.3, lean: wavering(seed, 0.5, height), roots: spread(r, 5, 0.5, 0.8), burls: [],
      radius: (y) => Math.max(0.012, 0.31 * (1 - Math.max(0, y) / height) ** 0.9 + 0.04 * Math.exp(-Math.max(0, y) * 2)),
    }),
  }, detail);
};

/** A broad old tree of the wet west: a short bole, then limbs that wander wherever there was light. */
const oak = (seed: number) => (detail: Detail): Model => {
  const r = rng(seed);
  const bark = new Skin();
  const leaf = new Skin();
  const fork = 5.6 + r() * 1.2;
  const t: Trunk = {
    height: fork + 2.2, seed, flare: 2.6, sway: 0.02, lean: wavering(seed, 1.1, fork + 2), roots: spread(r, 7, 0.95, 2.6), burls: burls(r, 7, 0.4, 4.4),
    radius: (y) => 0.86 + 0.1 * Math.exp(-Math.max(0, y) / 1.2) + 0.12 * smooth(fork - 2, fork, y) - 0.8 * smooth(fork, fork + 2.2, y),
  };
  trunk(bark, t, detail);
  roots(bark, t, rng(seed + 5), detail);
  const heart = V(0, 14, 0);

  const wander = (at: Vec, dir: Vec, len: number, steps: number, wild: number, lift: number) => {
    const pts = [at.clone()];
    const d = dir.clone().normalize();
    const p = at.clone();
    for (let i = 0; i < steps; i++) {
      d.add(V((r() - 0.5) * wild, (r() - 0.5) * wild + lift, (r() - 0.5) * wild)).normalize();
      p.addScaledVector(d, len / steps);
      pts.push(p.clone());
    }
    return pts;
  };
  const along = (pts: Vec[], k: number) => {
    const f = Math.min(pts.length - 1.001, k * (pts.length - 1));
    const i = Math.floor(f);
    return { p: pts[i].clone().lerp(pts[i + 1], f - i), d: pts[i + 1].clone().sub(pts[i]).normalize() };
  };
  const swayAt = (p: Vec) => 0.02 + Math.min(0.5, 0.0035 * p.distanceTo(V(0, fork, 0)) ** 1.8);
  const draw = (pts: Vec[], r0: number, r1: number, sides: number, skip: number, moss: number) => {
    const few = pts.filter((_, i) => i % skip === 0 || i === pts.length - 1);
    limb(bark, few, few.map((_, i) => (r0 + (r1 - r0) * (i / (few.length - 1)) ** 0.8) * (1 + 0.1 * Math.sin(i * 2.3 + seed))), sides, few.map(swayAt), moss);
  };
  let count = 0;
  const cluster = (p: Vec, d: Vec, len: number) => {
    const [c0, c1, c2, c3] = [r(), r(), r(), r()];
    count++;
    if (detail === 2 && count % 2) return;
    const size = len * (detail === 2 ? 1.4 : 1);
    const dir = d.clone().add(V((c0 - 0.5) * 1.1, (c1 - 0.55) * 0.7, (c2 - 0.5) * 1.1)).normalize();
    const rows = [4, 3, 2][detail];
    const spine = Array.from({ length: rows }, (_, i) => { const k = i / (rows - 1); return p.clone().addScaledVector(dir, size * k).add(V(0, -0.32 * size * k * k, 0)); });
    const side = dir.clone().cross(UP).normalize().applyAxisAngle(dir, (c3 - 0.5) * 1.5);
    const out = spine[rows - 1].clone().sub(heart).divide(V(9, 9.5, 9)).length();
    const light = 0.3 + 0.7 * smooth(0.35, 1.05, out + (spine[rows - 1].y - heart.y) * 0.02);
    const sway = swayAt(p);
    sheet(leaf, { cell: c3 < 0.5 ? BOUGH.leafy : BOUGH.spray, spine, width: size * 0.62, side, arch: 0.3, across: detail === 2 ? 2 : 3, light: [light * 0.45, light], sway: [sway, sway + 0.14], u: c0 < 0.5 ? [0, 1] : [1, 0], v: [0, 0.9] });
  };

  const limbs = 7;
  const turn = r() * 6.28;
  for (let i = 0; i < limbs; i++) {
    const a = turn + ((i + (r() - 0.5) * 0.7) / limbs) * 6.28;
    const steep = i % 3 === 0 ? 1.5 : 0.35 + r() * 0.5;
    const root = t.lean(fork).setY(fork - 1.1 + (i % 3) * 0.7).addScaledVector(flat(a), 0.35);
    const len = 8.4 + r() * 2.6 + steep * 1.6;
    const main = wander(root, flat(a, steep), len, 10, 0.75, steep > 1 ? 0.03 : 0.07);
    draw(main, 0.46 - (i % 3) * 0.04, 0.09, [10, 6, 4][detail], [1, 2, 3][detail], 0.85);
    if (detail < 2) beards(leaf, rng(seed * 99 + i), main[2], main[6], detail ? 2 : 4, 1.7, 0.05);
    for (let b = 0; b < 6; b++) {
      const { p, d } = along(main, 0.3 + (b / 6) * 0.68);
      const off = V(r() - 0.5, r() * 0.55 - 0.08, r() - 0.5).normalize().multiplyScalar(1.15);
      const reach = (3.7 - b * 0.28) * (0.75 + r() * 0.5);
      const twig = wander(p, d.clone().add(off), reach, 5, 0.8, 0.05);
      if (detail < 2) draw(twig, 0.13 - b * 0.012, 0.022, detail ? 3 : 5, detail ? 2 : 1, 0.6);
      for (let q = 0; q < 6; q++) { const o = along(twig, 0.3 + (q / 6) * 0.68); cluster(o.p, o.d.add(V((r() - 0.5) * 1.5, r() * 0.5, (r() - 0.5) * 1.5)), 1.75 + r() * 0.8); }
      const o = along(twig, 0.98);
      cluster(o.p, o.d, 2.1);
    }
  }
  puff(leaf, heart.y - 2, 0.85, 0.62);
  return { bark: bark.geometry(), leaf: leaf.geometry() };
};

const snag = (seed: number) => (detail: Detail): Model => {
  const r = rng(seed);
  const bark = new Skin();
  const leaf = new Skin();
  const height = TREE_SIZE[3].height - 1.6;
  const t: Trunk = {
    height, seed, flare: 2.4, sway: 0, broken: true, lean: wavering(seed, 1.6, height), roots: spread(r, 6, 0.95, 2.2), burls: burls(r, 5, 0.3, 8),
    radius: (y) => 0.74 * (1 - (0.45 * Math.max(0, y)) / height) + 0.08 * Math.exp(-Math.max(0, y)),
  };
  trunk(bark, t, detail);
  roots(bark, t, rng(seed + 5), detail);
  for (let i = 0; i < 15; i++) {
    const [a0, a1, a2, a3] = [r(), r(), r(), r()];
    const y = 3 + a0 * (height - 4);
    const a = a1 * 6.28;
    const far = 0.5 + a2 ** 1.5 * 3.4;
    const root = t.lean(y).setY(y);
    const on = (x: number) => root.clone().addScaledVector(flat(a + (a3 - 0.5) * x), 0.3 + far * x).add(V(0, far * (0.35 * x - 0.35 * x * x + 0.1 * Math.sin(x * 5 + i)), 0));
    if (detail === 2 && i % 2) continue;
    const fat = 0.06 + far * 0.03;
    limb(bark, [0, 0.25, 0.5, 0.75, 1].map(on), [fat * 1.5, fat, fat * 0.75, fat * 0.5, fat * 0.18], [7, 4, 3][detail], [0, 0, 0.01, 0.02, 0.04], 0.7);
    if (far > 1.2) {
      sheet(leaf, { cell: BOUGH.dead, spine: [on(0.3), on(0.8), on(1.3)], width: far * 0.6, side: flat(a + 1.57, a3 - 0.5), arch: 0.1, across: 2, light: [0.8, 0.9], sway: [0.01, 0.06] });
      beards(leaf, rng(seed * 99 + i), on(0.1), on(0.9), detail ? 1 : 3, 1.7, 0.03);
    }
  }
  puff(leaf, 6, 0.3, 0.4);
  return { bark: bark.geometry(), leaf: leaf.geometry() };
};

/** For each kind of tree in the forest, the individuals it is drawn with. */
export const MODELS: ((detail: Detail) => Model)[][] = [
  [giant(11, 10.5, 0.1, false), giant(47, 13.5, 0.26, true), giant(83, 9, 0.18, false)],
  [oak(29), oak(64)],
  [spruce(43, 2.9, 0.08), spruce(91, 2.3, 0.24)],
  [snag(57)],
];
