import * as THREE from 'three';
import { hash2, noise2, rng } from '../core/math';
import { FLOOR as F, ROOM } from '../game/sites';
import { at, loft, merge, tinted, tube, type Rgb } from './kit';
import { loadProp, strew } from './props';
import { litMaterial } from './shared';
import { cloth, iron, Masonry, stand, stoneInside, timber, type Hole, type Wall } from './stone';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const R = 2.97;
export const CEILING = F + 2.72;
const BOARD: Rgb = [0.34, 0.245, 0.165];
const OAK: Rgb = [0.22, 0.14, 0.085];
/** Where the boards of the scanned bookcase are. */
const SHELVES = [0.115, 0.395, 0.675, 0.965, 1.285, 1.665];
const DARK: Rgb = [0.13, 0.085, 0.055];
const IRON: Rgb = [0.5, 0.5, 0.5];

/** Round the wall: angle 0 is the door, angles grow to the east. */
const round = (a: number, r: number, y: number, turn = 0, scale = 1) => stand(Math.sin(a) * r, y, Math.cos(a) * r, a + Math.PI + turn, 0, 0, scale);

export interface Room { group: THREE.Group; ready: Promise<void> }

/** The wizard's one round room. `glow` is the fire's and the candles' own material, `brew` the soup's. */
export function furnish(holes: Hole[], glow: THREE.Material, brew: THREE.Material): Room {
  const group = new THREE.Group();
  const r = rng(17);
  const fire = Math.atan2(ROOM.cauldron.x, ROOM.cauldron.z);
  const fireAt = (d: number, side: number, y: number) => V(Math.sin(fire) * d + Math.cos(fire) * side, F + y, Math.cos(fire) * d - Math.sin(fire) * side);
  const stones = new Masonry();
  const wood = new Masonry();
  const metal = new Masonry();
  const wool = new Masonry();
  const lit: THREE.BufferGeometry[] = [];
  const page: Rgb = [0.68, 0.6, 0.44];

  // Walls, seen from within: along runs the other way.
  const wall: Wall = (a, y, d) => { const t = -a / R; const q = R - d + noise2(a * 0.7, y * 0.8, 4) * 0.03; return V(Math.sin(t) * q, y, Math.cos(t) * q); };
  const inward = holes.map((h) => ({ along: -h.along * (R / 3.28), half: h.half }));
  const C = Math.PI * R;
  stones.mortar(wall, -C, C, F - 0.1, CEILING + 0.35, inward, { depth: 0.028, step: 0.12 });
  stones.courses(wall, -C, C, [F - 0.1, F + 0.95, F + 1.95, CEILING + 0.12], inward, { seed: 5, relief: 0.04, size: 1.02 });

  // Floorboards and beams.
  for (let x = -2.95; x < 2.95;) {
    const w = 0.2 + r() * 0.13;
    const mid = x + w / 2;
    const half = Math.sqrt(Math.max(0, 9.1 - mid * mid));
    const joint = (r() - 0.5) * half * 1.3;
    for (const [z0, z1] of [[-half, joint], [joint, half]]) if (z1 - z0 > 0.1) {
      const k = 0.75 + r() * 0.55;
      wood.block(stand(mid, F - 0.05 + (r() - 0.5) * 0.008, (z0 + z1) / 2, 0, 0, (r() - 0.5) * 0.012), w - 0.012, 0.1, z1 - z0 - 0.006, { seed: Math.round(x * 91 + z0 * 7), round: 0.008, chips: 1, rough: 0.003, grain: 2, color: BOARD.map((c) => c * k) as unknown as Rgb });
      for (const e of [z0 + 0.08, z1 - 0.08]) metal.add(at(new THREE.SphereGeometry(0.009, 6, 4).scale(1, 0.4, 1), mid + (r() - 0.5) * w * 0.5, F + 0.002, e), IRON);
    }
    x += w;
  }
  for (let i = -8; i <= 8; i++) {
    const half = Math.sqrt(Math.max(0, 9 - i * i * 0.1225));
    if (half > 0.2) wood.block(stand(0, CEILING + 0.06, i * 0.35), half * 2, 0.06, 0.335, { seed: i + 400, round: 0.008, chips: 0, rough: 0.004, grain: 0, color: DARK });
  }
  for (let i = -2; i <= 2; i++) wood.block(stand(i * 1.13, CEILING - 0.09, 0, 0, 0, (r() - 0.5) * 0.06), 0.19, 0.23, 2 * Math.sqrt(9 - i * i * 1.3), { seed: i + 90, round: 0.022, chips: 5, rough: 0.012, grain: 2, color: OAK });

  // The hearth: two piers, a great worn lintel and a chimney breast that leans back into the ceiling.
  const H = (d: number, s: number, y: number, turn = 0) => { const p = fireAt(d, s, y); return stand(p.x, p.y, p.z, fire + turn); };
  let seed = 700;
  for (const s of [-1, 1]) for (let k = 0; k < 4; k++) stones.block(H(2.67 + (k % 2) * 0.03, s * 0.76, 0.14 + k * 0.285), 0.3 + (k % 2) * 0.06, 0.275, 0.66, { seed: seed++, round: 0.03, chips: 6, age: 0.5 });
  stones.block(H(2.6, 0, 1.27), 2.05, 0.27, 0.8, { seed: seed++, round: 0.035, chips: 9, age: 0.6, tint: 1.1 });
  for (let k = 0; k < 5; k++) {
    const w = 1.68 - k * 0.2;
    const n = k % 2 ? 2 : 3;
    for (let i = 0; i < n; i++) stones.block(H(2.76 + k * 0.045, ((i + 0.5) / n - 0.5) * w, 1.53 + k * 0.27), w / n - 0.012, 0.26, 0.56, { seed: seed++, round: 0.025, chips: 4, age: 1 });
  }
  for (let i = 0; i < 5; i++) stones.block(H(1.42 + (i % 2) * 0.46 + (i > 3 ? 0.35 : 0), [-0.5, -0.42, 0.42, 0.36, 0][i], 0.012, (r() - 0.5) * 0.1), 0.78, 0.07, 0.56, { seed: seed++, round: 0.02, chips: 5, age: 0.3, tint: 0.8 });
  wood.block(H(2.13, 0, 1.44), 2.2, 0.075, 0.2, { seed: 33, round: 0.014, chips: 4, grain: 0, color: OAK });

  // The cauldron on its crane, over the fire.
  const c = ROOM.cauldron;
  const pot = loft([{ y: 0.05, rx: 0.1 }, { y: 0.08, rx: 0.27 }, { y: 0.22, rx: 0.385 }, { y: 0.36, rx: 0.41 }, { y: 0.48, rx: 0.36 }, { y: 0.53, rx: 0.35 }, { y: 0.56, rx: 0.405 }, { y: 0.585, rx: 0.4 }, { y: 0.565, rx: 0.35 }, { y: 0.42, rx: 0.33 }], 30, { smooth: 3, uv: [2, 1] });
  metal.add(pot, [0.36, 0.36, 0.38], stand(c.x, F + 0.16, c.z));
  for (let i = 0; i < 3; i++) metal.add(tube([V(Math.sin(i * 2.1) * 0.27, 0.12, Math.cos(i * 2.1) * 0.27), V(Math.sin(i * 2.1) * 0.33, -0.02, Math.cos(i * 2.1) * 0.33), V(Math.sin(i * 2.1) * 0.35, -0.16, Math.cos(i * 2.1) * 0.35)], 0.035, 0.024, 8, 6), IRON, stand(c.x, F + 0.16, c.z));
  metal.add(tube([V(-0.4, 0.55, 0), V(-0.3, 0.85, 0), V(0, 1.0, 0), V(0.3, 0.85, 0), V(0.4, 0.55, 0)], 0.012, 0.012, 7, 18), IRON, stand(c.x, F + 0.16, c.z, fire));
  for (let k = 0; k < 7; k++) metal.add(new THREE.TorusGeometry(0.026, 0.007, 5, 10).scale(0.75, 1.2, 1), IRON, stand(c.x, F + 1.19 + k * 0.045, c.z, k % 2 ? 0 : Math.PI / 2));
  const arm = fireAt(2.36, 0.62, 1.52);
  metal.add(tube([arm, V(c.x, F + 1.52, c.z)], 0.018, 0.015, 7, 8), IRON);
  metal.add(tube([fireAt(2.36, 0.62, 0.05), fireAt(2.36, 0.62, 0.8), arm], 0.022, 0.02, 7, 8), IRON);
  metal.add(tube([fireAt(2.36, 0.62, 1.05), V((arm.x + c.x) / 2, F + 1.36, (arm.z + c.z) / 2), V((arm.x + c.x * 2) / 3, F + 1.51, (arm.z + c.z * 2) / 3)], 0.013, 0.011, 6, 10), IRON);
  const soup = new THREE.Mesh(at(tinted(new THREE.CircleGeometry(0.34, 28), [1, 1, 1]), c.x, F + 0.66, c.z, -Math.PI / 2, 0, 0), brew);
  wood.add(tube([V(c.x + 0.05, F + 0.5, c.z), V(c.x + 0.24, F + 0.95, c.z - 0.1), V(c.x + 0.36, F + 1.24, c.z - 0.13)], 0.016, 0.02, 8, 8, [0.2, 0.5]), BOARD);
  const log = (x: number, y: number, z: number, yaw: number, tilt: number, len: number, rad: number, color: Rgb) => wood.add(tube([V(0, 0, -len / 2), V(rad * 0.2, 0, 0), V(0, 0, len / 2)], rad, rad * 0.85, 9, 5, [0.3, 0.5]), color, stand(x, y, z, yaw, tilt));
  for (let i = 0; i < 6; i++) log(c.x + (r() - 0.5) * 0.18, F + 0.08 + (i > 3 ? 0.06 : 0), c.z + (r() - 0.5) * 0.18, i * 1.07, (r() - 0.5) * 0.2, 0.62, 0.04 + r() * 0.012, [0.035, 0.028, 0.024]);
  for (let i = 0; i < 5; i++) { const p = fireAt(2.55, (i - 2) * 0.15, 0.09 + (i % 2) * 0.05); log(p.x, p.y, p.z, fire + 1.2 + r() * 0.7, 0.05, 0.55, 0.05, [0.04, 0.03, 0.025]); }
  for (let i = 0; i < 70; i++) {
    const back = i > 34;
    const p = back ? fireAt(2.45 + r() * 0.3, (r() - 0.5) * 0.75, 0.06 + r() * 0.05) : V(c.x + (r() - 0.5) * 0.5, F + 0.055 + r() * 0.05, c.z + (r() - 0.5) * 0.5);
    lit.push(at(tinted(new THREE.IcosahedronGeometry(0.014 + r() * 0.026, 0), [1, 0.22 + r() * 0.2, 0.04]), p.x, p.y, p.z, r() * 3, r() * 3));
  }
  for (let i = 0; i < 11; i++) {
    const p = i < 6 ? V(c.x + Math.sin(i * 1.05) * 0.24, F + 0.06, c.z + Math.cos(i * 1.05) * 0.24) : fireAt(2.56, (i - 8) * 0.16, 0.1);
    const tall = i < 6 ? 0.13 + r() * 0.08 : 0.24 + r() * 0.2;
    lit.push(at(tinted(loft([{ y: 0, rx: 0.02 }, { y: tall * 0.25, rx: 0.042 }, { y: tall * 0.6, rx: 0.026, x: 0.012 }, { y: tall, rx: 0.001, x: -0.008 }], 7, { smooth: 3 }), [1, 0.4, 0.08]), p.x, p.y, p.z));
  }

  // Bed: a carved board, a quilt with real folds, a bolster.
  const b = ROOM.bed;
  const bed = (x: number, y: number, z: number) => V(b.x + x, F + y, b.z + 0.35 + z);
  const post = (x: number, z: number, h: number) => wood.add(loft([{ y: 0, rx: 0.045 }, { y: 0.16, rx: 0.05 }, { y: 0.2, rx: 0.036 }, { y: h - 0.16, rx: 0.036 }, { y: h - 0.1, rx: 0.052 }, { y: h - 0.05, rx: 0.028 }, { y: h, rx: 0.045 }, { y: h + 0.06, rx: 0.004 }], 14, { smooth: 2, uv: [0.2, 0.5] }), OAK, stand(b.x + x, F, b.z + 0.35 + z));
  for (const s of [-1, 1]) { post(s * 0.53, -0.99, 1.08); post(s * 0.53, 0.99, 0.62); wood.block(new THREE.Matrix4().setPosition(bed(s * 0.52, 0.27, 0)), 0.045, 0.19, 1.94, { seed: 40 + s, round: 0.012, chips: 2, rough: 0.004, grain: 2, color: OAK }); }
  for (const [z, y, h] of [[-1, 0.62, 0.62], [1, 0.36, 0.28]]) wood.block(new THREE.Matrix4().setPosition(bed(0, y, z)), 1.02, h, 0.05, { seed: 50 + h * 10, round: 0.015, chips: 3, rough: 0.005, grain: 0, color: OAK });
  wool.add(quilt(), [1, 1, 1], new THREE.Matrix4().setPosition(bed(0, 0.42, 0.1)));
  const bolster = (x: number, z: number, w: number, tilt: number, color: Rgb) => wool.add(cushion(w, 0.34, 0.15), color, new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(-0.5, tilt, 0)).setPosition(bed(x, 0.56, z)));
  bolster(0, -0.79, 0.84, 0, [0.62, 0.57, 0.47]);
  bolster(0.16, -0.6, 0.42, 0.2, [0.3, 0.09, 0.08]);

  // Rugs: one braided and round, one worn thin by the bed.
  braided(wool, 0.16, 0.5, 0.98, r);
  // Ladder.
  const l = ROOM.ladder;
  const lean = (h: number) => l.x + 0.2 - h * 0.1;
  for (const s of [-1, 1]) wood.add(tube([V(lean(0), F, l.z + s * 0.25), V(lean(1.4) + 0.012, F + 1.4, l.z + s * 0.24), V(lean(2.9), F + 2.95, l.z + s * 0.23)], 0.04, 0.033, 8, 8, [0.2, 0.5]), BOARD);
  for (let i = 0; i < 9; i++) wood.add(tube([V(lean(0.28 + i * 0.3), F + 0.28 + i * 0.3, l.z - 0.27), V(lean(0.28 + i * 0.3), F + 0.27 + i * 0.3, l.z + 0.27)], 0.022, 0.02, 7, 3, [0.2, 0.5]), OAK);

  // Desk.
  const top = F + 0.66;
  wood.block(stand(0.38, top - 0.035, -2.36, 0.02), 1.34, 0.065, 0.62, { seed: 60, round: 0.014, chips: 5, rough: 0.006, grain: 0, color: BOARD });
  for (const s of [-1, 1]) for (const z of [-2.58, -2.14]) wood.block(stand(0.38 + s * 0.58, F + 0.3, z), 0.075, 0.6, 0.075, { seed: 61 + s, round: 0.012, chips: 3, grain: 1, color: OAK });
  wood.block(stand(0.38, F + 0.54, -2.11), 1.1, 0.12, 0.03, { seed: 66, round: 0.008, chips: 1, grain: 0, color: OAK });
  for (const s of [-1, 1]) wool.add(openPage(s), page, stand(0.26, top + 0.004, -2.27, 0.12));
  for (const [x, z, turn] of [[0.68, -2.2, 0.5], [0.72, -2.22, 0.2], [-0.08, -2.28, -0.3]]) wool.add(new THREE.PlaneGeometry(0.2, 0.28, 6, 6).rotateX(-Math.PI / 2), page, stand(x, top + 0.004 + r() * 0.004, z, turn));
  wool.add(at(tube([V(0, 0, -0.15), V(0, 0.002, 0), V(0, 0, 0.15)], 0.022, 0.022, 9, 3), 0.86, top + 0.024, -2.48, 0, 1.2, 0), page);
  // A small moon in a brass ring.
  metal.add(new THREE.TorusGeometry(0.125, 0.009, 8, 32), [2.6, 1.7, 0.5], stand(-0.1, top + 0.17, -2.5, 0.4));
  metal.add(new THREE.CylinderGeometry(0.05, 0.07, 0.045, 14), [2.6, 1.7, 0.5], stand(-0.1, top + 0.022, -2.5));

  // Shelves: books and jars.
  /** A row of old books leaning on one another, standing on m and running along its x. Returns how long it is. */
  const row = (m: THREE.Matrix4, long: number, scale = 1) => {
    let x = 0;
    while (x < long) {
      const [thick, tall, deep] = [(0.022 + r() ** 2 * 0.034) * scale, (0.17 + r() * 0.09) * scale, (0.13 + r() * 0.03) * scale];
      const tilt = r() < 0.16 ? -0.16 : (r() - 0.5) * 0.02;
      book(m.clone().multiply(stand(x + thick / 2, 0, 0, 0, 0, tilt)), thick, tall, deep);
      x += thick + 0.0015 + (tilt < -0.1 ? tall * 0.15 : 0);
    }
    return x;
  };
  const LEATHER: Rgb[] = [[0.16, 0.055, 0.035], [0.1, 0.065, 0.04], [0.045, 0.075, 0.06], [0.05, 0.06, 0.1], [0.22, 0.16, 0.085], [0.12, 0.035, 0.05], [0.3, 0.25, 0.17]];
  const book = (m: THREE.Matrix4, thick: number, tall: number, deep: number) => {
    const k = 1.5 + r() * 1.5;
    const skin = LEATHER[Math.floor(r() * LEATHER.length)].map((c) => c * k) as unknown as Rgb;
    const part = (g: THREE.BufferGeometry, x: number, y: number, z: number, c: Rgb) => wool.add(g.translate(x, y, z), c, m.clone());
    part(new THREE.BoxGeometry(thick * 0.82, tall * 0.95, deep * 0.94), 0, tall / 2, -deep * 0.02, page);
    for (const s of [-1, 1]) part(new THREE.BoxGeometry(0.0028, tall, deep), s * (thick / 2 - 0.0014), tall / 2, 0, skin);
    part(new THREE.CylinderGeometry(thick / 2, thick / 2, tall, 8, 1, false, -Math.PI / 2, Math.PI).scale(1, 1, 0.42), 0, tall / 2, deep / 2, skin);
    const bands = 2 + Math.floor(r() * 3);
    for (let i = 0; i < bands; i++) part(new THREE.CylinderGeometry(thick / 2 + 0.0016, thick / 2 + 0.0016, 0.005, 8, 1, true, -Math.PI / 2, Math.PI).scale(1, 1, 0.5), 0, tall * (0.14 + (i / (bands - 1)) * 0.72), deep / 2, k > 2.2 ? [0.5, 0.36, 0.12] : skin);
  };
  const jars: THREE.BufferGeometry[] = [];
  const corks: THREE.BufferGeometry[] = [];
  const TONES: Rgb[] = [[0.03, 0.2, 0.13], [0.24, 0.08, 0.02], [0.05, 0.1, 0.22], [0.2, 0.15, 0.04], [0.13, 0.04, 0.15]];
  const jar = (m: THREE.Matrix4) => {
    const [w, h] = [0.035 + r() * 0.028, 0.1 + r() * 0.12];
    const squat = r() < 0.5;
    const tone = TONES[Math.floor(r() * TONES.length)];
    const k = 0.6 + r() * 0.9;
    jars.push(tinted(loft([{ y: 0, rx: w * 0.8 }, { y: 0.01, rx: w }, { y: h * (squat ? 0.62 : 0.5), rx: w }, { y: h * 0.78, rx: w * 0.42 }, { y: h * 0.94, rx: w * 0.4 }, { y: h, rx: w * 0.5 }], 14, { smooth: 2 }), tone.map((q) => q * k) as unknown as Rgb).applyMatrix4(m));
    corks.push(tinted(new THREE.CylinderGeometry(w * 0.38, w * 0.32, 0.03, 9).translate(0, h + 0.008, 0), [0.3, 0.2, 0.11]).applyMatrix4(m));
  };
  const shelf = (a: number, y: number, len: number, books2: number) => {
    const depth = 2.72;
    wood.block(round(a, depth, F + y), len, 0.038, 0.27, { seed: Math.round(a * 100 + y * 10), round: 0.008, chips: 4, rough: 0.005, grain: 0, color: BOARD });
    for (const s of [-1, 1]) wood.block(round(a, depth + 0.06, F + y - 0.07).multiply(new THREE.Matrix4().makeTranslation(s * len * 0.36, 0, 0)), 0.04, 0.11, 0.16, { seed: 5 + s, round: 0.01, grain: 1, color: OAK });
    let x = -len / 2 + 0.05;
    if (books2) x += row(round(a, depth + 0.02, F + y + 0.02).multiply(stand(x, 0, 0)), books2 * 0.2) + 0.06;
    while (x < len / 2 - 0.06) { jar(round(a, depth + (r() - 0.5) * 0.08, F + y + 0.02).multiply(new THREE.Matrix4().makeTranslation(x, 0, 0))); x += 0.09 + r() * 0.05; }
  };
  shelf(1.72, 1.22, 0.92, 2); shelf(1.72, 1.66, 0.92, 1); shelf(2.07, 1.42, 0.9, 1); shelf(2.07, 1.86, 0.9, 2);
  shelf(-1.62, 1.5, 0.98, 1); shelf(-1.62, 1.94, 0.98, 2);
  for (let i = 0; i < 7; i++) if (i !== 3) jar(H(2.12 + r() * 0.04, (i - 3) * 0.3, 1.48));
  for (const x of [0.92, 0.62]) jar(stand(x, top, -2.5));

  const cabinet = (x: number, y: number, z: number) => stand(Math.sin(-0.72) * 2.58, F, Math.cos(-0.72) * 2.58, -0.72 + Math.PI, 0, 0, 0.86).multiply(new THREE.Matrix4().makeTranslation(x, y, z));
  for (const [i, y] of SHELVES.entries()) {
    const end = row(cabinet(-0.6, y, 0.02), 0.45 + ((i * 3) % 4) * 0.16, i > 3 ? 1.12 : 0.98) - 0.55;
    for (let x = end + 0.06; x < 0.58; x += 0.13 + r() * 0.05) jar(cabinet(x, y, 0.02 + (r() - 0.5) * 0.12).multiply(stand(0, 0, 0, 0, 0, 0, 1.15)));
  }

  // Herbs from the beams, bundled and tied.
  const HERB: Rgb[] = [[0.17, 0.2, 0.09], [0.2, 0.13, 0.22], [0.3, 0.22, 0.09]];
  for (let i = 0; i < 13; i++) {
    const [x, z] = [[-1.13, 0, 1.13][i % 3] + 0.12, -1.75 + Math.floor(i / 3) * 0.78 + r() * 0.3];
    if (Math.hypot(x, z) > 2.5 || (x < 0 && z < -0.9)) continue;
    const y = CEILING - 0.2 - r() * 0.08;
    wool.add(tube([V(x, y + 0.25, z), V(x, y, z)], 0.004, 0.004, 4, 2), page);
    const leaf = HERB[i % 3];
    for (let k = 0; k < 12; k++) {
      const [a, out] = [r() * 6.28, 0.05 + r() * 0.07];
      const drop = 0.24 + r() * 0.16;
      const tip = V(x + Math.sin(a) * out, y - drop, z + Math.cos(a) * out);
      wool.add(tube([V(x, y, z), V(x + Math.sin(a) * out * 0.3, y - drop * 0.5, z + Math.cos(a) * out * 0.3), tip], 0.004, 0.002, 4, 4), leaf);
      for (let q = 0; q < 5; q++) {
        const t = 0.35 + q * 0.15;
        wool.add(new THREE.SphereGeometry(0.02, 5, 3).scale(0.7, 1.6, 0.3), leaf.map((v) => v * (0.7 + r() * 0.7)) as unknown as Rgb, stand(x + Math.sin(a) * out * t * t + (r() - 0.5) * 0.03, y - drop * t, z + Math.cos(a) * out * t * t + (r() - 0.5) * 0.03, r() * 6, r() - 0.5, r() - 0.5));
      }
    }
  }
  // Hooks by the door, with a cloak left to dry.
  wood.block(round(0.62, 2.9, F + 1.62), 0.62, 0.09, 0.03, { seed: 77, round: 0.008, grain: 0, color: OAK });
  wool.add(cloak(), [0.05, 0.06, 0.13], round(0.62, 2.84, F + 1.6));

  // Charts pinned up wherever there was room, and a woven hanging that came from somewhere warm.
  for (const [a, y, w, h, tip] of [[2.86, 1.5, 0.5, 0.36, 0.03], [3.02, 1.72, 0.26, 0.34, -0.06], [2.72, 1.86, 0.3, 0.22, 0.05], [3.13, 1.42, 0.2, 0.26, 0.04], [1.32 - 0.62, 1.95, 0.44, 0.32, -0.03]]) {
    const g = new THREE.PlaneGeometry(w, h, 8, 8);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const [u, v] = [p.getX(i) / w, p.getY(i) / h]; p.setZ(i, 0.012 + (Math.abs(u) * 2) ** 4 * Math.abs(v - 0.4) * 0.05); }
    g.computeVertexNormals();
    wool.add(g, [0.6, 0.5, 0.34], round(a, R - 0.06, F + y).multiply(stand(0, 0, 0, 0, 0, tip)));
    metal.add(new THREE.SphereGeometry(0.01, 6, 4), [2.4, 1.6, 0.5], round(a, R - 0.09, F + y + h * 0.45));
    // Ink: a coast, a few soundings, a course.
    for (let k = 0; k < 4; k++) wool.add(tube(Array.from({ length: 7 }, (_, i) => V((i / 6 - 0.5) * w * 0.8, (noise2(i * 0.8, k * 3.1 + a * 9, 31) * 0.3 + (k / 4 - 0.35)) * h * 0.8, 0.017)), 0.0016, 0.001, 4, 18), [0.06, 0.04, 0.03], round(a, R - 0.06, F + y).multiply(stand(0, 0, 0, 0, 0, tip)));
  }
  wool.add(hanging(), [1, 1, 1], round(-2.2 + 0.94, R - 0.1, F + 1.75).multiply(stand(0, 0, 0)));
  // Books that never made it back to the shelf, and wool for the winter.
  for (const [x, z, n] of [[1.62, 1.35, 5], [-0.62, -2.52, 4], [2.12, 0.62, 3]]) for (let k = 0, y = F + 0.004; k < n; k++) {
    const thick = 0.03 + r() * 0.025;
    book(stand(x, y + thick / 2, z, r() * 0.9 - 0.4, 0, Math.PI / 2), thick, 0.22 + r() * 0.05, 0.16);
    y += thick + 0.002;
  }
  for (let i = 0; i < 5; i++) wool.add(new THREE.SphereGeometry(0.055 + r() * 0.02, 12, 9), PATCH[i], stand(1.42 + (r() - 0.5) * 0.18, F + 0.085 + (i > 3 ? 0.07 : 0), 1.98 + (r() - 0.5) * 0.12, r() * 6, r() * 6));

  const soot = fireAt(2.7, 0, 0.6);
  const glass = litMaterial({ shadow: false, fragment: 'vec3 v=normalize(uEye-p); float f=clamp(abs(dot(n,v)),0.,1.); albedo=vColor*.45; glow=vColor*(.05+.22*f*f*f); rough=.1; open=.7;' });
  glass.vertexColors = true;
  const inside = timber(false);
  group.add(
    new THREE.Mesh(stones.build(), stoneInside(soot)), new THREE.Mesh(wood.build(), inside), new THREE.Mesh(metal.build(), iron()),
    new THREE.Mesh(wool.build(), cloth()), new THREE.Mesh(merge(lit), glow), new THREE.Mesh(merge(jars), glass), new THREE.Mesh(merge(corks), inside), soup,
  );

  const ready = (async () => {
    const [candle, goblet, rocker, chest, basket, stool, shelves, potted, brass, lantern, barrel] = await Promise.all(
      (['candles', 'goblets', 'rocker', 'chest', 'basket', 'stool', 'bookshelf', 'potted', 'pot', 'lantern', 'barrel'] as const).map(loadProp));
    const one = (end: string) => (n: string) => n.endsWith(end);
    const [bx, bz] = [Math.sin(1.18), Math.cos(1.18)];
    group.add(
      ...strew(shelves, [{ at: cabinet(0, 0, 0), tint: [0.62, 0.5, 0.4] }]),
      ...strew(candle, [
        { at: stand(0.78 + 0.4, top, -2.42), only: one('01') }, { at: H(2.14, 0, 1.475), only: one('02') },
        { at: stand(0, 0, 0), only: () => false },
      ]),
      ...strew(goblet, [{ at: stand(0.53, top, -2.47, 0, 0, 0, 0.6), only: one('02') }, { at: H(2.14, 0.62, 1.475).multiply(stand(0, 0, 0, 0, 0, 0, 0.75)) }]),
      ...strew(rocker, [{ at: stand(1.02, F, 1.62, -2.45, 0, 0, 0.82) }]),
      ...strew(chest, [{ at: stand(bx * 2.42, F, bz * 2.42, 1.18 + Math.PI, 0, 0, 0.72) }]),
      ...strew(basket, [{ at: stand(1.42, F, 1.98, 0.5, 0, 0, 0.9) }, { at: H(2.35, -1.22, 0.02) }]),
      ...strew(stool, [{ at: stand(0.35, F, -1.72, 0.4, 0, 0, 0.95) }]),
      ...strew(potted, [{ at: stand(Math.sin(0.4) * 2.55, F, Math.cos(0.4) * 2.55, 1, 0, 0, 0.62) }], { cutout: true }),
      ...strew(brass, [{ at: H(2.05, -0.62, 1.475).multiply(stand(0, 0, 0, 0, 0, 0, 0.62)) }, { at: round(-1.62, 2.7, F + 0.02) }]),
      ...strew(lantern, [{ at: stand(0.6, F + 1.76, 0.9, 0.6) }]),
      ...strew(barrel, [{ at: round(-2.02, 2.5, F, 0.4, 0.72) }]),
    );
    const flames: THREE.BufferGeometry[] = [];
    const flame = (p: THREE.Vector3, k = 1) => flames.push(at(tinted(loft([{ y: 0, rx: 0.003 }, { y: 0.012, rx: 0.0085 }, { y: 0.03, rx: 0.005 }, { y: 0.046, rx: 0.0004 }], 8, { smooth: 3 }).scale(k, k, k), [1, 0.6, 0.2]), p.x, p.y, p.z));
    flame(V(0.78, top + 0.352, -2.42), 1.2);
    const mantel = H(2.14, 0, 1.475);
    for (const [x, y] of [[-0.111, 0.375], [0, 0.4], [0.111, 0.375]]) flame(V(x, y, 0).applyMatrix4(mantel), 1.2);
    flame(V(0.6, F + 1.86, 0.9), 2.4);
    metal.add(tube([V(0.6, F + 2.27, 0.9), V(0.6, CEILING, 0.9)], 0.006, 0.006, 5, 2), IRON);
    // The tower's own wall already keeps the sun off all of this.
    group.add(new THREE.Mesh(merge(flames), glow));
    group.add(new THREE.Mesh(at(tinted(new THREE.SphereGeometry(0.085, 24, 16), [0.5, 0.5, 0.46]), -0.1, top + 0.17, -2.5), inside));
    group.traverse((o) => { o.userData.noShadow = true; });
  })();
  return { group, ready };
}

