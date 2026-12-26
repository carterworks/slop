import { clamp, clamp01, fbm, mix, noise2, ridged, smooth } from '../core/math';
import { BOG, DESERT, GORGE, HOME_TRAIL, PASS_TRAIL, PILLAR_R, RIVER, SNOW_TRAIL, TOWER, place, type Pt } from './places';

export const CELL = 2.5;
export const SIZE = 1025;
export const ORIGIN_X = -1000;
export const ORIGIN_Z = -1280;
export const SPAN = CELL * (SIZE - 1);
export const DRY = -1000;

interface Near {
  d: number;
  y: number;
  /** 0 at the start of the line, 1 at its end. */
  t: number;
}

function nearLine(line: readonly Pt[], x: number, z: number): Near {
  // Asked hundreds of thousands of times while the valley is made, so it keeps to plain sums.
  let [least, at, along] = [Infinity, 1, 0];
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const px = x - a[0];
    const pz = z - a[1];
    const k = clamp01((px * dx + pz * dz) / (dx * dx + dz * dz));
    const qx = px - dx * k;
    const qz = pz - dz * k;
    const d = qx * qx + qz * qz;
    if (d < least) { least = d; at = i; along = k; }
  }
  const [from, to] = [line[at - 1][2], line[at][2]];
  return { d: Math.sqrt(least), y: from + (to - from) * along, t: (at - 1 + along) / (line.length - 1) };
}

const inBox = (line: readonly Pt[], pad: number) => {
  const xs = line.map((p) => p[0]);
  const zs = line.map((p) => p[1]);
  const [x0, x1, z0, z1] = [Math.min(...xs) - pad, Math.max(...xs) + pad, Math.min(...zs) - pad, Math.max(...zs) + pad];
  return (x: number, z: number) => x > x0 && x < x1 && z > z0 && z < z1;
};

const nearRiver = inBox(RIVER, 60);
const nearSnowTrail = inBox(SNOW_TRAIL, 50);
const nearPass = inBox(PASS_TRAIL, 90);
const nearHome = inBox(HOME_TRAIL, 34);
const nearGorge = inBox(GORGE, 50);
const ice = place('ice');
const pillar = place('gorge');

export const pathDistance = (x: number, z: number) => (nearHome(x, z) ? nearLine(HOME_TRAIL, x, z).d : Infinity);

export const CRAG_TOP = 100;
export const riverWidth = (t: number) => 3.2 + t * 3.6;

