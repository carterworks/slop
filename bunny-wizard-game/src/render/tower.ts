import * as THREE from 'three';
import { mix, noise2, rng, smooth } from '../core/math';
import { CRAG_TOP } from '../world/land';
import { FLOOR, PLANK, ROOM, roofOf } from '../game/sites';
import { at, loft, merge, tinted, tube, type Rgb } from './kit';
import { loadProp, strew, type Piece } from './props';
import { furnish } from './room';
import { litMaterial, U } from './shared';
import { cloth, iron, Masonry, stand, stoneOutside, timber, type Hole, type Wall } from './stone';
import { layYard } from './yard';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export const box = (w: number, h: number, d: number, c: Rgb) => tinted(new THREE.BoxGeometry(w, h, d), c);
export const cyl = (r0: number, r1: number, h: number, n: number, c: Rgb) => tinted(new THREE.CylinderGeometry(r1, r0, h, n), c);

const GREYED: Rgb = [0.3, 0.285, 0.26];
const OAK: Rgb = [0.2, 0.15, 0.11];
const TARRED: Rgb = [0.11, 0.09, 0.075];
const IRON: Rgb = [0.5, 0.5, 0.5];
const BRASS: Rgb = [2.4, 1.6, 0.5];

/** Anything carved, sewn or forged: vertex colours with a little grain. */
export const propMaterial = () => {
  const m = litMaterial({
    side: THREE.DoubleSide,
    fragment: /* glsl */ `
      vec4 g=texture(uNoise,vUv*vec2(1.3,.6)+p.xz*.21+p.y*.13), f=texture(uNoise,(p.xy+p.zz)*1.1);
      albedo=vColor*mix(.62,1.3,g.g*.6+f.b*.4); n=normalize(n+(vec3(g.b,f.g,g.r)-.5)*.3); gloss=uWet*.2+.04; open=.95;`,
  });
  m.vertexColors = true;
  return m;
};

/** Vertex colours that shine by themselves, times `uGlow`. */
export const glowMaterial = (strength = 1) => {
  const uGlow = { value: strength };
  const uTint = { value: new THREE.Color(1, 1, 1) };
  const m = litMaterial({ side: THREE.DoubleSide, shadow: false, uniforms: { uGlow, uTint }, head: 'uniform float uGlow; uniform vec3 uTint;', fragment: 'vec3 c=vColor*uTint; float face=abs(dot(n,normalize(uEye-p))); albedo=c*.4; glow=c*uGlow*(.3+.85*face*face*face); gloss=.6;' });
  m.vertexColors = true;
  m.userData.glow = uGlow;
  return m;
};

/** Middle of the wall. Its solid ring in sites.ts is as thick again on either side of this. */
const MID = 3.28;
const OUT = 3.55;
const DOOR = { half: 0.79, spring: FLOOR + 1.42, rise: 0.62 };

interface Window { a: number; y: number; w: number; h: number }
const windowsOf = (built: number): Window[] => [
  { a: 1.15, y: FLOOR + 1.45, w: 0.42, h: 0.8 },
  { a: 0.2, y: FLOOR + 3.95, w: 0.4, h: 0.86 },
  { a: -1.5, y: FLOOR + 3.7, w: 0.4, h: 0.8 },
  ...Array.from({ length: built }, (_, k) => ({ a: [-0.42, 0.75, -0.1][k % 3] + (k % 2) * 0.1, y: roofOf(k) + 0.62, w: 0.38, h: 0.8 })),
];
const doorway: Hole = { along: 0, half: (y) => (y < DOOR.spring ? DOOR.half + 0.22 : y < DOOR.spring + DOOR.rise + 0.26 ? (DOOR.half + 0.24) * Math.sqrt(1 - ((y - DOOR.spring) / (DOOR.rise + 0.26)) ** 2) : 0) };
const holesOf = (windows: Window[], radius: number): Hole[] => [
  { along: 0, half: (y) => doorway.half(y) },
  ...windows.map((w) => ({ along: w.a * radius, half: (y: number) => (Math.abs(y - w.y) < w.h / 2 + 0.17 ? w.w / 2 + 0.17 : 0) })),
];

