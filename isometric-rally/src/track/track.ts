import * as THREE from 'three';
import type { Bounds, Track, TrackControlPoint, TrackDef, TrackQuery, TrackSample } from '../core/types';
import { jumpLip } from './jumps';

const STEP = 0.5;
/** The nearest lookup hashes 2 m chords and then rescans a window of the 0.5 m table,
 * which keeps the candidate set small without losing table accuracy. */
const HASH_STRIDE = 4;
const CURVATURE_WINDOW = 4;
const FINE_CELL = 16;
const COARSE_CELL = 64;
/** The steepest extra grade a lip adds, matching the old fixed 10 m run-up. */
const MAX_ADDED = 0.125;
/** Base grade plus the lip's added grade must stay under 18%. */
const GRADE_CAP = 0.178;
const DROP = 1.6;
/** A token crest lip still has to leave a 3 m drop on the shallower landings. */
const MIN_LIP = 1.1;

function smoothstep01(t: number): number {
  const x = t < 0 ? 0 : t > 1 ? 1 : t;
  return x * x * (3 - 2 * x);
}

function centripetal(
  p0: number, p1: number, p2: number, p3: number,
  t0: number, t1: number, t2: number, t3: number, t: number,
): number {
  const a1 = ((t1 - t) * p0 + (t - t0) * p1) / (t1 - t0);
  const a2 = ((t2 - t) * p1 + (t - t1) * p2) / (t2 - t1);
  const a3 = ((t3 - t) * p2 + (t - t2) * p3) / (t3 - t2);
  const b1 = ((t2 - t) * a1 + (t - t0) * a2) / (t2 - t0);
  const b2 = ((t3 - t) * a2 + (t - t1) * a3) / (t3 - t1);
  return ((t2 - t) * b1 + (t - t1) * b2) / (t2 - t1);
}

function knot(a: TrackControlPoint, b: TrackControlPoint): number {
  const d = Math.hypot(b.x - a.x, b.z - a.z);
  return Math.max(1e-4, Math.sqrt(d));
}

function dropFace(d: number, rise: number): number {
  if (rise <= 0 || d <= 0 || d >= DROP) return 0;
  return rise * (1 - d / DROP);
}