/** Height of bare ground, before it is baked into the grid. */
function rawHeight(x: number, z: number): number {
  const warp = fbm(x * 0.0021, z * 0.0021, 3, 5) * 130;
  const r = Math.hypot(x, z * 0.94);
  const rough = fbm(x * 0.021, z * 0.021, 3, 9);
  let h = 42 + fbm(x * 0.0055, z * 0.0055, 4, 1) * 17 + rough * 3.2;

  const rise = smooth(520, 1010, r + warp);
  if (rise > 0) h += rise * (105 + ridged(x * 0.0026, z * 0.0026, 5, 31) * 330) + rise * rough * 14;

  const dd = Math.hypot(x - DESERT.x, (z - DESERT.z) * 1.05) + warp * 0.35;
  const desert = 1 - smooth(DESERT.r * 0.72, DESERT.r * 1.12, dd);
  if (desert > 0) {
    const dune = 1 - Math.abs(noise2(x * 0.011 + z * 0.004, z * 0.02, 77));
    h = mix(h, DESERT.level + dune * dune * 9 + fbm(x * 0.03, z * 0.03, 2, 3) * 1.4, desert);
    const flat = 1 - smooth(18, 60, Math.hypot(x - place('font').x, z - place('font').z));
    h = mix(h, DESERT.level + 3, flat);
  }

  const shoulder = 1 - smooth(55, 170, Math.hypot(x - ice.x, z - ice.z));
  if (shoulder > 0) h = mix(h, 186 + rough * 2.5, shoulder);

  if (nearPass(x, z)) {
    const p = nearLine(PASS_TRAIL, x, z);
    h = mix(p.y + rough * 1.2, h, smooth(7, 80, p.d));
  }
  if (nearSnowTrail(x, z)) {
    const p = nearLine(SNOW_TRAIL, x, z);
    h = mix(p.y + rough * 0.5, h, smooth(4, 26, p.d));
  }

  const crag = Math.hypot(x, z);
  if (crag < 150) {
    const lumps = fbm(x * 0.05, z * 0.05, 3, 13) * 6 * smooth(14, 40, crag) * (1 - smooth(90, 140, crag));
    h = mix(CRAG_TOP, h, smooth(13, 128, crag)) + lumps;
    if (nearHome(x, z)) {
      const p = nearLine(HOME_TRAIL, x, z);
      // An old sunken lane: its banks turn back whatever rolls against them.
      const banks = 1.5 * smooth(2.5, 7, p.d) * smooth(0, 0.06, p.t) * smooth(1, 0.94, p.t);
      h = mix(p.y + rough * 0.3, h, smooth(7, 30, p.d)) + banks * (1 - smooth(8, 16, p.d));
    }
    if (crag < 13) h = CRAG_TOP;
  }

  const bog = Math.hypot(x - BOG.x, z - BOG.z) + warp * 0.12;
  if (bog < BOG.r * 1.5) {
    const hummock = fbm(x * 0.07, z * 0.07, 3, 41) * 3.1 + 0.25;
    h = mix(BOG.level + hummock, h, smooth(BOG.r * 0.75, BOG.r * 1.45, bog));
    // A ring of deep water keeps the shrine an island whatever the hummocks do.
    const from = Math.hypot(x - BOG.x, z - BOG.z);
    if (from < 40) h = mix(BOG.level + 0.9, mix(BOG.level - 2.6, h, smooth(24, 38, from)), smooth(6, 10, from));
  }

  if (nearRiver(x, z)) {
    const p = nearLine(RIVER, x, z);
    const w = riverWidth(p.t);
    // Riffles every sixty metres or so, shallow enough for a bunny to wade.
    const ford = smooth(0.55, 0.95, Math.sin(p.t * 108));
    const bed = p.y - mix(1.05, 0.36, ford) + fbm(x * 0.11, z * 0.11, 2, 51) * 0.4;
    if (p.d < w + 46) h = mix(bed, Math.max(h, mix(p.y + 0.5, h, smooth(w, w + 40, p.d))), smooth(w * 0.55, w + 3.5, p.d));
  }

  if (nearGorge(x, z)) {
    const p = nearLine(GORGE, x, z);
    const taper = smooth(0, 0.3, p.t) * (1 - smooth(0.7, 1, p.t));
    const wide = 13.5 + noise2(x * 0.06, z * 0.06, 61) * 1.6;
    h -= taper * 27 * (1 - smooth(wide * 0.72, wide + 1.8, p.d));
    const pd = Math.hypot(x - pillar.x, z - pillar.z);
    if (pd < PILLAR_R + 5) h = mix(GORGE_RIM, h, smooth(PILLAR_R, PILLAR_R + 2.6, pd));
    // Both landings of the fallen bridge sit level with the pillar's top.
    const lip = Math.max(Math.abs(Math.abs(x - pillar.x) - 21) - 5, Math.abs(z - pillar.z) - 6);
    if (lip < 12) h = mix(GORGE_RIM, h, smooth(0, 12, lip));
  }
  return h;
}

export const GORGE_RIM = 49;

export class Land {
  readonly height = new Float32Array(SIZE * SIZE);
  /** Snow, sand, trodden earth, canopy cover. */
  readonly cover = new Uint8Array(SIZE * SIZE * 4);
  readonly normal = new Uint8Array(SIZE * SIZE * 4);

  constructor() {
    for (let j = 0; j < SIZE; j++)
      for (let i = 0; i < SIZE; i++) this.height[j * SIZE + i] = rawHeight(ORIGIN_X + i * CELL, ORIGIN_Z + j * CELL);
    this.dress();
  }