export class Tower {
  readonly group = new THREE.Group();
  readonly lamp = new THREE.Vector3();
  readonly cauldron = V(ROOM.cauldron.x, FLOOR + 0.75, ROOM.cauldron.z);
  /** The lantern by the door. */
  readonly porch = V(1.12, DOOR.spring + 0.14, 3.68);
  readonly smokeFrom = new THREE.Vector3();
  /** Resolves when the scanned props have come and are in their places. */
  readonly ready: Promise<void>;
  private readonly glow = glowMaterial(2.4);
  private readonly brew = glowMaterial(1);
  private readonly stone = stoneOutside();
  private readonly wood = timber(true);
  private readonly iron = iron();
  private readonly cloth = cloth();
  private readonly pane = glassMaterial();
  private readonly pennant: THREE.Mesh;
  private readonly shape = new THREE.Group();
  private readonly room: THREE.Group;
  private lantern: Piece[] = [];
  private bucket: Piece[] = [];

  constructor() {
    this.pennant = this.flag();
    const room = furnish(holesOf(windowsOf(0).slice(0, 1), MID), this.glow, this.brew);
    const yard = layYard(this.stone, this.wood, this.iron);
    this.room = room.group;
    this.group.add(room.group, yard.group, this.shape);
    this.ready = (async () => {
      [this.lantern, this.bucket] = await Promise.all([loadProp('lantern'), loadProp('bucket'), room.ready, yard.ready]);
      this.build(this.built);
    })();
  }

  built = 0;

