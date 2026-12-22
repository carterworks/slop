import { describe, expect, it } from 'vitest';
import type { TrackControlPoint, TrackDef } from '../core/types';
import { biomes } from './biomes';
import { JUMP_LIP, resolveJumps } from '../track/jumps';
import { createTrack } from '../track/track';
import { jumpSpec as forestJumps } from './biomes/forest';
import { jumpSpec as desertJumps } from './biomes/desert';
import { ALPINE_TRACK, jumpSpec as alpineJumps } from './biomes/alpine';
import type { JumpSpec } from '../track/jumps';

/**
 * Dense centreline through the control points with the same centripetal
 * Catmull-Rom the track module uses, so these checks describe the road a driver
 * actually gets rather than the polygon the data was authored from.
 */
interface DensePoint {
  x: number;
  y: number;
  z: number;
  s: number;
  /** Signed curvature (positive = left turn) averaged over ~8 m. */
  curvature: number;
  /** Turn radius from the same window; Infinity on a straight. */
  radius: number;
}

const sampleCache = new Map<TrackDef, DensePoint[]>();

function knot(a: TrackControlPoint, b: TrackControlPoint): number {
  return Math.max(1e-4, Math.sqrt(Math.hypot(b.x - a.x, b.z - a.z)));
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

function denseCentreline(def: TrackDef, step = 1): DensePoint[] {
  const cached = sampleCache.get(def);
  if (cached) return cached;
  const pts = def.controlPoints;
  const n = pts.length;
  const raw: { x: number; y: number; z: number }[] = [];
  for (let seg = 0; seg < n; seg++) {
    const p0 = pts[(seg - 1 + n) % n]!;
    const p1 = pts[seg]!;
    const p2 = pts[(seg + 1) % n]!;
    const p3 = pts[(seg + 2) % n]!;
    const t0 = 0;
    const t1 = t0 + knot(p0, p1);
    const t2 = t1 + knot(p1, p2);
    const t3 = t2 + knot(p2, p3);
    const steps = Math.max(16, Math.ceil(Math.hypot(p2.x - p1.x, p2.z - p1.z) / 0.5));
    for (let k = 0; k < steps; k++) {
      const t = t1 + (t2 - t1) * (k / steps);
      raw.push({
        x: centripetal(p0.x, p1.x, p2.x, p3.x, t0, t1, t2, t3, t),
        y: centripetal(p0.y, p1.y, p2.y, p3.y, t0, t1, t2, t3, t),
        z: centripetal(p0.z, p1.z, p2.z, p3.z, t0, t1, t2, t3, t),
      });
    }
  }
  const cum = [0];
  for (let i = 1; i < raw.length; i++) {
    cum.push(cum[i - 1]! + Math.hypot(raw[i]!.x - raw[i - 1]!.x, raw[i]!.z - raw[i - 1]!.z));
  }
  raw.push(raw[0]!);
  const total = cum[cum.length - 1]!;
  const count = Math.round(total / step);
  const out: DensePoint[] = [];
  let k = 0;
  for (let i = 0; i < count; i++) {
    const s = (i / count) * total;
    while (k + 1 < raw.length - 1 && cum[k + 1]! < s) k++;
    const span = cum[k + 1]! - cum[k]! || 1;
    const f = (s - cum[k]!) / span;
    out.push({
      x: raw[k]!.x + (raw[k + 1]!.x - raw[k]!.x) * f,
      y: raw[k]!.y + (raw[k + 1]!.y - raw[k]!.y) * f,
      z: raw[k]!.z + (raw[k + 1]!.z - raw[k]!.z) * f,
      s,
      curvature: 0,
      radius: Infinity,
    });
  }

  const window = 4;
  const length = out.length;
  for (let i = 0; i < length; i++) {
    const a = out[(i - window + length) % length]!;
    const b = out[(i + window) % length]!;
    const h1 = Math.atan2(out[i]!.z - a.z, out[i]!.x - a.x);
    const h2 = Math.atan2(b.z - out[i]!.z, b.x - out[i]!.x);
    let dh = h2 - h1;
    while (dh > Math.PI) dh -= Math.PI * 2;
    while (dh < -Math.PI) dh += Math.PI * 2;
    const span = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    out[i]!.curvature = dh / span;
    out[i]!.radius = Math.abs(dh) < 1e-6 ? Infinity : span / Math.abs(dh);
  }

  sampleCache.set(def, out);
  return out;
}

function controlSpacing(def: TrackDef): number[] {
  const pts = def.controlPoints;
  return pts.map((p, i) => {
    const q = pts[(i + 1) % pts.length]!;
    return Math.hypot(q.x - p.x, q.z - p.z);
  });
}

function arcLengthOfControlPoint(def: TrackDef, index: number): number {
  const dense = denseCentreline(def);
  const p = def.controlPoints[index]!;
  let best = 0;
  let bestD = Infinity;
  for (const q of dense) {
    const d = Math.hypot(q.x - p.x, q.z - p.z);
    if (d < bestD) {
      bestD = d;
      best = q.s;
    }
  }
  return best;
}

function at(def: TrackDef, s: number): DensePoint {
  const dense = denseCentreline(def);
  const length = dense.length;
  const i = ((Math.round(s) % length) + length) % length;
  return dense[i]!;
}

function tightSections(def: TrackDef, limit = 22): { start: number; end: number; minRadius: number }[] {
  const dense = denseCentreline(def);
  const sections: { start: number; end: number; minRadius: number }[] = [];
  let current: { start: number; end: number; minRadius: number } | null = null;
  for (const p of dense) {
    if (p.radius <= limit) {
      if (!current) current = { start: p.s, end: p.s, minRadius: p.radius };
      else {
        current.end = p.s;
        current.minRadius = Math.min(current.minRadius, p.radius);
      }
    } else if (current) {
      if (current.end - current.start > 2) sections.push(current);
      current = null;
    }
  }
  if (current) sections.push(current);
  return sections;
}

interface LayoutStats {
  length: number;
  minSpacing: number;
  maxSpacing: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY: number;
  maxY: number;
  maxSlope: number;
  minFarDistance: number;
  minMidDistance: number;
  tightest: number;
  jumps: number;
}

function measure(def: TrackDef): LayoutStats {
  const dense = denseCentreline(def);
  const spacing = controlSpacing(def);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of dense) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z);
    maxZ = Math.max(maxZ, p.z);
    minY = Math.min(minY, p.y);
    maxY = Math.max(maxY, p.y);
  }
  let maxSlope = 0;
  for (let i = 0; i < dense.length; i++) {
    const a = dense[i]!;
    const b = dense[(i + 1) % dense.length]!;
    const run = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    maxSlope = Math.max(maxSlope, Math.abs(b.y - a.y) / run);
  }
  let minFar = Infinity;
  let minMid = Infinity;
  const stride = 2;
  for (let i = 0; i < dense.length; i += stride) {
    for (let j = i + 1; j < dense.length; j += stride) {
      let ds = Math.abs(dense[i]!.s - dense[j]!.s);
      ds = Math.min(ds, dense.length - ds);
      if (ds <= 40) continue;
      const d = Math.hypot(dense[i]!.x - dense[j]!.x, dense[i]!.z - dense[j]!.z);
      if (d < minMid) minMid = d;
      if (ds > 90 && d < minFar) minFar = d;
    }
  }
  const tight = tightSections(def);
  return {
    length: dense.length,
    minSpacing: Math.min(...spacing),
    maxSpacing: Math.max(...spacing),
    minX,
    maxX,
    minZ,
    maxZ,
    minY,
    maxY,
    maxSlope,
    minFarDistance: minFar,
    minMidDistance: minMid,
    tightest: tight.length ? Math.min(...tight.map((t) => t.minRadius)) : Infinity,
    jumps: def.controlPoints.filter((p) => p.jump).length,
  };
}