interface Centreline {
  px: Float64Array;
  py: Float64Array;
  pz: Float64Array;
  pw: Float64Array;
  hx: Float64Array;
  hz: Float64Array;
  tx: Float64Array;
  ty: Float64Array;
  tz: Float64Array;
  curvature: Float64Array;
  step: number;
  length: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

function buildCentreline(def: TrackDef): Centreline {
  const pts = def.controlPoints;
  const n = pts.length;
  if (n < 3) throw new Error('createTrack needs at least 3 control points');

  const widths = pts.map((p) => p.width ?? def.defaultWidth);
  const xs: number[] = [];
  const ys: number[] = [];
  const zs: number[] = [];
  const ws: number[] = [];
  const pointIndex = new Array<number>(n);

  for (let seg = 0; seg < n; seg++) {
    const i0 = (seg - 1 + n) % n;
    const i1 = seg;
    const i2 = (seg + 1) % n;
    const i3 = (seg + 2) % n;
    const p0 = pts[i0];
    const p1 = pts[i1];
    const p2 = pts[i2];
    const p3 = pts[i3];

    const t0 = 0;
    const t1 = t0 + knot(p0, p1);
    const t2 = t1 + knot(p1, p2);
    const t3 = t2 + knot(p2, p3);

    const chord = Math.hypot(p2.x - p1.x, p2.z - p1.z);
    const steps = Math.max(8, Math.min(4096, Math.ceil(chord / 0.2)));
    pointIndex[seg] = xs.length;

    for (let k = 0; k < steps; k++) {
      const u = k / steps;
      const t = t1 + (t2 - t1) * u;
      xs.push(centripetal(p0.x, p1.x, p2.x, p3.x, t0, t1, t2, t3, t));
      ys.push(centripetal(p0.y, p1.y, p2.y, p3.y, t0, t1, t2, t3, t));
      zs.push(centripetal(p0.z, p1.z, p2.z, p3.z, t0, t1, t2, t3, t));
      const w0 = widths[i1];
      ws.push(w0 + (widths[i2] - w0) * smoothstep01(u));
    }
  }
  xs.push(xs[0]);
  ys.push(ys[0]);
  zs.push(zs[0]);
  ws.push(ws[0]);

  const nd = xs.length;
  const cum = new Float64Array(nd);
  for (let k = 1; k < nd; k++) {
    cum[k] = cum[k - 1] + Math.hypot(xs[k] - xs[k - 1], zs[k] - zs[k - 1]);
  }
  const length = cum[nd - 1];

  const grades = new Float64Array(nd - 1);
  for (let k = 0; k < nd - 1; k++) {
    grades[k] = (ys[k + 1] - ys[k]) / Math.max(1e-6, cum[k + 1] - cum[k]);
  }

  const rings = nd - 1;
  const added = new Float64Array(nd);
  for (let seg = 0; seg < n; seg++) {
    const rise = jumpLip(def, seg);
    if (rise <= 0) continue;
    const lip = Math.max(rise, MIN_LIP);
    const iLip = pointIndex[seg];
    const sj = cum[iLip];

    // Fill whatever gradient headroom the base road leaves, walking back from the lip:
    // added grade = min(12.5%, 18% − base grade). A steep approach therefore stretches
    // the ramp instead of letting base grade + lip exceed 18%, while a gentle lip stays
    // as sharp as the old fixed 10 m run-up.
    const back: { index: number; avail: number }[] = [{ index: iLip, avail: 0 }];
    let avail = 0;
    let k = (iLip - 1 + rings) % rings;
    for (let guard = 0; guard < rings && avail < lip; guard++) {
      const g = Math.min(MAX_ADDED, Math.max(0, GRADE_CAP - grades[k]!));
      avail += g * (cum[k + 1] - cum[k]);
      back.push({ index: k, avail });
      if (avail >= lip) break;
      k = (k - 1 + rings) % rings;
    }
    const built = Math.min(lip, avail);
    for (const point of back) {
      added[point.index] += Math.max(0, built - point.avail);
    }
    // The far side of the lip falls back to the base road over DROP metres.
    for (let j = 0; j < nd; j++) {
      let d = cum[j] - sj;
      if (d > length / 2) d -= length;
      else if (d < -length / 2) d += length;
      added[j] += dropFace(d, built);
    }
  }
  for (let k = 0; k < nd; k++) ys[k] += added[k];

  const base = Math.max(8, Math.ceil(length / STEP));
  const count = base + ((HASH_STRIDE - (base % HASH_STRIDE)) % HASH_STRIDE);
  const step = length / count;
  const px = new Float64Array(count);
  const py = new Float64Array(count);
  const pz = new Float64Array(count);
  const pw = new Float64Array(count);

  let k = 0;
  for (let i = 0; i < count; i++) {
    const s = i * step;
    while (k + 1 < nd - 1 && cum[k + 1] < s) k++;
    const span = cum[k + 1] - cum[k];
    const f = span > 1e-9 ? (s - cum[k]) / span : 0;
    px[i] = xs[k] + (xs[k + 1] - xs[k]) * f;
    py[i] = ys[k] + (ys[k + 1] - ys[k]) * f;
    pz[i] = zs[k] + (zs[k + 1] - zs[k]) * f;
    pw[i] = ws[k] + (ws[k + 1] - ws[k]) * f;
  }

  const hx = new Float64Array(count);
  const hz = new Float64Array(count);
  const tx = new Float64Array(count);
  const ty = new Float64Array(count);
  const tz = new Float64Array(count);
  const rawK = new Float64Array(count);

  for (let i = 0; i < count; i++) {
    const a = (i - 1 + count) % count;
    const b = (i + 1) % count;
    const dx = px[b] - px[a];
    const dy = py[b] - py[a];
    const dz = pz[b] - pz[a];
    const len = Math.hypot(dx, dy, dz) || 1;
    tx[i] = dx / len;
    ty[i] = dy / len;
    tz[i] = dz / len;
    const hl = Math.hypot(dx, dz) || 1;
    hx[i] = dx / hl;
    hz[i] = dz / hl;
  }
  for (let i = 0; i < count; i++) {
    const a = (i - 1 + count) % count;
    const b = (i + 1) % count;
    const cross = hx[a] * hz[b] - hz[a] * hx[b];
    const dot = hx[a] * hx[b] + hz[a] * hz[b];
    rawK[i] = -Math.atan2(cross, dot) / (2 * step);
  }

  const radius = Math.min(Math.floor((count - 1) / 2), Math.round(CURVATURE_WINDOW / step));
  const curvature = new Float64Array(count);
  if (radius <= 0) {
    curvature.set(rawK);
  } else {
    const prefix = new Float64Array(count + 1);
    for (let i = 0; i < count; i++) prefix[i + 1] = prefix[i] + rawK[i];
    const total = prefix[count];
    const window = 2 * radius + 1;
    for (let i = 0; i < count; i++) {
      let sum = 0;
      const start = i - radius;
      if (start >= 0 && start + window <= count) {
        sum = prefix[start + window] - prefix[start];
      } else {
        for (let j = -radius; j <= radius; j++) {
          sum += rawK[((i + j) % count + count) % count];
        }
      }
      curvature[i] = sum / window;
    }
    if (count <= window) {
      const mean = total / count;
      curvature.fill(mean);
    }
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < count; i++) {
    if (px[i] < minX) minX = px[i];
    if (px[i] > maxX) maxX = px[i];
    if (pz[i] < minZ) minZ = pz[i];
    if (pz[i] > maxZ) maxZ = pz[i];
  }

  return { px, py, pz, pw, hx, hz, tx, ty, tz, curvature, step, length, minX, maxX, minZ, maxZ };
}

interface NearestLookup {
  (x: number, z: number, out: TrackQuery): TrackQuery;
}

function buildNearest(line: Centreline): NearestLookup {
  const { px, py, pz, pw, hx, hz, step, length } = line;
  const count = px.length;
  const segments = count / HASH_STRIDE;

  const gw = Math.max(1, Math.ceil((line.maxX - line.minX) / FINE_CELL) + 1);
  const gh = Math.max(1, Math.ceil((line.maxZ - line.minZ) / FINE_CELL) + 1);
  const cells = gw * gh;

  const segX0 = new Float64Array(segments);
  const segZ0 = new Float64Array(segments);
  const segDX = new Float64Array(segments);
  const segDZ = new Float64Array(segments);
  const segInv = new Float64Array(segments);
  const segAX = new Int32Array(segments);
  const segBX = new Int32Array(segments);
  const segAZ = new Int32Array(segments);
  const segBZ = new Int32Array(segments);
  for (let seg = 0; seg < segments; seg++) {
    const a = seg * HASH_STRIDE;
    const b = a + HASH_STRIDE === count ? 0 : a + HASH_STRIDE;
    const dx = px[b] - px[a];
    const dz = pz[b] - pz[a];
    segX0[seg] = px[a];
    segZ0[seg] = pz[a];
    segDX[seg] = dx;
    segDZ[seg] = dz;
    const len2 = dx * dx + dz * dz;
    segInv[seg] = len2 > 1e-12 ? 1 / len2 : 0;
    const ax = Math.floor((Math.min(px[a], px[b]) - line.minX) / FINE_CELL);
    const bx = Math.floor((Math.max(px[a], px[b]) - line.minX) / FINE_CELL);
    const az = Math.floor((Math.min(pz[a], pz[b]) - line.minZ) / FINE_CELL);
    const bz = Math.floor((Math.max(pz[a], pz[b]) - line.minZ) / FINE_CELL);
    segAX[seg] = Math.min(gw - 1, Math.max(0, ax));
    segBX[seg] = Math.min(gw - 1, Math.max(0, bx));
    segAZ[seg] = Math.min(gh - 1, Math.max(0, az));
    segBZ[seg] = Math.min(gh - 1, Math.max(0, bz));
  }

  const counts = new Int32Array(cells);
  for (let seg = 0; seg < segments; seg++) {
    for (let b = segAZ[seg]; b <= segBZ[seg]; b++) {
      for (let a = segAX[seg]; a <= segBX[seg]; a++) counts[b * gw + a]++;
    }
  }

  const starts = new Int32Array(cells + 1);
  for (let c = 0; c < cells; c++) starts[c + 1] = starts[c] + counts[c];
  const list = new Int32Array(starts[cells]);
  const fill = starts.slice(0, cells);
  for (let seg = 0; seg < segments; seg++) {
    for (let b = segAZ[seg]; b <= segBZ[seg]; b++) {
      for (let a = segAX[seg]; a <= segBX[seg]; a++) list[fill[b * gw + a]++] = seg;
    }
  }

  const cw = Math.ceil(gw / 4);
  const ch = Math.ceil(gh / 4);
  const coarseCounts = new Int32Array(cw * ch);
  for (let b = 0; b < gh; b++) {
    for (let a = 0; a < gw; a++) {
      if (starts[b * gw + a + 1] > starts[b * gw + a]) coarseCounts[(b >> 2) * cw + (a >> 2)]++;
    }
  }
  const coarseStarts = new Int32Array(cw * ch + 1);
  for (let c = 0; c < cw * ch; c++) coarseStarts[c + 1] = coarseStarts[c] + coarseCounts[c];
  const coarseList = new Int32Array(coarseStarts[cw * ch]);
  const coarseFill = coarseStarts.slice(0, cw * ch);
  for (let b = 0; b < gh; b++) {
    for (let a = 0; a < gw; a++) {
      const cell = b * gw + a;
      if (starts[cell + 1] > starts[cell]) coarseList[coarseFill[(b >> 2) * cw + (a >> 2)]++] = cell;
    }
  }

  let qx = 0;
  let qz = 0;
  let bestD2 = Infinity;
  let bestSeg = 0;
  let bestT = 0;

  const visit = (a: number, b: number): void => {
    if (a < 0 || b < 0 || a >= cw || b >= ch) return;
    const coarse = b * cw + a;
    for (let i = coarseStarts[coarse]; i < coarseStarts[coarse + 1]; i++) {
      const cell = coarseList[i];
      const ca = cell % gw;
      const cb = (cell - ca) / gw;
      const ddx = Math.max(0, line.minX + ca * FINE_CELL - qx, qx - line.minX - (ca + 1) * FINE_CELL);
      const ddz = Math.max(0, line.minZ + cb * FINE_CELL - qz, qz - line.minZ - (cb + 1) * FINE_CELL);
      if (ddx * ddx + ddz * ddz >= bestD2) continue;
      for (let j = starts[cell]; j < starts[cell + 1]; j++) {
        const seg = list[j];
        const x0 = segX0[seg];
        const z0 = segZ0[seg];
        const dx = segDX[seg];
        const dz = segDZ[seg];
        let t = ((qx - x0) * dx + (qz - z0) * dz) * segInv[seg];
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const cx = x0 + dx * t;
        const cz = z0 + dz * t;
        const d2 = (qx - cx) * (qx - cx) + (qz - cz) * (qz - cz);
        if (d2 < bestD2) {
          bestD2 = d2;
          bestSeg = seg;
          bestT = t;
        }
      }
    }
  };

  const refineFrom = -HASH_STRIDE;
  const refineTo = 2 * HASH_STRIDE;

  return (x: number, z: number, out: TrackQuery): TrackQuery => {
    qx = x;
    qz = z;
    bestD2 = Infinity;
    bestSeg = 0;
    bestT = 0;

    const ci = Math.floor((x - line.minX) / COARSE_CELL);
    const cj = Math.floor((z - line.minZ) / COARSE_CELL);

    for (let ring = 0; ring <= cw + ch; ring++) {
      if (ring === 0) {
        visit(ci, cj);
      } else {
        const a0 = ci - ring;
        const a1 = ci + ring;
        const b0 = cj - ring;
        const b1 = cj + ring;
        for (let a = a0; a <= a1; a++) {
          visit(a, b0);
          visit(a, b1);
        }
        for (let b = b0 + 1; b < b1; b++) {
          visit(a0, b);
          visit(a1, b);
        }
      }
      if (ring >= cw + ch) break;
      const margin = Math.min(
        x - (line.minX + (ci - ring) * COARSE_CELL),
        line.minX + (ci + ring + 1) * COARSE_CELL - x,
        z - (line.minZ + (cj - ring) * COARSE_CELL),
        line.minZ + (cj + ring + 1) * COARSE_CELL - z,
      );
      if (bestD2 <= margin * margin) break;
    }

    const base = bestSeg * HASH_STRIDE + bestT * HASH_STRIDE;
    let fineSeg = -1;
    let fineT = 0;
    let fineX = 0;
    let fineZ = 0;
    let fineD2 = Infinity;
    for (let k = refineFrom; k < refineTo; k++) {
      let i = Math.floor(base + k) % count;
      if (i < 0) i += count;
      const i1 = i + 1 === count ? 0 : i + 1;
      const x0 = px[i];
      const z0 = pz[i];
      const dx = px[i1] - x0;
      const dz = pz[i1] - z0;
      const len2 = dx * dx + dz * dz;
      let t = len2 > 1e-12 ? ((x - x0) * dx + (z - z0) * dz) / len2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const cx = x0 + dx * t;
      const cz = z0 + dz * t;
      const d2 = (x - cx) * (x - cx) + (z - cz) * (z - cz);
      if (d2 < fineD2) {
        fineD2 = d2;
        fineSeg = i;
        fineT = t;
        fineX = cx;
        fineZ = cz;
      }
    }

    const a = fineSeg < 0 ? bestSeg * HASH_STRIDE : fineSeg;
    const b = a + 1 === count ? 0 : a + 1;
    let s = (a + fineT) * step;
    if (s >= length) s -= length;
    else if (s < 0) s += length;

    out.s = s;
    out.dist = Math.sqrt(fineD2);
    out.lateral = (x - fineX) * -hz[a] + (z - fineZ) * hx[a];
    out.roadY = py[a] + (py[b] - py[a]) * fineT;
    out.width = pw[a] + (pw[b] - pw[a]) * fineT;
    return out;
  };
}

export function createTrack(def: TrackDef): Track {
  const line = buildCentreline(def);
  const nearestInto = buildNearest(line);
  const { px, py, pz, pw, hx, hz, tx, ty, tz, curvature, step, length } = line;
  const count = px.length;

  const sampleInto = (s: number, out: TrackSample): TrackSample => {
    let x = s % length;
    if (x < 0) x += length;
    const f = x / step;
    let i0 = Math.floor(f);
    let t = f - i0;
    if (i0 >= count) {
      i0 = count - 1;
      t = 1;
    }
    const i1 = (i0 + 1) % count;

    const phx = hx[i0] + (hx[i1] - hx[i0]) * t;
    const phz = hz[i0] + (hz[i1] - hz[i0]) * t;
    const hl = Math.hypot(phx, phz) || 1;

    const tvx = tx[i0] + (tx[i1] - tx[i0]) * t;
    const tvy = ty[i0] + (ty[i1] - ty[i0]) * t;
    const tvz = tz[i0] + (tz[i1] - tz[i0]) * t;
    const tl = Math.hypot(tvx, tvy, tvz) || 1;

    out.s = x;
    out.pos.set(
      px[i0] + (px[i1] - px[i0]) * t,
      py[i0] + (py[i1] - py[i0]) * t,
      pz[i0] + (pz[i1] - pz[i0]) * t,
    );
    out.tangent.set(tvx / tl, tvy / tl, tvz / tl);
    out.right.set(-phz / hl, 0, phx / hl);
    out.width = pw[i0] + (pw[i1] - pw[i0]) * t;
    out.curvature = curvature[i0] + (curvature[i1] - curvature[i0]) * t;
    return out;
  };

  const sample = (s: number): TrackSample =>
    sampleInto(s, {
      s: 0,
      pos: new THREE.Vector3(),
      tangent: new THREE.Vector3(),
      right: new THREE.Vector3(),
      width: 0,
      curvature: 0,
    });

  const nearest = (x: number, z: number): TrackQuery =>
    nearestInto(x, z, { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 });

  return {
    length,
    sample,
    sampleInto,
    nearest,
    nearestInto,
    bounds(pad: number): Bounds {
      return {
        minX: line.minX - pad,
        maxX: line.maxX + pad,
        minZ: line.minZ - pad,
        maxZ: line.maxZ + pad,
      };
    },
  };
}