  /** Raises the tower to its height, stone by stone. */
  build(built: number) {
    this.built = built;
    if (!this.lantern.length) return;
    this.shape.traverse((o) => { if (o !== this.pennant) (o as THREE.Mesh).geometry?.dispose(); });
    this.shape.clear();
    const roof = roofOf(built);
    const r = rng(90);
    const stones = new Masonry();
    const wood = new Masonry();
    const metal = new Masonry();
    const cord = new Masonry();
    const lit: THREE.BufferGeometry[] = [];
    let seed = 1;

    // The wall leans in as it climbs, swells here and there, and spreads its foot into the rock.
    const wall: Wall = (along, y, out) => {
      const a = along / OUT;
      const foot = 1 - smooth(-0.35, 1.7, y - CRAG_TOP);
      const R = OUT + foot * foot * 0.42 - smooth(0.6, 6, y - CRAG_TOP) * 0.09 + noise2(a * 1.6, y * 0.45, 2) * 0.05 + out;
      return V(Math.sin(a) * R, y + noise2(a * 1.3, y * 0.3, 7) * 0.05, Math.cos(a) * R);
    };
    const windows = windowsOf(built);
    const holes = holesOf(windows, OUT);
    const C = Math.PI * OUT;
    const top = roof - 0.62;
    const bands = [FLOOR + 2.86, ...Array.from({ length: built }, (_, k) => roofOf(k) - 0.35)];
    const breaks = [CRAG_TOP - 0.45, FLOOR, FLOOR + 1.05, FLOOR + 1.85, ...bands.flatMap((b) => [b - 0.07, b + 0.07]), top];
    // Each storey he adds is newer stone than the one below.
    const age = (y: number) => 1 - 0.72 * smooth(roofOf(0) - 0.5, roofOf(0) + 0.2, y) * mix(0.55, 1, smooth(roof - 2.6, roof - 2.2, y));
    stones.mortar(wall, -C, C, CRAG_TOP - 0.45, roof - 0.1, holes, { step: 0.12, depth: 0.052 });
    stones.courses(wall, -C, C, breaks, holes, { seed: 11, ageAt: age, relief: 0.075 });
    const stoneAt = (a: number, R: number, y: number, tilt = 0, roll = 0) => stand(Math.sin(a) * R, y, Math.cos(a) * R, a, tilt, roll);
    for (const b of bands) for (let i = 0; i < 26; i++) stones.block(stoneAt(((i + (r() - 0.5) * 0.2) / 26) * Math.PI * 2, OUT + 0.0, b, 0.08, (r() - 0.5) * 0.02), 0.84, 0.11, 0.24, { seed: seed++, round: 0.025, chips: 6, age: age(b) });

    // Boulders the whole thing was built upon.
    for (let i = 0; i < 22; i++) {
      const a = 0.62 + (i / 21) * 5.04 + (r() - 0.5) * 0.12;
      const s = 0.45 + r() * 0.6;
      stones.block(stoneAt(a, 3.82 + r() * 0.12, CRAG_TOP - 0.04 + s * 0.08, r() * 0.5, r() * 0.5), s * 1.25, s * 0.62, s * 0.75, { seed: seed++, round: s * 0.22, chips: 16, rough: 0.05, step: 0.14 });
    }

    // Doorway: quoins, and an arch of wedges over it.
    for (const s of [-1, 1]) for (let k = 0; k < 5; k++) {
      const w = k % 2 ? 0.27 : 0.4;
      const x = s * (DOOR.half + w / 2);
      const a = Math.asin(x / MID);
      stones.block(stoneAt(a, MID + 0.01, FLOOR - 0.06 + (k + 0.5) * 0.3), w, 0.29, 0.76, { seed: seed++, round: 0.03, chips: 6, tint: 1.12 });
    }
    for (let i = 0; i < 11; i++) {
      const t = ((i + 0.5) / 11) * Math.PI;
      const [x, y] = [-Math.cos(t) * (DOOR.half + 0.15), DOOR.spring + Math.sin(t) * (DOOR.rise + 0.15)];
      const key = i === 5;
      stones.block(stand(x, y + (key ? 0.03 : 0), Math.sqrt(MID * MID - x * x) + (key ? 0.04 : 0.01), Math.asin(x / MID), 0, Math.atan2(Math.cos(t), Math.sin(t) * 0.88)), key ? 0.3 : 0.25, key ? 0.42 : 0.33, 0.78, { seed: seed++, round: 0.028, chips: 5, tint: 1.12 });
    }
    // Threshold, worn hollow, and the step below it.
    stones.block(stand(0, FLOOR - 0.075, 3.34), 1.6, 0.16, 0.86, { seed: 901, round: 0.04, chips: 5, rough: 0.02, tint: 1.1, age: -0.3 });
    stones.block(stand(0.05, CRAG_TOP - 0.03, 4.02, 0.05), 1.95, 0.15, 0.62, { seed: 902, round: 0.05, chips: 8, rough: 0.02, tint: 1, age: -0.1 });

    // A little shingled hood keeps the rain off whoever is looking for the key.
    this.hood(wood, r);

    const panes: THREE.BufferGeometry[] = [];
    for (const w of windows) this.window(w, stones, metal, panes, () => seed++, age(w.y));

    // Corbels carry the parapet out over the wall, and the weather has had its share of the merlons.
    const N = 26;
    for (let i = 0; i < N; i++) stones.block(stoneAt(((i + 0.5) / N) * Math.PI * 2, OUT + 0.02, roof - 0.62, 0, (r() - 0.5) * 0.05), 0.24 + r() * 0.05, 0.3, 0.5, { seed: seed++, round: 0.06, chips: 5, age: age(roof) });
    const ring = (n: number, y: number, h: number, R: number, d: number, keep: (a: number, i: number) => boolean, turn = 0, sink = 0) => {
      const w = (Math.PI * 2 * R) / n;
      for (let i = 0; i < n; i++) {
        const a = ((i + turn) / n) * Math.PI * 2;
        if (keep(a, i)) stones.block(stoneAt(a, R + (r() - 0.5) * 0.04, y + h / 2 - r() * sink, (r() - 0.5) * 0.04, (r() - 0.5) * 0.04), w * 1.0, h * (1 - r() * 0.05), d * (0.94 + r() * 0.1), { seed: seed++, round: 0.035, chips: 7, age: age(roof) });
      }
    };
    const offPlank = (a: number) => Math.sin(a) * PLANK.x + Math.cos(a) * PLANK.z < 0.955;
    ring(30, roof - 0.49, 0.2, 3.62, 0.5, () => true);
    ring(28, roof - 0.3, 0.32, 3.55, 0.52, () => true, 0.5);
    ring(32, roof + 0.01, 0.27, 3.52, 0.46, offPlank);
    ring(30, roof + 0.27, 0.1, 3.52, 0.54, (a) => offPlank(a), 0.5, 0.02);
    for (const [y, h] of [[0.36, 0.24], [0.59, 0.21]]) ring(26, roof + y, h, 3.52, 0.42, (a, i) => offPlank(a) && i % 13 % 4 < 2 && (y < 0.5 ? i !== 9 : ![9, 4, 18].includes(i)), 0, 0.03);
    ring(26, roof + 0.79, 0.09, 3.52, 0.5, (a, i) => offPlank(a) && i % 13 % 4 < 2 && ![9, 17, 4, 18, 0].includes(i), 0, 0.03);

    this.deck(wood, metal, roof, r);
    this.gear(wood, metal, cord, stones, lit, roof, r);
    this.ivy(wall, holes, top, built);

    this.shape.add(
      new THREE.Mesh(stones.build(), this.stone), new THREE.Mesh(wood.build(), this.wood), new THREE.Mesh(metal.build(), this.iron),
      new THREE.Mesh(cord.build(), this.cloth), new THREE.Mesh(merge(panes), this.pane), new THREE.Mesh(merge(lit), this.glow), this.pennant,
    );
    const hang = [
      { at: stand(this.lamp.x, this.lamp.y - 0.12, this.lamp.z, 0.7, 0, 0, 1.15) },
      { at: stand(1.12, DOOR.spring + 0.02, 3.68, -0.5) },
    ];
    this.shape.add(...strew(this.lantern, hang, { outside: true }), ...strew(this.bucket, [{ at: stand(...this.hook.toArray(), 0.5) }], { outside: true }));
  }