const PATCH: Rgb[] = [[0.1, 0.13, 0.24], [0.42, 0.31, 0.15], [0.13, 0.21, 0.14], [0.36, 0.1, 0.075], [0.45, 0.4, 0.3], [0.17, 0.11, 0.2]];
function quilt() {
  const [nx, nz] = [56, 64];
  const g = new THREE.PlaneGeometry(1, 1, nx, nz).rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  const color = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const [u, v] = [p.getX(i) * 2, p.getZ(i) * 2];
    const over = Math.max(0, Math.abs(u) - 0.78) / 0.22;
    const [qx, qz] = [(u * 0.5 + 0.5) * 9, (v * 0.5 + 0.5) * 8];
    const puff = Math.sqrt(Math.abs(Math.sin(qx * Math.PI) * Math.sin(qz * Math.PI))) * 0.022;
    const fold = noise2(u * 2.2 + v, v * 3.1, 8) * 0.03;
    p.setXYZ(i, Math.sign(u) * (Math.min(Math.abs(u), 0.78) * 0.67 + over * 0.05 + over * Math.sin(v * 13) * 0.016), Math.sqrt(1 - Math.min(1, (Math.abs(u) * 0.9) ** 6)) * 0.1 - over * 0.27 + puff + fold * (1 - over), v * 0.83);
    const c = PATCH[Math.floor(hash2(Math.min(8, Math.floor(qx)), Math.min(7, Math.floor(qz)), 6) * 6)];
    const seam = Math.min(Math.abs(qx - Math.round(qx)), Math.abs(qz - Math.round(qz))) < 0.05 ? 0.55 : 1;
    color.set(c.map((q) => q * seam), i * 3);
  }
  g.computeVertexNormals();
  const out = g as THREE.BufferGeometry;
  out.setAttribute('color', new THREE.BufferAttribute(color, 3));
  return out;
}