  private dress() {
    const { height, cover, normal } = this;
    for (let j = 0; j < SIZE; j++) {
      for (let i = 0; i < SIZE; i++) {
        const at = j * SIZE + i;
        const x = ORIGIN_X + i * CELL;
        const z = ORIGIN_Z + j * CELL;
        const h = height[at];
        const dx = height[at + (i < SIZE - 1 ? 1 : 0)] - height[at - (i > 0 ? 1 : 0)];
        const dz = height[at + (j < SIZE - 1 ? SIZE : 0)] - height[at - (j > 0 ? SIZE : 0)];
        const l = Math.hypot(dx, 2 * CELL, dz);
        normal[at * 4] = (-dx / l) * 127 + 128;
        normal[at * 4 + 1] = ((2 * CELL) / l) * 255;
        normal[at * 4 + 2] = (-dz / l) * 127 + 128;
        normal[at * 4 + 3] = 255;
        const up = (2 * CELL) / l;
        const patchy = fbm(x * 0.013, z * 0.013, 3, 71);
        const dd = Math.hypot(x - DESERT.x, z - DESERT.z);
        const sand = 1 - smooth(DESERT.r * 0.85, DESERT.r * 1.45, dd + patchy * 90);
        const snow = smooth(150, 190, h + patchy * 34) * smooth(0.55, 0.78, up) * (1 - sand);
        let earth = 0;
        if (nearSnowTrail(x, z)) earth = Math.max(earth, 1 - smooth(1.2, 3.4, nearLine(SNOW_TRAIL, x, z).d + patchy * 2));
        if (nearHome(x, z)) earth = Math.max(earth, 1 - smooth(1.4, 4, nearLine(HOME_TRAIL, x, z).d + patchy * 2));
        if (nearPass(x, z)) earth = Math.max(earth, 1 - smooth(1.6, 4.2, nearLine(PASS_TRAIL, x, z).d + patchy * 2));
        if (nearRiver(x, z)) {
          const p = nearLine(RIVER, x, z);
          earth = Math.max(earth, 1 - smooth(riverWidth(p.t), riverWidth(p.t) + 5, p.d));
        }
        const crag = Math.hypot(x - TOWER.x, z - TOWER.z);
        earth = Math.max(earth, (1 - smooth(3, 9, crag)) * 0.7);
        cover[at * 4] = snow * 255;
        cover[at * 4 + 1] = sand * 255;
        cover[at * 4 + 2] = earth * 255;
      }
    }
  }

  heightAt(x: number, z: number): number {
    const fx = clamp((x - ORIGIN_X) / CELL, 0, SIZE - 1.001);
    const fz = clamp((z - ORIGIN_Z) / CELL, 0, SIZE - 1.001);
    const i = fx | 0;
    const j = fz | 0;
    const u = fx - i;
    const v = fz - j;
    const at = j * SIZE + i;
    const h = this.height;
    return (h[at] * (1 - u) + h[at + 1] * u) * (1 - v) + (h[at + SIZE] * (1 - u) + h[at + SIZE + 1] * u) * v;
  }

  /** Metres climbed per metre walked, at the steepest. */
  slopeAt(x: number, z: number): number {
    const e = 1.25;
    return Math.hypot(this.heightAt(x + e, z) - this.heightAt(x - e, z), this.heightAt(x, z + e) - this.heightAt(x, z - e)) / (2 * e);
  }

  coverAt(x: number, z: number, channel: 0 | 1 | 2 | 3): number {
    const i = clamp(Math.round((x - ORIGIN_X) / CELL), 0, SIZE - 1);
    const j = clamp(Math.round((z - ORIGIN_Z) / CELL), 0, SIZE - 1);
    return this.cover[(j * SIZE + i) * 4 + channel] / 255;
  }

  /** Height of the water's surface here, or `DRY`. */
  waterAt(x: number, z: number): number {
    const bog = Math.hypot(x - BOG.x, z - BOG.z);
    if (bog < BOG.r * 1.25) return BOG.level;
    if (!nearRiver(x, z)) return DRY;
    const p = nearLine(RIVER, x, z);
    return p.d < riverWidth(p.t) + 3 ? p.y : DRY;
  }

  depthAt(x: number, z: number): number {
    return this.waterAt(x, z) - this.heightAt(x, z);
  }

  riverDistance(x: number, z: number): number {
    if (Math.hypot(x - BOG.x, z - BOG.z) < BOG.r) return 0;
    return nearRiver(x, z) ? nearLine(RIVER, x, z).d : Infinity;
  }
}