  private readonly hook = new THREE.Vector3();

  private hood(wood: Masonry, r: () => number) {
    const y = DOOR.spring + DOOR.rise + 0.55;
    const z = 3.5;
    const PITCH = 0.72;
    for (const s of [-1, 1]) {
      wood.block(stand(s * 0.98, y + 0.06, z + 0.29, 0, PITCH), 0.09, 0.1, 0.86, { seed: 21 + s, round: 0.015, chips: 4, grain: 2, color: OAK });
      wood.add(tube([V(s * 0.98, y - 0.66, z + 0.05), V(s * 0.98, y - 0.42, z + 0.18), V(s * 0.98, y - 0.2, z + 0.5)], 0.04, 0.035, 7, 8, [0.2, 0.5]), OAK);
    }
    for (let row = 0; row < 7; row++) for (let i = 0; i < 12; i++) {
      if ((row === 6 && i === 8) || (row === 3 && i === 2)) continue;
      const w = 0.15 + r() * 0.05;
      const k = 0.7 + r() * 0.6;
      const x = -1.05 + (i + (row % 2) * 0.5) * 0.185;
      const out = 0.62 - row * 0.095;
      wood.block(stand(x, y + 0.36 - out * 0.877, z + out + (r() - 0.5) * 0.02, (r() - 0.5) * 0.06, PITCH - 0.06 + r() * 0.07, (r() - 0.5) * 0.05), w, 0.02, 0.27, { seed: row * 20 + i, round: 0.006, chips: 3, rough: 0.004, grain: 2, color: GREYED.map((c) => c * k) as unknown as Rgb });
    }
  }

  private window(w: Window, stones: Masonry, metal: Masonry, panes: THREE.BufferGeometry[], seed: () => number, age: number) {
    const [x, z] = [Math.sin(w.a), Math.cos(w.a)];
    const put = (side: number, y: number, R: number) => stand(x * R + z * side, w.y + y, z * R - x * side, w.a);
    const o = { round: 0.026, chips: 5, age, tint: 1.15 };
    for (const s of [-1, 1]) for (const k of [0, 1, 2]) {
      const wide = (k + (s > 0 ? 1 : 0)) % 2 ? 0.15 : 0.23;
      stones.block(put(s * (w.w / 2 + wide / 2), (k - 1) * (w.h / 3), MID + 0.02), wide, w.h / 3 - 0.008, 0.72, { ...o, seed: seed() });
    }
    stones.block(put(0, w.h / 2 + 0.1, MID + 0.03), w.w + 0.42, 0.21, 0.76, { ...o, seed: seed(), chips: 8 });
    stones.block(put(0, -w.h / 2 - 0.07, MID + 0.07), w.w + 0.36, 0.13, 0.84, { ...o, seed: seed(), chips: 8 });
    panes.push(new THREE.PlaneGeometry(w.w + 0.02, w.h + 0.02).applyMatrix4(put(0, 0, MID - 0.02)));
    for (const s of [-1, 1]) metal.add(new THREE.CylinderGeometry(0.011, 0.011, w.h, 6), IRON, put(s * w.w * 0.17, 0, MID + 0.16));
    for (const y of [-0.26, 0, 0.26]) metal.add(new THREE.CylinderGeometry(0.009, 0.009, w.w, 6).rotateZ(Math.PI / 2), IRON, put(0, y, MID + 0.16));
  }