function hanging() {
  const g = new THREE.PlaneGeometry(0.62, 0.95, 28, 60);
  const p = g.attributes.position;
  const color = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const [x, y] = [p.getX(i), p.getY(i)];
    p.setZ(i, Math.sin(x * 16) * 0.012 * (0.6 - y));
    const band = Math.floor((y + 0.475) / 0.95 * 19);
    const tooth = Math.abs(((x * 9 + 20) % 1) - 0.5) * 2;
    const c = band % 4 === 1 ? (tooth > ((y + 0.475) * 20) % 1 ? PATCH[3] : PATCH[4]) : PATCH[[0, 1, 3, 2, 0][band % 5]];
    color.set(c.map((v) => v * 0.7), i * 3);
  }
  g.computeVertexNormals();
  g.setAttribute('color', new THREE.BufferAttribute(color, 3));
  return g;
}

function cushion(w: number, h: number, d: number) {
  const g = new THREE.SphereGeometry(1, 28, 18);
  const p = g.attributes.position;
  const sq = (v: number, k: number) => Math.sign(v) * Math.abs(v) ** k;
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    p.setXYZ(i, sq(x, 0.55) * w * 0.5, y * h * 0.5 * (0.85 + noise2(x * 2, z * 2, 3) * 0.2), sq(z, 0.7) * d + noise2(x * 5, y * 4, 6) * 0.01);
  }
  g.computeVertexNormals();
  return g;
}

