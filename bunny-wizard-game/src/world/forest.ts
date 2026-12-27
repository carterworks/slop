import { fbm, hash2, noise2, smooth } from '../core/math';
import { BOG, DESERT, HOME_TRAIL, PASS_TRAIL, PLACES, SNOW_TRAIL } from './places';
import { Spots } from './spots';
import { CELL, ORIGIN_X, ORIGIN_Z, SIZE, SPAN, type Land } from './land';

/** Giant fir, spreading maple, mountain spruce, bare snag. */
export type TreeKind = 0 | 1 | 2 | 3;

export interface Tree {
  x: number;
  y: number;
  z: number;
  kind: TreeKind;
  /** Multiplies the model, which is built at full size. */
  scale: number;
  yaw: number;
  tint: number;
}

export interface Rock {
  x: number;
  y: number;
  z: number;
  r: number;
  yaw: number;
  squash: number;
  mossy: number;
}

export interface Log {
  x: number;
  y: number;
  z: number;
  r: number;
  half: number;
  yaw: number;
  tilt: number;
}

/** Model sizes at scale 1. `trunk` is the radius at a bunny's height. */
export const TREE_SIZE = [
  { height: 42, trunk: 1.35, crown: 7.5 },
  { height: 25, trunk: 0.95, crown: 9.5 },
  { height: 17, trunk: 0.34, crown: 3.2 },
  { height: 15, trunk: 0.8, crown: 2 },
] as const;

const BUCKET = 32;
const BUCKETS = Math.ceil(SPAN / BUCKET);

export class Forest {
  readonly trees: Tree[] = [];
  readonly rocks: Rock[] = [];
  readonly logs: Log[] = [];
  readonly spots: Spots;
  private readonly buckets: Tree[][] = Array.from({ length: BUCKETS * BUCKETS }, () => []);

  constructor(private readonly land: Land) {
    this.spots = new Spots(land);
    this.plant();
    this.strew();
    this.shade();
  }

  /** 0 in the open, 1 where the wood is thickest. */
  density(x: number, z: number): number {
    const open = fbm(x * 0.0085, z * 0.0085, 3, 201);
    let d = smooth(-0.33, 0.02, open);
    d *= smooth(26, 95, Math.hypot(x, z));
    for (const p of PLACES) d *= smooth(p.clear * 0.8, p.clear * 1.35, Math.hypot(x - p.x, z - p.z));
    d *= smooth(3, 9, this.land.riverDistance(x, z)) * 0.999 + 0.001;
    const bog = Math.hypot(x - BOG.x, z - BOG.z);
    if (bog < BOG.r) d = 0.3 * smooth(30, 50, bog);
    d *= smooth(DESERT.r * 0.95, DESERT.r * 1.5, Math.hypot(x - DESERT.x, z - DESERT.z));
    d *= 1 - this.land.coverAt(x, z, 2);
    return d * this.spots.room(x, z);
  }