  /** Boards laid by someone who was not a carpenter, and the plank that sticks out over nothing. */
  private deck(wood: Masonry, metal: Masonry, roof: number, r: () => number) {
    for (let x = -3.32; x < 3.32;) {
      const w = 0.19 + r() * 0.12;
      const mid = x + w / 2;
      const half = Math.sqrt(Math.max(0, 3.32 ** 2 - mid * mid));
      const joints = [-half, (r() - 0.5) * half * 1.2, half];
      for (let i = 0; i < 2; i++) {
        const [z0, z1] = [joints[i], joints[i + 1]];
        if (z1 - z0 < 0.12) continue;
        const k = 0.65 + r() * 0.7;
        wood.block(stand(mid, roof - 0.045 + (r() - 0.5) * 0.012, (z0 + z1) / 2, 0, (r() - 0.5) * 0.004, (r() - 0.5) * 0.025), w - 0.014, 0.07, z1 - z0 - 0.012, { seed: Math.round(mid * 97) + i * 5000, round: 0.009, chips: 2, rough: 0.004, grain: 2, color: GREYED.map((c) => c * k) as unknown as Rgb });
        for (const e of [z0 + 0.07, z1 - 0.07]) metal.add(new THREE.SphereGeometry(0.011, 6, 4).scale(1, 0.4, 1), IRON, stand(mid + (r() - 0.5) * w * 0.5, roof - 0.006, e));
      }
      x += w;
    }
    for (const s of [-1, 1]) wood.block(stand(s * 0.36, roof - 0.115, -4.55), 0.09, 0.1, 3.1, { seed: 31 + s, round: 0.014, chips: 5, grain: 2, color: OAK });
    for (let i = 0; i < 12; i++) {
      const k = 0.7 + r() * 0.6;
      wood.block(stand((r() - 0.5) * 0.06, roof - 0.035, -3.35 - i * 0.235, (r() - 0.5) * 0.07, 0, (r() - 0.5) * 0.03), 0.98 + (r() - 0.5) * 0.12, 0.05, 0.215, { seed: i + 300, round: 0.01, chips: 4, rough: 0.006, grain: 0, color: GREYED.map((c) => c * k) as unknown as Rgb });
    }
    for (const s of [-1, 1]) wood.add(tube([V(s * 0.4, roof - 0.17, -5.7), V(s * 0.4, roof - 0.95, -4.55), V(s * 0.4, roof - 1.6, -3.5)], 0.055, 0.065, 8, 8, [0.3, 0.5]), OAK);
  }

