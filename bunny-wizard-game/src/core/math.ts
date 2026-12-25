export interface V3 {
  x: number;
  y: number;
  z: number;
}

export const v3 = (x = 0, y = 0, z = 0): V3 => ({ x, y, z });
export const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const clamp01 = (v: number) => clamp(v, 0, 1);
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (a: number, b: number, v: number) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** Frame-rate independent easing: the share of the gap to close in `dt`. */
export const ease = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
export const flatDist = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);
export const dist3 = (a: V3, b: V3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Yaw 0 looks along -z; positive yaw turns left, as in Three.js. */
export const ahead = (yaw: number) => ({ x: -Math.sin(yaw), z: -Math.cos(yaw) });

export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash2(x: number, y: number, seed = 0) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 2147483629);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const GRAD = Array.from({ length: 64 }, (_, i) => [Math.cos((i * Math.PI) / 32), Math.sin((i * Math.PI) / 32)]).flat();

function slope(ix: number, iy: number, seed: number, dx: number, dy: number) {
  const g = (hash2(ix, iy, seed) * 64) << 1;
  return GRAD[g] * dx + GRAD[g + 1] * dy;
}

/** Gradient noise, about -1..1. */
export function noise2(x: number, y: number, seed = 0) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const a = slope(ix, iy, seed, fx, fy);
  const b = slope(ix + 1, iy, seed, fx - 1, fy);
  const c = slope(ix, iy + 1, seed, fx, fy - 1);
  const d = slope(ix + 1, iy + 1, seed, fx - 1, fy - 1);
  return (a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v) * 1.5;
}

export function fbm(x: number, y: number, octaves: number, seed = 0) {
  let sum = 0;
  let amp = 0.5;
  for (let i = 0; i < octaves; i++) {
    sum += noise2(x, y, seed + i * 17) * amp;
    // Turning each octave hides the lattice that value noise otherwise shows.
    const nx = x * 1.6 - y * 1.2;
    y = x * 1.2 + y * 1.6;
    x = nx;
    amp *= 0.5;
  }
  return sum;
}

export function ridged(x: number, y: number, octaves: number, seed = 0) {
  let sum = 0;
  let amp = 0.5;
  let weight = 1;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(noise2(x, y, seed + i * 23));
    const s = n * n * weight;
    weight = clamp01(s * 1.8);
    sum += s * amp;
    const nx = x * 1.6 - y * 1.2;
    y = x * 1.2 + y * 1.6;
    x = nx;
    amp *= 0.5;
  }
  return sum;
}