  private onTrail(x: number, z: number) {
    for (const line of [SNOW_TRAIL, PASS_TRAIL, HOME_TRAIL])
      for (let i = 1; i < line.length; i++) {
        const [ax, az] = line[i - 1];
        const [bx, bz] = line[i];
        const k = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2)));
        if (Math.hypot(x - ax - (bx - ax) * k, z - az - (bz - az) * k) < 5) return true;
      }
    return false;
  }

  private plant() {
    const step = 8.5;
    const n = Math.floor(SPAN / step);
    for (let j = 1; j < n; j++) {
      for (let i = 1; i < n; i++) {
        const x = ORIGIN_X + (i + (hash2(i, j, 1) - 0.5) * 0.86) * step;
        const z = ORIGIN_Z + (j + (hash2(i, j, 2) - 0.5) * 0.86) * step;
        const y = this.land.heightAt(x, z);
        const treeline = 196 + noise2(x * 0.01, z * 0.01, 5) * 28;
        if (y > treeline) continue;
        const slope = this.land.slopeAt(x, z);
        if (slope > 1.25) continue;
        const high = smooth(82, 128, y + noise2(x * 0.02, z * 0.02, 8) * 12) * smooth(120, 200, Math.hypot(x, z));
        const d = this.density(x, z);
        const pick = hash2(i, j, 3);
        if (pick > d * (high > 0.5 ? 0.92 : 0.66)) continue;
        if (this.land.depthAt(x, z) > 0.05 || this.onTrail(x, z)) continue;
        const what = hash2(i, j, 4);
        const bog = Math.hypot(x - BOG.x, z - BOG.z) < BOG.r;
        const maples = noise2(x * 0.009, z * 0.009, 15) > 0.18;
        const kind: TreeKind = bog ? (what < 0.6 ? 3 : 2) : high > 0.4 + what * 0.35 ? 2 : what < 0.045 ? 3 : (maples ? what < 0.6 : what < 0.13) ? 1 : what > 0.84 ? 2 : 0;
        const size = hash2(i, j, 5);
        const tree: Tree = {
          x, z, kind,
          y: y - slope * TREE_SIZE[kind].trunk * 0.8 - 0.1,
          scale: 0.68 + size * size * 0.62,
          yaw: hash2(i, j, 6) * Math.PI * 2,
          tint: hash2(i, j, 7),
        };
        this.trees.push(tree);
        this.bucket(x, z)?.push(tree);
      }
    }
  }

  private strew() {
    const step = 19;
    const n = Math.floor(SPAN / step);
    for (let j = 1; j < n; j++) {
      for (let i = 1; i < n; i++) {
        const x = ORIGIN_X + (i + hash2(i, j, 21) - 0.5) * step;
        const z = ORIGIN_Z + (j + hash2(i, j, 22) - 0.5) * step;
        if (Math.hypot(x, z) < 16 || Math.hypot(x, z) > 1500) continue;
        if (PLACES.some((p) => Math.hypot(x - p.x, z - p.z) < p.clear * 0.8) || this.onTrail(x, z) || !this.spots.room(x, z)) continue;
        const y = this.land.heightAt(x, z);
        const what = hash2(i, j, 23);
        const size = hash2(i, j, 24);
        const wood = this.density(x, z);
        const wet = this.land.riverDistance(x, z) < 12;
        if (what < (wet ? 0.55 : 0.2 + smooth(0.3, 0.9, this.land.slopeAt(x, z)) * 0.3)) {
          const r = 0.45 + size * size * size * 3;
          this.rocks.push({ x, z, y: y - r * 0.22, r, yaw: size * 40, squash: 0.62 + hash2(i, j, 25) * 0.3, mossy: smooth(180, 120, y) });
        } else if (what > 0.72 && wood > 0.55 && y < 120 && !wet && this.land.slopeAt(x, z) < 0.45) {
          const half = 4 + size * 7;
          const yaw = hash2(i, j, 26) * Math.PI;
          const dx = Math.cos(yaw) * half;
          const dz = -Math.sin(yaw) * half;
          const a = this.land.heightAt(x - dx, z - dz);
          const b = this.land.heightAt(x + dx, z + dz);
          const r = 0.4 + hash2(i, j, 27) * 0.5;
          this.logs.push({ x, z, y: Math.max((a + b) / 2, y) + r * 0.55, r, half, yaw, tilt: Math.atan2(b - a, half * 2) });
        }
      }
    }
  }

  /** Writes how much sky the crowns hide into the land's cover map. */
  private shade() {
    const sum = new Float32Array(SIZE * SIZE);
    for (const t of this.trees) {
      const reach = TREE_SIZE[t.kind].crown * t.scale;
      const ci = (t.x - ORIGIN_X) / CELL;
      const cj = (t.z - ORIGIN_Z) / CELL;
      const cells = reach / CELL;
      for (let j = Math.max(0, Math.ceil(cj - cells)); j <= Math.min(SIZE - 1, cj + cells); j++)
        for (let i = Math.max(0, Math.ceil(ci - cells)); i <= Math.min(SIZE - 1, ci + cells); i++) {
          const d = Math.hypot(i - ci, j - cj) / cells;
          if (d < 1) sum[j * SIZE + i] += (1 - d * d) * (t.kind === 3 ? 0.2 : 0.75);
        }
    }
    for (let k = 0; k < sum.length; k++) this.land.cover[k * 4 + 3] = Math.min(1, sum[k]) * 255;
  }

  private bucket(x: number, z: number): Tree[] | undefined {
    const i = Math.floor((x - ORIGIN_X) / BUCKET);
    const j = Math.floor((z - ORIGIN_Z) / BUCKET);
    return i < 0 || j < 0 || i >= BUCKETS || j >= BUCKETS ? undefined : this.buckets[j * BUCKETS + i];
  }

  /** Visits every tree whose bucket touches the circle, so some lie a little outside it. */
  near(x: number, z: number, r: number, visit: (t: Tree) => void) {
    for (let j = Math.floor((z - r - ORIGIN_Z) / BUCKET); j <= Math.floor((z + r - ORIGIN_Z) / BUCKET); j++)
      for (let i = Math.floor((x - r - ORIGIN_X) / BUCKET); i <= Math.floor((x + r - ORIGIN_X) / BUCKET); i++) {
        if (i < 0 || j < 0 || i >= BUCKETS || j >= BUCKETS) continue;
        for (const t of this.buckets[j * BUCKETS + i]) visit(t);
      }
  }
}