function expectJump(def: TrackDef, site: JumpSpec): void {
  const s = arcLengthOfControlPoint(def, site.point);
  const crest = at(def, s);
  let approachK = 0;
  for (let t = s - 55; t <= s - 5; t += 1) {
    approachK = Math.max(approachK, Math.abs(at(def, t).curvature));
  }
  let landingK = 0;
  for (let t = s + 8; t <= s + 50; t += 1) {
    landingK = Math.max(landingK, Math.abs(at(def, t).curvature));
  }
  // Base profile only: the built lip is added by createTrack.
  let landing = at(def, s + 10).y;
  for (let d = 10; d <= 45; d += 1) landing = Math.min(landing, at(def, s + d).y);
  // Base profile plus the built lip; a built kicker must fall 3-5 m, a natural crest less.
  const minimum = site.kind === 'kicker' ? 3 : 2.5;
  expect(crest.y - landing + JUMP_LIP[site.kind], `drop after the crest at s=${s.toFixed(0)}`)
    .toBeGreaterThanOrEqual(minimum);
  expect(approachK, 'jump approach must be straight').toBeLessThan(1 / 80);
  expect(landingK, 'jump landing must be straight').toBeLessThan(1 / 70);
}

/** The 1.6 m drop face after a crest is vertical by design, so skip it. */
const DROP_FACE = 1.7;

