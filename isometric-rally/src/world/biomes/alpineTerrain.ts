import { createNoise2D, fbm, type Noise2D } from '../../core/noise';
import type { TrackControlPoint } from '../../core/types';
import { createLatticeField } from '../baseField';
import { ALPINE_TRACK } from './alpine';

/** Independent of the prop seed: the alpine height field is authored once here. */
const SEED = 0xa1b1e5;

const noise: Noise2D = createNoise2D(SEED);

/**
 * The fixed camera sits at +X/+Z, so ground on that side of the road is foreground:
 * a bank there prints over the carriageway. Ground on the opposite side is behind
 * the road and reads as the ridge backdrop.
 */
const CAMERA_X = Math.SQRT1_2;
const CAMERA_Z = Math.SQRT1_2;

/** IDW road-elevation cache; the control-point loop is O(n) and would run per node. */
const IDW_CELL = 8;
const idwNodes = new Map<number, number>();

function idwWeight(dx: number, dz: number): number {
  const s = dx * dx + dz * dz + 150;
  return 1 / (s * s);
}

function idwNode(gx: number, gz: number): number {
  const key = (gx + 1024) * 2048 + (gz + 1024);
  const cached = idwNodes.get(key);
  if (cached !== undefined) return cached;
  const x = gx * IDW_CELL;
  const z = gz * IDW_CELL;
  let weight = 0;
  let sum = 0;
  for (const p of ALPINE_TRACK.controlPoints) {
    const w = idwWeight(x - p.x, z - p.z);
    weight += w;
    sum += w * p.y;
  }
  const height = sum / weight;
  idwNodes.set(key, height);
  return height;
}

function roadElevation(x: number, z: number): number {
  const gx = Math.floor(x / IDW_CELL);
  const gz = Math.floor(z / IDW_CELL);
  const fx = x / IDW_CELL - gx;
  const fz = z / IDW_CELL - gz;
  const h00 = idwNode(gx, gz);
  const h10 = idwNode(gx + 1, gz);
  const h01 = idwNode(gx, gz + 1);
  const h11 = idwNode(gx + 1, gz + 1);
  return h00 * (1 - fx) * (1 - fz) + h10 * fx * (1 - fz) + h01 * (1 - fx) * fz + h11 * fx * fz;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(a: number, b: number, v: number): number {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
}

/** |v| with a rounded crease, so a ridge line is a soft shoulder rather than a knife edge. */
function softAbs(v: number, radius: number): number {
  return Math.sqrt(v * v + radius * radius) - radius;
}

interface RoadInfo {
  /** Horizontal distance to the control-point polyline in metres. */
  dist: number;
  /** Soft camera-side sign: +1 foreground, -1 behind, 0 halfway between two legs. */
  side: number;
}

/**
 * One pass over the control-point polyline gives both the distance that fades the
 * relief in and a camera-side alignment. Each segment's alignment is the cosine between
 * its offset and the camera axis, weighted by inverse fourth power of distance, so two
 * legs of a hairpin 54 m apart cancel at the midpoint instead of flipping abruptly at
 * the Voronoi boundary, and the term stays continuous everywhere.
 */
function createRoadInfo(points: TrackControlPoint[]): (x: number, z: number) => RoadInfo {
  const count = points.length;
  return (x, z) => {
    let best = Infinity;
    let weightSum = 0;
    let sideSum = 0;
    for (let i = 0; i < count; i++) {
      const a = points[i]!;
      const b = points[(i + 1) % count]!;
      const ex = b.x - a.x;
      const ez = b.z - a.z;
      const len2 = ex * ex + ez * ez;
      const t = len2 > 0 ? clamp01(((x - a.x) * ex + (z - a.z) * ez) / len2) : 0;
      const dx = x - (a.x + ex * t);
      const dz = z - (a.z + ez * t);
      const d2 = dx * dx + dz * dz;
      if (d2 < best) best = d2;
      const s = d2 + 900;
      const w = 1 / (s * s);
      const length = Math.sqrt(d2);
      weightSum += w;
      sideSum += w * (length > 0 ? (dx * CAMERA_X + dz * CAMERA_Z) / length : 0);
    }
    return { dist: Math.sqrt(best), side: sideSum / weightSum };
  };
}

const roadInfo = createRoadInfo(ALPINE_TRACK.controlPoints);

/**
 * Ridged mountain noise: two octaves of 1 - |noise| with a softened crease, raised to
 * 1.5 so crests stay narrow and the flanks fall away. The mass has a ~250 m base and
 * ~120 m second octave; the only shorter component is the 5 m crag detail at ~36 m.
 * Everything is well above the 4-8 m terrain grid, so the drawn mesh represents the
 * relief instead of aliasing it.
 */
function ridgeField(x: number, z: number): number {
  let amp = 1;
  let freq = 0.004;
  let sum = 0;
  let norm = 0;
  for (let o = 0; o < 2; o++) {
    const n = 1 - softAbs(noise(x * freq + 11.7, z * freq - 7.3), 0.32);
    sum += Math.pow(Math.max(0, n), 1.5) * amp;
    norm += amp;
    amp *= 0.45;
    freq *= 2.1;
  }
  return sum / norm;
}

/**
 * Ground height: the road's own elevation (a smooth IDW blend of the control points)
 * plus ridged mountain relief and broad rolling shoulders. Relief fades in over a long
 * 8-160 m ramp: the road corridor stays a smooth shelf, the first ~30 m cannot print a
 * bank over the carriageway, and the mountain mass grows only further out. On the
 * camera side of a single leg the ramp is damped a further 50%; between hairpin legs
 * the side term cancels, so that strip stays symmetric and continuous.
 */
function rawBaseHeight(x: number, z: number): number {
  const road = roadElevation(x, z);
  const { dist, side } = roadInfo(x, z);
  const away = smoothstep(8, 160, dist);
  const foreground = Math.max(0, side) * (1 - smoothstep(35, 110, dist));
  const damping = 1 - 0.5 * foreground;
  const ridge = (ridgeField(x, z) - 0.42) * 88;
  const crags = (1 - softAbs(noise(x * 0.028 - 21.3, z * 0.028 + 14.6), 0.3)) * 5;
  const rolling = fbm(noise, x * 0.011 + 3.7, z * 0.011 - 8.2, 2) * 16;
  return road + (ridge + crags + rolling) * away * damping;
}

/**
 * Band-limited to the 4-8 m terrain LOD lattice, exactly like the forest and desert
 * fields: the raw field's mountain mass has no wavelength shorter than ~60 m, and the
 * small crag detail stops at ~36 m, so a 4 m lattice loses nothing an 8 m far block
 * could have shown.
 */
const baseField = createLatticeField(4, rawBaseHeight);

/**
 * `Biome.terrain.baseHeight` for the alpine pass. The registration task combines this
 * with the alpine `shade()`: `terrain: { baseHeight: alpineBaseHeight, shade: alpineShade }`.
 */
export function alpineBaseHeight(x: number, z: number): number {
  return baseField(x, z);
}
