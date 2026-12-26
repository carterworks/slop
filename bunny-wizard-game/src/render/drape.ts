import * as THREE from 'three';
import { clamp } from '../core/math';
import { tinted, type Rgb } from './kit';

export interface Capsule { a: THREE.Vector3; b: THREE.Vector3; ra: number; rb: number;
  /** For limbs the cloth goes round: however they got there, it comes out on the side it was cut for. */
  within?: boolean }

export interface DrapeOptions {
  cols: number;
  rows: number;
  /** Joined to itself, like a skirt. */
  closed?: boolean;
  /** Where it hangs before anything moves it: `u` round, `v` down from where it is sewn on. */
  rest: (u: number, v: number) => THREE.Vector3;
  /** Metres round and down, for the weave. The hem is at zero. */
  size: [number, number];
  dye: Rgb;
  /** How strongly it keeps the shape it was cut in, 0 to 1. */
  body?: number;
  /** How much of the wind it catches. */
  sail?: number;
}

const FINE = 2;

/** Cloth that really hangs: a net of points sewn along its top edge, moved in the wearer's own space. */
export class Drape {
  readonly mesh: THREE.Mesh;
  private readonly at: Float32Array;
  private readonly was: Float32Array;
  private readonly rest: Float32Array;
  /** Pairs of places in `at`, then how far apart they rest and how firmly they are held there. */
  private readonly pairs: Uint32Array;
  private readonly holds: Float32Array;
  private readonly wide: number;
  private readonly tall: number;
  private readonly mid: Float32Array;
  private clock = 0;