function realGradient(def: TrackDef, specs: JumpSpec[]): { maxSlope: number; at: number } {
  const track = createTrack(def);
  const sites = resolveJumps(track, specs, def.controlPoints);
  const step = 0.5;
  const count = Math.floor(track.length / step);
  const onDropFace = (s: number): boolean => {
    for (const site of sites) {
      let d = (((s - site.s) % track.length) + track.length) % track.length;
      if (d <= DROP_FACE || d >= track.length - step) return true;
    }
    return false;
  };
  let maxSlope = 0;
  let atS = 0;
  for (let i = 0; i < count; i++) {
    const s = i * step;
    if (onDropFace(s)) continue;
    const a = track.sample(s);
    const b = track.sample(s + step);
    const run = Math.hypot(b.pos.x - a.pos.x, b.pos.z - a.pos.z) || 1;
    const slope = Math.abs(b.pos.y - a.pos.y) / run;
    if (slope > maxSlope) {
      maxSlope = slope;
      atS = s;
    }
  }
  return { maxSlope, at: atS };
}

const layouts: {
  id: string;
  /** Imported directly so a layout can be checked before its Biome is wired up. */
  def: TrackDef;
  /** Null until the layout has authored its jump sites. */
  jumpSpecs: JumpSpec[] | null;
  jumps: number;
  minLength: number;
  maxLength: number;
  minWidth: number;
  maxWidth: number;
  hairpins: number;
  maxElevation: number;
  minRange: number;
}[] = [
  {
    id: 'forest',
    def: biomes.forest.track,
    jumpSpecs: forestJumps,
    jumps: 4,
    minLength: 1500,
    maxLength: 2000,
    minWidth: 7,
    maxWidth: 9,
    hairpins: 2,
    maxElevation: 26,
    minRange: 30,
  },
  {
    id: 'desert',
    def: biomes.desert.track,
    jumpSpecs: desertJumps,
    jumps: 5,
    minLength: 1600,
    maxLength: 2200,
    minWidth: 11,
    maxWidth: 13,
    hairpins: 1,
    maxElevation: 30,
    minRange: 30,
  },
  {
    id: 'alpine',
    def: ALPINE_TRACK,
    jumpSpecs: alpineJumps,
    jumps: 4,
    minLength: 1500,
    maxLength: 2000,
    minWidth: 7.2,
    maxWidth: 7.8,
    hairpins: 4,
    maxElevation: 28,
    minRange: 40,
  },
];

/**
 * Bend rhythm, measured on the built track as review round 7 did: its ±4 m
 * curvature window sees the tight rung a knot adds, which the 8 m chord
 * average above smooths away. Baselines reproduce the review (forest 44%,
 * desert 48%, alpine 67% before F1a).
 */
function bendRhythm(def: TrackDef): { straight: number; flicks: number } {
  const track = createTrack(def);
  const n = Math.floor(track.length);
  let straight = 0;
  let flicks = 0;
  let armed = true;
  for (let i = 0; i < n; i++) {
    const k = Math.abs(track.sample(i).curvature);
    if (k < 1 / 150) straight++;
    if (armed && k > 1 / 55) {
      flicks++;
      armed = false;
    }
    if (!armed && k < 1 / 120) armed = true;
  }
  return { straight: straight / n, flicks };
}