function openPage(side: number) {
  const g = new THREE.PlaneGeometry(0.21, 0.29, 10, 2).rotateX(-Math.PI / 2);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const u = (p.getX(i) + 0.105) / 0.21; p.setX(i, side * (p.getX(i) + 0.108)); p.setY(i, Math.sin(Math.min(1, u * 1.4) * Math.PI * 0.8) * 0.028 + 0.004); }
  g.computeVertexNormals();
  return g;
}

function cloak() {
  const g = new THREE.PlaneGeometry(1, 1, 40, 24);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const [u, v] = [p.getX(i) * 2, 0.5 - p.getY(i)];
    const wide = 0.05 + v ** 0.6 * 0.24;
    p.setXYZ(i, u * wide, -v * 1.15 - Math.abs(u) * 0.05 * v, 0.03 + (Math.sin(u * 11 + v * 2) * 0.035 + 0.03) * Math.min(1, v * 2 + 0.2));
  }
  g.computeVertexNormals();
  return g;
}

/** A rope of rags wound outwards from the middle. */
function braided(wool: Masonry, x: number, z: number, size: number, r: () => number) {
  const ROWS = 23;
  let tone = PATCH[3];
  for (let i = 0; i < ROWS; i++) {
    if (i % 3 === 0) tone = PATCH[[3, 4, 0, 1, 3, 4, 2, 0][(i / 3) % 8]];
    const rad = 0.04 + (i / ROWS) * size;
    const g = new THREE.TorusGeometry(rad, 0.03, 5, 20 + i * 4).rotateX(Math.PI / 2);
    const p = g.attributes.position;
    for (let k = 0; k < p.count; k++) { const a = Math.atan2(p.getZ(k), p.getX(k)); const wob = 1 + noise2(Math.cos(a) * 2, Math.sin(a) * 2, 5) * 0.035; p.setXYZ(k, p.getX(k) * wob, p.getY(k) * 0.42 + Math.abs(Math.sin(a * rad * 38)) * 0.006, p.getZ(k) * wob); }
    g.computeVertexNormals();
    const k = 0.45 + r() * 0.3;
    wool.add(g, tone.map((q) => q * k) as unknown as Rgb, stand(x, F + 0.012, z));
  }
}