  private gear(wood: Masonry, metal: Masonry, cord: Masonry, stones: Masonry, lit: THREE.BufferGeometry[], roof: number, r: () => number) {
    // Hatch.
    const h = ROOM.hatch;
    for (let i = 0; i < 4; i++) wood.block(stand(h.x - 0.31 + i * 0.205, roof + 0.03, h.z), 0.195, 0.05, 0.84, { seed: 70 + i, round: 0.01, chips: 2, grain: 2, color: TARRED.map((c) => c * (1.4 + r() * 0.5)) as unknown as Rgb });
    for (const s of [-1, 1]) metal.add(new THREE.BoxGeometry(0.8, 0.014, 0.05), IRON, stand(h.x, roof + 0.06, h.z + s * 0.28));
    metal.add(new THREE.TorusGeometry(0.055, 0.009, 6, 18).rotateX(Math.PI / 2), IRON, stand(h.x + 0.26, roof + 0.072, h.z));

    // Lamp post.
    const [lx, lz] = [2.72, 1.2];
    this.lamp.set(2.2, roof + 1.72, 1.2);
    wood.add(tube([V(lx, roof - 0.05, lz), V(lx + 0.03, roof + 1, lz), V(lx - 0.02, roof + 1.9, lz + 0.01), V(lx - 0.16, roof + 2.24, lz), V(2.2, roof + 2.24, 1.2)], 0.065, 0.032, 9, 18, [0.3, 0.5]), OAK);
    metal.add(tube([V(2.2, roof + 2.24, 1.2), V(2.2, roof + 2.17, 1.2)], 0.007, 0.007, 5, 2), IRON);
    lit.push(flame(this.lamp.x, this.lamp.y - 0.04, this.lamp.z, 3), flame(this.porch.x, this.porch.y - 0.04, this.porch.z, 2.4));
    metal.add(tube([V(1.1, DOOR.spring + 0.62, 3.46), V(1.12, DOOR.spring + 0.68, 3.6), V(1.12, DOOR.spring + 0.52, 3.68)], 0.012, 0.009, 6, 8), IRON);

    // Telescope, always pointed at the same thing.
    const eye = V(1.78, roof + 1.18, -1.5);
    for (let i = 0; i < 3; i++) wood.add(tube([V(eye.x, eye.y - 0.08, eye.z), V(eye.x + Math.sin(i * 2.1 + 0.4) * 0.36, roof, eye.z + Math.cos(i * 2.1 + 0.4) * 0.36)], 0.026, 0.02, 7, 3, [0.2, 0.5]), OAK);
    const barrel = [[0, 0.036], [0.015, 0.05], [0.05, 0.05], [0.06, 0.042], [0.32, 0.042], [0.33, 0.055], [0.37, 0.055], [0.38, 0.056], [0.7, 0.058], [0.71, 0.07], [0.75, 0.07], [0.76, 0.073], [1.08, 0.076], [1.09, 0.092], [1.16, 0.092], [1.16, 0.08], [1.1, 0.02]];
    metal.add(loft(barrel.map(([y, rx]) => ({ y: y - 0.55, rx })), 20), BRASS, stand(eye.x, eye.y, eye.z, 0.42, -0.86));
    metal.add(new THREE.CylinderGeometry(0.05, 0.06, 0.08, 12), IRON, stand(eye.x, eye.y - 0.1, eye.z));

    // Chimney, twisted a little by its own weight.
    const cx = -2.02;
    const bend = (k: number) => Math.sin(k * 0.24) * 0.13 + k * 0.012;
    for (let k = 0; k < 13; k++) for (let i = 0; i < 4; i++) {
      const w = 0.72 - k * 0.018 + (k < 2 ? 0.12 : 0);
      const a = Math.PI / 4 + k * 0.022 + i * (Math.PI / 2);
      stones.block(stand(cx + Math.sin(a) * w * 0.27 + Math.cos(a) * 0.08 + bend(k), roof + 0.02 + k * 0.215, cx + Math.cos(a) * w * 0.27 - Math.sin(a) * 0.08, a + (r() - 0.5) * 0.05), w * 0.8, 0.21, w * 0.42, { seed: 600 + k * 9 + i, round: 0.025, chips: 5, age: 0.9 });
    }
    stones.block(stand(cx + bend(13), roof + 2.82, cx, 0.95, 0, -0.05), 0.82, 0.11, 0.82, { seed: 660, round: 0.03, chips: 8 });
    stones.add(loft([{ y: 0, rx: 0.19 }, { y: 0.08, rx: 0.17 }, { y: 0.4, rx: 0.145 }, { y: 0.42, rx: 0.175 }, { y: 0.47, rx: 0.17 }, { y: 0.47, rx: 0.13 }, { y: 0.1, rx: 0.12 }], 18, { uv: [0.6, 0.5] }), [0.85, 0.4, 1], stand(cx + bend(13), roof + 2.85, cx, 0, 0.03, -0.09));
    this.smokeFrom.set(cx + bend(13), roof + 3.35, cx);

    // The hoist that brought every stone up here.
    const [hx, hz] = [Math.sin(1.62) * 3.05, Math.cos(1.62) * 3.05];
    const y = roof + 1.5;
    wood.add(tube([V(hx, roof - 0.1, hz), V(hx, roof + 0.9, hz), V(hx, y + 0.22, hz)], 0.075, 0.06, 9, 4, [0.4, 0.5]), OAK);
    wood.block(stand(hx + 0.6, y, hz), 1.9, 0.11, 0.11, { seed: 81, round: 0.016, chips: 6, grain: 0, color: OAK });
    wood.add(tube([V(hx + 0.02, roof + 0.7, hz), V(hx + 0.66, y - 0.04, hz)], 0.042, 0.042, 7, 2, [0.2, 0.5]), OAK);
    metal.add(new THREE.TorusGeometry(0.085, 0.02, 8, 20), IRON, stand(hx + 1.38, y - 0.16, hz));
    metal.add(new THREE.CylinderGeometry(0.075, 0.075, 0.03, 16).rotateX(Math.PI / 2), IRON, stand(hx + 1.38, y - 0.16, hz));
    const end = roof - 2.1;
    this.hook.set(hx + 1.47, end - 0.55, hz);
    cord.add(tube([V(hx + 1.47, y - 0.16, hz), V(hx + 1.475, (y + end) / 2, hz + 0.01), V(hx + 1.47, end, hz)], 0.012, 0.012, 6, 16, [1, 4]), [0.3, 0.24, 0.15]);
    cord.add(tube([V(hx + 1.29, y - 0.16, hz), V(hx + 0.6, y - 0.42, hz + 0.05), V(hx + 0.08, roof + 0.85, hz + 0.06)], 0.012, 0.012, 6, 16, [1, 4]), [0.3, 0.24, 0.15]);
    for (let i = 0; i < 4; i++) cord.add(new THREE.TorusGeometry(0.085, 0.013, 6, 16).rotateX(Math.PI / 2), [0.3, 0.24, 0.15], stand(hx, roof + 0.8 + i * 0.027, hz));

    wood.add(tube([V(0, roof - 0.1, 3.1), V(0.02, roof + 1.2, 3.1), V(0, roof + 2.6, 3.1)], 0.036, 0.02, 8, 5, [0.2, 0.5]), OAK);
    this.pennant.position.set(0, roof + 2.25, 3.1);
  }

