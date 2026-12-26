import * as THREE from 'three';
import { clamp01, mix } from '../core/math';
import type { Rgb } from './kit';

/** How far a point is from a surface, less than nothing inside it. */
export type Field = (x: number, y: number, z: number) => number;
type P = readonly [number, number, number];

export const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Joins two forms as clay does, with a fillet about `k` wide. */
export const meld = (a: number, b: number, k: number) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * h * k / 6;
};
export const carve = (a: number, hole: number, k: number) => -meld(-a, hole, k);

export const all = (k: number, ...fields: Field[]): Field => (x, y, z) => {
  let d = fields[0](x, y, z);
  for (let i = 1; i < fields.length; i++) d = meld(d, fields[i](x, y, z), k);
  return d;
};

/** An egg, turned by yaw, pitch and roll. */
export const egg = ([cx, cy, cz]: P, [rx, ry, rz]: P, turn: P = [0, 0, 0]): Field => {
  const m = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...turn, 'YXZ'))).transpose().elements;
  return (x, y, z) => {
    x -= cx; y -= cy; z -= cz;
    const a = m[0] * x + m[3] * y + m[6] * z;
    const b = m[1] * x + m[4] * y + m[7] * z;
    const c = m[2] * x + m[5] * y + m[8] * z;
    const p = a / rx, q = b / ry, r = c / rz;
    const k0 = Math.sqrt(p * p + q * q + r * r);
    const k1 = Math.sqrt((p / rx) ** 2 + (q / ry) ** 2 + (r / rz) ** 2);
    return k1 < 1e-6 ? -Math.min(rx, ry, rz) : (k0 * (k0 - 1)) / k1;
  };
};

/** A limb through points that each have their own thickness. */
export const limb = (points: readonly (readonly [number, number, number, number])[], k = 0.004): Field => {
  const parts = points.slice(1).map(([bx, by, bz, br], i) => {
    const [ax, ay, az, ar] = points[i];
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    return { ax, ay, az, ar, ux, uy, uz, br, long: 1 / (ux * ux + uy * uy + uz * uz) };
  });
  return (x, y, z) => {
    let d = 1e9;
    for (const { ax, ay, az, ar, ux, uy, uz, br, long } of parts) {
      const px = x - ax, py = y - ay, pz = z - az;
      const t = clamp01((px * ux + py * uy + pz * uz) * long);
      const qx = px - ux * t, qy = py - uy * t, qz = pz - uz * t;
      d = meld(d, Math.sqrt(qx * qx + qy * qy + qz * qz) - mix(ar, br, t), k);
    }
    return d;
  };
};