  constructor(private readonly o: DrapeOptions, material: THREE.ShaderMaterial) {
    const { cols, rows, closed = false } = o;
    const n = cols * rows;
    this.rest = new Float32Array(n * 3);
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) o.rest(i / (closed ? cols : cols - 1), j / (rows - 1)).toArray(this.rest, (j * cols + i) * 3);
    this.at = this.rest.slice();
    this.was = this.rest.slice();
    const pairs: number[] = [];
    const holds: number[] = [];
    const tie = (i: number, j: number, di: number, dj: number, k: number) => {
      if (j + dj >= rows || (!closed && (i + di >= cols || i + di < 0))) return;
      const [a, b] = [j * cols + i, (j + dj) * cols + ((i + di + cols) % cols)];
      if (a < cols && b < cols) return;
      pairs.push(a * 3, b * 3);
      holds.push(Math.hypot(...[0, 1, 2].map((q) => this.rest[a * 3 + q] - this.rest[b * 3 + q])), k);
    };
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      tie(i, j, 0, 1, 1); tie(i, j, 1, 0, 0.9); tie(i, j, 1, 1, 0.35); tie(i, j, -1, 1, 0.35); tie(i, j, 2, 0, 0.12); tie(i, j, 0, 2, 0.1);
    }
    this.pairs = Uint32Array.from(pairs);
    this.holds = Float32Array.from(holds);
    this.wide = (closed ? cols : cols - 1) * FINE + 1;
    this.tall = (rows - 1) * FINE + 1;
    this.mid = new Float32Array(this.wide * rows * 3);
    const g = new THREE.BufferGeometry();
    const uv: number[] = [];
    const index: number[] = [];
    for (let j = 0; j < this.tall; j++) for (let i = 0; i < this.wide; i++) {
      uv.push((i / (this.wide - 1)) * o.size[0], (1 - j / (this.tall - 1)) * o.size[1]);
      if (i < this.wide - 1 && j < this.tall - 1) {
        const q = j * this.wide + i;
        index.push(q, q + this.wide, q + 1, q + 1, q + this.wide, q + this.wide + 1);
      }
    }
    for (const k of ['position', 'normal']) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(this.wide * this.tall * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(index);
    this.mesh = new THREE.Mesh(tinted(g, o.dye), material);
    this.mesh.frustumCulled = false;
    this.smooth();
  }

  /** `sewn` carries the top edge from where it rested; the pull and the wind are already in the wearer's space. */
  update(dt: number, sewn: THREE.Matrix4, pull: THREE.Vector3, wind: THREE.Vector3, body: Capsule[]) {
    const { cols, rows, closed = false, sail = 1 } = this.o;
    const { at, was, rest } = this;
    const m = sewn.elements;
    this.clock += dt;
    const h = clamp(dt, 0.001, 1 / 40);
    const keep = this.o.body ?? 0.02;
    const [px, py, pz] = [pull.x * h * h, pull.y * h * h, pull.z * h * h];
    const catches = sail * h * h;
    const ripple = this.clock * 9;
    const flap = this.clock * 15.7;
    // Plain numbers from here on: this runs tens of thousands of times a frame.
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
      const q = (j * cols + i) * 3;
      const rx = rest[q], ry = rest[q + 1], rz = rest[q + 2];
      const hx = m[0] * rx + m[4] * ry + m[8] * rz + m[12];
      const hy = m[1] * rx + m[5] * ry + m[9] * rz + m[13];
      const hz = m[2] * rx + m[6] * ry + m[10] * rz + m[14];
      if (j === 0) { at[q] = was[q] = hx; at[q + 1] = was[q + 1] = hy; at[q + 2] = was[q + 2] = hz; continue; }
      const left = (j * cols + (closed ? (i + cols - 1) % cols : Math.max(0, i - 1))) * 3;
      const right = (j * cols + (closed ? (i + 1) % cols : Math.min(cols - 1, i + 1))) * 3;
      const above = q - cols * 3;
      const ax = at[right] - at[left], ay = at[right + 1] - at[left + 1], az = at[right + 2] - at[left + 2];
      const x = at[q], y = at[q + 1], z = at[q + 2];
      const bx = x - at[above], by = y - at[above + 1], bz = z - at[above + 2];
      const nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
      const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      const gusty = 1 + 0.55 * Math.sin(ripple - j * 0.9 + i * 0.35) + 0.35 * Math.sin(flap + i * 0.8 - j * 0.5);
      const face = ((nx * wind.x + ny * wind.y + nz * wind.z) * gusty * 5) / (l * l);
      const slack = keep * (1 - (0.75 * j) / (rows - 1));
      at[q] = x + clamp((x - was[q]) * 0.965, -0.05, 0.05) + px + (nx * face + wind.x * 0.7) * catches + (hx - x) * slack;
      at[q + 1] = y + clamp((y - was[q + 1]) * 0.965, -0.05, 0.05) + py + (ny * face + wind.y * 0.7) * catches + (hy - y) * slack;
      at[q + 2] = z + clamp((z - was[q + 2]) * 0.965, -0.05, 0.05) + pz + (nz * face + wind.z * 0.7) * catches + (hz - z) * slack;
      was[q] = x; was[q + 1] = y; was[q + 2] = z;
    }
    const { pairs, holds } = this;
    const sewnTo = cols * 3;
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < pairs.length; c += 2) {
        const p = pairs[c];
        const q = pairs[c + 1];
        const fa = p < sewnTo ? 0 : 1;
        const fb = q < sewnTo ? 0 : 1;
        const dx = at[q] - at[p];
        const dy = at[q + 1] - at[p + 1];
        const dz = at[q + 2] - at[p + 2];
        const l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
        const f = (((l - holds[c]) / l) * holds[c + 1]) / (fa + fb);
        at[p] += dx * f * fa; at[p + 1] += dy * f * fa; at[p + 2] += dz * f * fa;
        at[q] -= dx * f * fb; at[q + 1] -= dy * f * fb; at[q + 2] -= dz * f * fb;
      }
      if (r % 2) for (const c of body) this.keepOut(c);
    }
    this.smooth();
  }

  private keepOut({ a, b, ra, rb, within }: Capsule) {
    const { at, rest } = this;
    const ax = a.x, ay = a.y, az = a.z;
    const ux = b.x - ax, uy = b.y - ay, uz = b.z - az;
    const long = 1 / (ux * ux + uy * uy + uz * uz);
    for (let q = this.o.cols * 3; q < at.length; q += 3) {
      const x = at[q] - ax, y = at[q + 1] - ay, z = at[q + 2] - az;
      const t = Math.max(0, Math.min(1, (x * ux + y * uy + z * uz) * long));
      const dx = x - ux * t, dy = y - uy * t, dz = z - uz * t;
      const out = ra + (rb - ra) * t;
      const far = dx * dx + dy * dy + dz * dz;
      if (within) {
        const r = Math.sqrt(rest[q] * rest[q] + rest[q + 2] * rest[q + 2]) || 1;
        const ox = rest[q] / r, oz = rest[q + 2] / r;
        const along = dx * ox + dz * oz;
        const room = out * out - far + along * along;
        if (room <= 0) continue;
        const s = Math.sqrt(room) - along;
        if (s > 0) { at[q] += ox * s; at[q + 2] += oz * s; }
      } else if (far < out * out) {
        const s = out / (Math.sqrt(far) || 1e-6) - 1;
        at[q] += dx * s; at[q + 1] += dy * s; at[q + 2] += dz * s;
      }
    }
  }

  /** The drawn cloth is twice as fine as the net, eased between its points. */
  private smooth() {
    const { cols, rows, closed = false } = this.o;
    const { wide, tall, mid, at } = this;
    const pos = this.mesh.geometry.attributes.position.array as Float32Array;
    const nor = this.mesh.geometry.attributes.normal.array as Float32Array;
    const wrap = (i: number) => (closed ? (i + cols) % cols : clamp(i, 0, cols - 1)) * 3;
    for (let i = 0; i < wide; i++) {
      const c = i >> 1;
      const p0 = wrap(c - 1), p1 = wrap(c), p2 = wrap(c + 1), p3 = wrap(c + 2);
      for (let j = 0; j < rows; j++) {
        const o = (j * wide + i) * 3;
        const row = j * cols * 3;
        for (let a = row; a < row + 3; a++) mid[o + a - row] = i & 1 ? 0.5625 * (at[p1 + a] + at[p2 + a]) - 0.0625 * (at[p0 + a] + at[p3 + a]) : at[p1 + a];
      }
    }
    const line = wide * 3;
    for (let j = 0; j < tall; j++) {
      const r = j >> 1;
      const p0 = Math.max(0, r - 1) * line, p1 = r * line, p2 = Math.min(rows - 1, r + 1) * line, p3 = Math.min(rows - 1, r + 2) * line;
      const o = j * line;
      for (let a = 0; a < line; a++) pos[o + a] = j & 1 ? 0.5625 * (mid[p1 + a] + mid[p2 + a]) - 0.0625 * (mid[p0 + a] + mid[p3 + a]) : mid[p1 + a];
    }
    for (let j = 0; j < tall; j++) for (let i = 0; i < wide; i++) {
      const o = (j * wide + i) * 3;
      const l = (j * wide + (i ? i - 1 : closed ? wide - 2 : 0)) * 3;
      const r = (j * wide + (i < wide - 1 ? i + 1 : closed ? 1 : i)) * 3;
      const u = (Math.max(0, j - 1) * wide + i) * 3;
      const d = (Math.min(tall - 1, j + 1) * wide + i) * 3;
      const ax = pos[r] - pos[l], ay = pos[r + 1] - pos[l + 1], az = pos[r + 2] - pos[l + 2];
      const bx = pos[d] - pos[u], by = pos[d + 1] - pos[u + 1], bz = pos[d + 2] - pos[u + 2];
      const nx = by * az - bz * ay, ny = bz * ax - bx * az, nz = bx * ay - by * ax;
      const s = 1 / (Math.sqrt(nx * nx + ny * ny + nz * nz) || 1);
      nor[o] = nx * s; nor[o + 1] = ny * s; nor[o + 2] = nz * s;
    }
    this.mesh.geometry.attributes.position.needsUpdate = true;
    this.mesh.geometry.attributes.normal.needsUpdate = true;
  }
}