  /** It started by the back step and has been climbing towards the smoke. */
  private ivy(wall: Wall, holes: Hole[], top: number, built: number) {
    const r = rng(404);
    const stems = new Masonry();
    const pos: number[] = [];
    const nor: number[] = [];
    const color: number[] = [];
    const uv: number[] = [];
    const SHAPE = [[0, 0], [0.42, -0.1], [0.5, 0.28], [0.26, 0.42], [0.2, 0.78], [0, 1.06], [-0.2, 0.78], [-0.26, 0.42], [-0.5, 0.28], [-0.42, -0.1]];
    const leaf = (p: THREE.Vector3, out: THREE.Vector3, size: number, spin: number, droop: number, tone: Rgb) => {
      const side = V(out.z, 0, -out.x).normalize();
      const down = V(0, -1, 0).addScaledVector(out, droop).normalize();
      const [cx, cy] = [Math.cos(spin), Math.sin(spin)];
      const n = side.clone().cross(down).multiplyScalar(-1);
      const pt = ([x, y]: number[]) => {
        const [u, v] = [x * cx - y * cy, x * cy + y * cx];
        return p.clone().addScaledVector(side, u * size).addScaledVector(down, v * size).addScaledVector(n, -Math.abs(x) * size * 0.3 + 0.006);
      };
      const mid = pt([0, 0.4]).addScaledVector(n, size * 0.05);
      for (let i = 0; i < SHAPE.length; i++) {
        const q = SHAPE[(i + 1) % SHAPE.length];
        const tri = [mid, pt(q), pt(SHAPE[i])];
        const f = tri[1].clone().sub(tri[0]).cross(tri[2].clone().sub(tri[0])).normalize();
        if (f.dot(n) < 0) f.negate();
        f.lerp(out, 0.35).normalize();
        tri.forEach((t, k) => { pos.push(t.x, t.y, t.z); nor.push(f.x, f.y, f.z); color.push(...tone); uv.push(k ? 1 : 0, 0); });
      }
    };
    const grow = (along: number, y: number, dir: number, life: number, thick: number, depth: number) => {
      const path: THREE.Vector3[] = [];
      for (let i = 0; i < life; i++) {
        path.push(wall(along, y, 0.03));
        const outward = wall(along, y, 1).sub(wall(along, y, 0)).normalize();
        const n = i / life > 0.12 || depth ? 3 + Math.floor(r() * 3) : 1;
        for (let k = 0; k < n; k++) {
          const [da, dy] = [(r() - 0.5) * 0.3, (r() - 0.5) * 0.24];
          if (holes.some((q) => Math.abs(along + da - q.along) < q.half(y + dy) - 0.06)) continue;
          const old = r();
          const tone: Rgb = old < 0.06 ? [0.2, 0.09, 0.03] : [0.03 + old * 0.035, 0.075 + old * 0.075, 0.022 + old * 0.016];
          leaf(wall(along + da, y + dy, 0.045 + r() * 0.09), outward, 0.06 + r() * 0.06, (r() - 0.5) * 1.5, 0.35 + r() * 0.7, tone);
        }
        dir += (r() - 0.5) * 0.7 - dir * 0.08;
        const step = 0.15;
        const [a2, y2] = [along + Math.sin(dir) * step, y + Math.cos(dir) * step];
        if (y2 > top || y2 < CRAG_TOP || holes.some((q) => Math.abs(a2 - q.along) < q.half(y2))) { dir = -dir + (r() - 0.5); continue; }
        [along, y] = [a2, y2];
        if (depth < 3 && r() < 0.13) grow(along, y, dir + (r() < 0.5 ? -1 : 1) * (0.6 + r() * 0.6), Math.floor(life * 0.5), thick * 0.6, depth + 1);
      }
      if (path.length > 2) stems.add(tube(path, thick, thick * 0.3, 5, path.length * 2, [0.2, 0.5]), TARRED);
    };
    const reach = 26 + built * 6;
    for (const [a, dir] of [[-1.25, 0.1], [-1.62, -0.2], [-2.1, 0.3], [-0.98, 0.25], [2.5, -0.1], [2.75, 0.2]]) grow(a * OUT, CRAG_TOP + 0.02, dir, Math.round(reach * (0.75 + r() * 0.5)), 0.026, 0);
    const g = new THREE.BufferGeometry();
    for (const [name, data, size] of [['position', pos, 3], ['normal', nor, 3], ['uv', uv, 2], ['color', color, 3]] as const) g.setAttribute(name, new THREE.Float32BufferAttribute(data, size));
    this.shape.add(new THREE.Mesh(g, this.leafy), new THREE.Mesh(stems.build(), this.wood));
  }