describe('track layouts', () => {
  for (const layout of layouts) {
    describe(layout.id, () => {
      const def = layout.def;

      it('is a closed loop of the right length inside the world', () => {
        const stats = measure(def);
        console.log(
          `${layout.id}: ${stats.length.toFixed(0)} m, spacing ${stats.minSpacing.toFixed(1)}-${stats.maxSpacing.toFixed(1)} m, ` +
            `y ${stats.minY.toFixed(1)}..${stats.maxY.toFixed(1)}, slope ${(stats.maxSlope * 100).toFixed(1)}%, ` +
            `near-miss ${stats.minMidDistance.toFixed(1)} m, far-min ${stats.minFarDistance.toFixed(1)} m, tightest r${stats.tightest.toFixed(1)}`,
        );
        expect(stats.length).toBeGreaterThanOrEqual(layout.minLength);
        expect(stats.length).toBeLessThanOrEqual(layout.maxLength);
        expect(stats.minX).toBeGreaterThanOrEqual(-260);
        expect(stats.maxX).toBeLessThanOrEqual(260);
        expect(stats.minZ).toBeGreaterThanOrEqual(-260);
        expect(stats.maxZ).toBeLessThanOrEqual(260);
      });

      it('spaces control points 20-50 m apart', () => {
        const spacing = controlSpacing(def);
        expect(Math.min(...spacing)).toBeGreaterThanOrEqual(20);
        expect(Math.max(...spacing)).toBeLessThanOrEqual(50);
      });

      it('never runs two distant parts of the road closer than 45 m', () => {
        const stats = measure(def);
        expect(stats.minFarDistance).toBeGreaterThanOrEqual(45);
      });

      it('does not touch itself anywhere', () => {
        const stats = measure(def);
        expect(stats.minMidDistance).toBeGreaterThan(12);
      });

      it('keeps every gradient under 18% (rally stages are steep)', () => {
        const gradient = realGradient(def, layout.jumpSpecs ?? []);
        expect(
          gradient.maxSlope,
          `steepest at s=${gradient.at.toFixed(0)}`,
        ).toBeLessThanOrEqual(0.18);
      });

      it('stays within the promised elevation range', () => {
        const stats = measure(def);
        expect(Math.max(Math.abs(stats.minY), Math.abs(stats.maxY))).toBeLessThanOrEqual(layout.maxElevation);
        expect(stats.maxY - stats.minY).toBeGreaterThanOrEqual(layout.minRange);
      });

      it('rolls: the gradient changes sign many times around the lap', () => {
        const dense = denseCentreline(def);
        const n = dense.length;
        let changes = 0;
        let previous = 0;
        for (let i = 0; i < n; i++) {
          const slope = dense[(i + 4) % n]!.y - dense[(i - 4 + n) % n]!.y;
          const sign = Math.abs(slope) < 0.05 ? 0 : Math.sign(slope);
          if (sign !== 0 && previous !== 0 && sign !== previous) changes++;
          if (sign !== 0) previous = sign;
        }
        // Crests and dips alternate around the lap; a single big climb would score 2.
        expect(changes).toBeGreaterThanOrEqual(8);
      });

      it('uses the promised road width, narrowing in tight sections', () => {
        const widths = def.controlPoints.map((p) => p.width ?? def.defaultWidth);
        expect(def.defaultWidth).toBeGreaterThanOrEqual(layout.minWidth);
        expect(def.defaultWidth).toBeLessThanOrEqual(layout.maxWidth);
        expect(Math.min(...widths)).toBeLessThan(def.defaultWidth - 0.5);
        expect(Math.max(...widths)).toBeLessThanOrEqual(layout.maxWidth);
      });

      it(`has ${layout.hairpins} hairpin-tight section(s)`, () => {
        const tight = tightSections(def, 22);
        expect(tight.length).toBeGreaterThanOrEqual(layout.hairpins);
        for (const section of tight) expect(section.minRadius).toBeGreaterThan(8);
      });

      if (layout.jumpSpecs) {
        const specs = layout.jumpSpecs;
        it(`has ${layout.jumps} jump(s) that crest and drop away`, () => {
          expect(specs).toHaveLength(layout.jumps);
          for (const site of specs) expectJump(def, site);
        });
      }
    });
  }

  it('alpine climbs as an ess and kinks on the top lane, not a straight', () => {
    const { straight, flicks } = bendRhythm(ALPINE_TRACK);
    const stats = measure(ALPINE_TRACK);
    console.log(
      `alpine rhythm: ${flicks} flick bends, ${(straight * 100).toFixed(1)}% straight, ` +
        `far-min ${stats.minFarDistance.toFixed(1)} m`,
    );
    expect(flicks).toBeGreaterThanOrEqual(11);
    expect(straight).toBeLessThanOrEqual(0.55);
    expect(stats.minFarDistance).toBeGreaterThanOrEqual(45);
  });
});