/** The skin of a field, as evenly spaced triangles `cell` across, lying on it exactly. */
export function skin(f: Field, lo: P, hi: P, cell: number): THREE.BufferGeometry {
  const B = 4;
  const n = [0, 1, 2].map((i) => Math.ceil((hi[i] - lo[i]) / cell / B) * B + 1);
  const [nx, ny, nz] = n;
  const id = (i: number, j: number, k: number) => i + nx * (j + ny * k);
  const value = new Float32Array(nx * ny * nz).fill(1e9);
  const near: number[] = [];
  const at = (i: number, a: number) => lo[a] + i * cell;
  for (let k = 0; k < nz - 1; k += B) for (let j = 0; j < ny - 1; j += B) for (let i = 0; i < nx - 1; i += B)
    if (Math.abs(f(at(i + B / 2, 0), at(j + B / 2, 1), at(k + B / 2, 2))) < cell * B * 1.5) {
      near.push(i, j, k);
      for (let c = 0; c <= B; c++) for (let b = 0; b <= B; b++) for (let a = 0; a <= B; a++) {
        const q = id(i + a, j + b, k + c);
        if (value[q] === 1e9) value[q] = f(at(i + a, 0), at(j + b, 1), at(k + c, 2));
      }
    }
  const vertex = new Map<number, number>();
  const pos: number[] = [];
  const nor: number[] = [];
  const e = cell * 0.35;
  const slope = V(0, 0, 0);
  const lean = (x: number, y: number, z: number, d: number) => slope.set(f(x + e, y, z) - d, f(x, y + e, z) - d, f(x, y, z + e) - d).divideScalar(e);
  const eachCell = (visit: (i: number, j: number, k: number) => void) => {
    for (let q = 0; q < near.length; q += 3) for (let c = 0; c < B; c++) for (let b = 0; b < B; b++) for (let a = 0; a < B; a++) visit(near[q] + a, near[q + 1] + b, near[q + 2] + c);
  };
  const step = [1, nx, nx * ny];
  eachCell((i, j, k) => {
    // Nearly every cell lies wholly within or without.
    const first = id(i, j, k);
    const inside = value[first] < 0;
    if (value[first + 1] < 0 === inside && value[first + nx] < 0 === inside && value[first + nx + 1] < 0 === inside && value[first + step[2]] < 0 === inside
      && value[first + step[2] + 1] < 0 === inside && value[first + step[2] + nx] < 0 === inside && value[first + step[2] + nx + 1] < 0 === inside) return;
    let [sx, sy, sz, hits] = [0, 0, 0, 0];
    for (let axis = 0; axis < 3; axis++) for (let s = 0; s < 4; s++) {
      const o = [0, 0, 0];
      o[(axis + 1) % 3] = s & 1;
      o[(axis + 2) % 3] = s >> 1;
      const a = value[id(i + o[0], j + o[1], k + o[2])];
      const p = [...o];
      p[axis] = 1;
      const b = value[id(i + p[0], j + p[1], k + p[2])];
      if (a < 0 === b < 0) continue;
      o[axis] = a / (a - b);
      sx += o[0]; sy += o[1]; sz += o[2]; hits++;
    }
    if (!hits) return;
    let [x, y, z] = [at(i + sx / hits, 0), at(j + sy / hits, 1), at(k + sz / hits, 2)];
    for (let r = 0; r < 1; r++) {
      const d = f(x, y, z);
      const g = lean(x, y, z, d);
      const s = Math.max(-cell, Math.min(cell, d / Math.max(0.2, g.lengthSq())));
      x -= g.x * s; y -= g.y * s; z -= g.z * s;
    }
    const g = lean(x, y, z, f(x, y, z)).normalize();
    vertex.set(id(i, j, k), pos.length / 3);
    pos.push(x, y, z);
    nor.push(g.x, g.y, g.z);
  });
  const index: number[] = [];
  eachCell((i, j, k) => {
    const first = id(i, j, k);
    const here = value[first] < 0;
    for (let axis = 0; axis < 3; axis++) {
      if (value[first + step[axis]] < 0 === here) continue;
      const q = [[1, 1], [0, 1], [0, 0], [1, 0]].map(([a, b]) => {
        const c = [i, j, k];
        c[(axis + 1) % 3] -= a;
        c[(axis + 2) % 3] -= b;
        return vertex.get(id(c[0], c[1], c[2]));
      });
      if (q.some((v) => v === undefined)) continue;
      const [a, b, c, d] = q as number[];
      if (here) index.push(a, b, c, a, c, d);
      else index.push(a, c, b, a, d, c);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
  g.setIndex(index);
  return g;
}

/** Gives every point a colour from where it is and which way it faces. */
export function painted(g: THREE.BufferGeometry, f: (p: THREE.Vector3, n: THREE.Vector3) => Rgb): THREE.BufferGeometry {
  const p = V(0, 0, 0);
  const n = V(0, 0, 0);
  const count = g.attributes.position.count;
  const out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) out.set(f(p.fromBufferAttribute(g.attributes.position, i), n.fromBufferAttribute(g.attributes.normal, i)), i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(out, 3));
  return g;
}

export const blend3 = (a: Rgb, b: Rgb, t: number): Rgb => [mix(a[0], b[0], t), mix(a[1], b[1], t), mix(a[2], b[2], t)];

export interface SheetOptions {
  cols: number;
  rows: number;
  /** Joined to itself round `u`. */
  closed?: boolean;
  /** Turned so that the outside is the other face. */
  flip?: boolean;
  uv?: (u: number, v: number) => readonly [number, number];
}

/** A smooth sheet from a drawing of it: `u` and `v` run from 0 to 1. */
export function sheet(o: SheetOptions, f: (u: number, v: number) => THREE.Vector3): THREE.BufferGeometry {
  const { cols, rows, closed, flip, uv = (u, v) => [u, v] } = o;
  const pos: number[] = [];
  const uvs: number[] = [];
  const index: number[] = [];
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
    const p = f(closed ? (i % cols) / cols : i / cols, j / rows);
    pos.push(p.x, p.y, p.z);
    uvs.push(...uv(i / cols, j / rows));
    if (i === cols || j === rows) continue;
    const [a, b, c, d] = [j * (cols + 1) + i, j * (cols + 1) + i + 1, (j + 1) * (cols + 1) + i, (j + 1) * (cols + 1) + i + 1];
    if (flip) index.push(a, c, b, b, c, d);
    else index.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(index);
  g.computeVertexNormals();
  if (closed) {
    const n = g.attributes.normal;
    for (let j = 0; j <= rows; j++) {
      const [a, b] = [j * (cols + 1), j * (cols + 1) + cols];
      const q = V(n.getX(a) + n.getX(b), n.getY(a) + n.getY(b), n.getZ(a) + n.getZ(b)).normalize();
      n.setXYZ(a, q.x, q.y, q.z);
      n.setXYZ(b, q.x, q.y, q.z);
    }
  }
  return g;
}

/** Eases through [where, ...values] rows. */
export const along = (rows: readonly (readonly number[])[], k: number): number[] => {
  let i = 0;
  while (i < rows.length - 2 && k > rows[i + 1][0]) i++;
  const [a, b] = [rows[i], rows[i + 1]];
  const p = rows[Math.max(0, i - 1)];
  const q = rows[Math.min(rows.length - 1, i + 2)];
  const t = clamp01((k - a[0]) / (b[0] - a[0]));
  return a.slice(1).map((v, c) => {
    const [y0, y1, y2, y3] = [p[c + 1], v, b[c + 1], q[c + 1]];
    return 0.5 * (2 * y1 + (y2 - y0) * t + (2 * y0 - 5 * y1 + 4 * y2 - y3) * t * t + (3 * y1 - y0 - 3 * y2 + y3) * t * t * t);
  });
};