  private readonly leafy = (() => {
    const m = litMaterial({
      side: THREE.DoubleSide, shadow: false,
      vertex: 'p+=n*sin(uTime*2.3+p.x*9.+p.y*7.)*.006*uGust*uv.x;',
      fragment: 'albedo=vColor*(1.5-.5*vUv.x)*mix(.7,1.25,texture(uNoise,p.xz*.7+p.y*.5).g); rough=mix(.55,.28,uWet); thin=.35; open=.8;',
    });
    m.vertexColors = true;
    return m;
  })();

  private flag() {
    const g = new THREE.PlaneGeometry(1.5, 0.5, 14, 3);
    g.translate(0.75, 0, 0);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) * (1 - p.getX(i) * 0.6));
    const m = litMaterial({
      side: THREE.DoubleSide,
      vertex: 'float k=uv.x; vec3 o0=(modelMatrix*vec4(0.,0.,0.,1.)).xyz; vec2 w=normalize(uWind); p=o0+vec3(w.x*position.x,position.y,w.y*position.x); p+=vec3(-w.y,.4,w.x)*sin(uTime*6.-k*7.)*.16*k; p.y-=k*k*.3*(1.2-uGust);',
      fragment: 'albedo=mix(vec3(.12,.07,.3),vec3(.75,.6,.25),step(.8,abs(vUv.y*2.-1.))); albedo=mix(albedo,vec3(.9,.86,.7),step(length((vUv-vec2(.2,.5))*vec2(3.,1.)),.28)*step(.2,length((vUv-vec2(.25,.55))*vec2(3.,1.)))); thin=.5;',
    });
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    return mesh;
  }

  update(time: number, brewing: THREE.Color) {
    const night = U.uNight.value;
    // Only from inside or through the doorway is there any of the room to see.
    const eye = U.uEye.value;
    this.room.visible = Math.hypot(eye.x, eye.z) < 3.5 || (eye.z > Math.abs(eye.x) * 0.3 && Math.hypot(eye.x, eye.z) < 60);
    this.pane.uniforms.uLit.value = (1.3 + night * 2.6) * (1 + Math.sin(time * 9) * 0.03 + Math.sin(time * 23) * 0.02);
    this.glow.userData.glow.value = 2.2 + Math.sin(time * 9) * 0.25 + Math.sin(time * 23) * 0.15;
    this.brew.uniforms.uTint.value.lerp(brewing, 0.05);
    this.brew.userData.glow.value = 0.6 + Math.sin(time * 2.3) * 0.15;
  }
}

/** A flame like a drop, standing on x, y, z. */
export const flame = (x: number, y: number, z: number, k = 1) =>
  at(tinted(loft([{ y: 0, rx: 0.003 }, { y: 0.012, rx: 0.0085 }, { y: 0.03, rx: 0.005 }, { y: 0.046, rx: 0.0004 }], 8, { smooth: 3 }).scale(k, k, k), [1, 0.55, 0.18]), x, y, z);

/** Old leaded panes: firelight from outside, and from inside the pale day. */
const glassMaterial = () => litMaterial({
  side: THREE.DoubleSide, shadow: false, uniforms: { uLit: { value: 1 } }, head: 'uniform float uLit;',
  fragment: /* glsl */ `
    vec2 q=vUv*vec2(4.,7.); vec2 d=vec2(q.x+q.y,q.x-q.y)*.72; vec2 cell=floor(d), e=abs(fract(d)-.5);
    vec2 w=fwidth(d); float fine=max(max(w.x,w.y),.0001), lead=mix(1.-smoothstep(0.,1.,(.5-max(e.x,e.y)-.035)/fine*.5),.25,smoothstep(.12,.5,fine));
    float quirk=hash12(cell+floor(p.xz*2.)); vec4 wave=texture(uNoise,vUv*.6+cell*.13);
    float within=step(length(uEye.xz),3.2);
    n=normalize(n+vec3(wave.g-.5,wave.b-.5,wave.r-.5)*.35+(quirk-.5)*.12);
    vec3 fire=mix(vec3(1.,.36,.09),vec3(1.,.62,.26),wave.g)*mix(.55,1.25,quirk)*(1.15-length(vUv-vec2(.5,.35))*.9)*uLit;
    glow=mix(fire,uHorizon*mix(.5,.95,quirk),within)*(1.-lead);
    albedo=vec3(.03); metal=0.; rough=mix(.12,.5,lead);`,
});
