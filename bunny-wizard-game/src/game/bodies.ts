import { clamp, ease, mix, v3, type V3 } from '../core/math';
import type { Game } from './game';
import type { Solid } from './solids';

/** Anything loose. `at` is the middle of its underside. */
export interface Body {
  id: number;
  kind: 'boulder' | 'crate' | 'chest' | 'ice';
  at: V3;
  vel: V3;
  r: number;
  h: number;
  /** What it weighs when nobody has meddled with it. */
  mass: number;
  /** How its own time runs, how hot it is and how heavy it has been made, with the seconds each has left. */
  tempo: number;
  tempoLeft: number;
  temp: number;
  tempLeft: number;
  weigh: number;
  weighLeft: number;
  /** Which way it falls. Null is down. */
  down: V3 | null;
  /** How high it drifts while it is light. */
  top: number;
  /** Seconds a wooden thing has been alight. */
  burn: number;
  quick: boolean;
  /** Broken or melted flat. */
  flat: boolean;
  orbit: Orbit | null;
  phase: number;
  asleep: boolean;
  solid: Solid;
}

/** A ring of stones going round, which all keep the same time. */
export interface Orbit {
  at: V3;
  r: number;
  n: number;
  turn: number;
}

const DENSITY = { boulder: 1, crate: 0.35, chest: 0.5, ice: 0.3 };
const FLOATS = 0.7;

export function makeBody(id: number, kind: Body['kind'], at: V3, r: number, h = r * (kind === 'boulder' ? 1.7 : 1.6)): Body {
  return {
    id, kind, at: { ...at }, vel: v3(), r, h, mass: r * r * (kind === 'boulder' ? r : h / 1.6) * DENSITY[kind],
    tempo: 1, tempoLeft: 0, temp: 0, tempLeft: 0, weigh: 0, weighLeft: 0, down: null, top: 0, burn: 0, quick: false, flat: false, orbit: null, phase: 0, asleep: false,
    solid: { x: at.x, z: at.z, r, y0: at.y, y1: at.y + h },
  };
}

/** What a thing weighs as it is now. */
export const weightOf = (b: Body) => b.mass * 3 ** b.weigh;
/** How fast time runs for something slowed or hurried this much. */
export const tempoOf = (n: number) => (n > 0 ? 1 + 0.9 * n : 0.2 ** -n);

/** Light things fly and heavy things shuffle, but nothing is ever quite immovable. */
export function shoveBody(b: Body, x: number, y: number, z: number) {
  const k = 1 / Math.sqrt(Math.max(0.35, weightOf(b)));
  b.vel.x += x * k;
  b.vel.y += y * k;
  b.vel.z += z * k;
  b.asleep = false;
}

const settle = (b: Body) => Object.assign(b.solid, { x: b.at.x, z: b.at.z, r: b.r, y0: b.at.y, y1: b.at.y + b.h });

export function stepBody(g: Game, b: Body, real: number) {
  if (b.tempoLeft > 0 && (b.tempoLeft -= real) <= 0) b.tempo = 1;
  if (b.tempLeft > 0 && (b.tempLeft -= real) <= 0) b.temp = 0;
  if (b.weighLeft > 0 && (b.weighLeft -= real) <= 0) { b.weigh = 0; b.down = null; b.asleep = false; }
  const dt = real * b.tempo;
  if (b.orbit) return circle(g, b, b.orbit, dt);
  if (b.asleep) return;
  const { at, vel } = b;
  if (b.weigh < 0) {
    // A thrown one coasts, and then finds its height again.
    if (vel.y < 3) vel.y = mix(vel.y, clamp((b.top - at.y) * 2, -0.8, 1.2 - 0.5 * b.weigh), ease(6, dt));
    for (const k of ['x', 'y', 'z'] as const) vel[k] *= 1 - ease(0.55, dt);
  } else if (b.down) for (const k of ['x', 'y', 'z'] as const) vel[k] = clamp(vel[k] + b.down[k] * 18 * dt, -24, 24);
  else vel.y = Math.max(-26, vel.y - 18 * dt);

  // Hurried things would step through thin walls, so they take smaller steps.
  const n = Math.max(1, Math.ceil((Math.hypot(vel.x, vel.z) * dt) / 0.45));
  for (let i = 0; i < n; i++) move(g, b, dt / n);
  settle(b);
}

function move(g: Game, b: Body, dt: number) {
  const { at, vel } = b;
  at.x += vel.x * dt;
  at.z += vel.z * dt;
  g.solids.near(at.x, at.z, (s) => {
    if (s === b.solid || at.y + 0.25 >= s.y1 || at.y + b.h <= s.y0) return;
    const dx = at.x - s.x;
    const dz = at.z - s.z;
    const d = Math.hypot(dx, dz) || 0.001;
    const gap = s.r + b.r - d;
    if (gap <= 0) return;
    const nx = dx / d;
    const nz = dz / d;
    const into = -(vel.x * nx + vel.z * nz);
    const other = g.bodies.find((o) => o.solid === s);
    if (other) {
      // Knocking into another loose thing passes some of the motion on.
      at.x += nx * gap * 0.5;
      at.z += nz * gap * 0.5;
      if (into > 0.4) { const k = into * 0.7 * Math.sqrt(weightOf(b)); shoveBody(other, -nx * k, 0, -nz * k); }
    } else {
      at.x += nx * gap;
      at.z += nz * gap;
    }
    if (into > 0) {
      vel.x += nx * into * 1.25;
      vel.z += nz * into * 1.25;
    }
  });

  const { land } = g;
  const floor = g.floorAt(at.x, at.z, at.y, b.solid);
  const level = g.waterAt(at.x, at.z) - b.h * FLOATS;
  const swims = level > floor && (b.weigh < 0 || (b.weigh === 0 && (b.kind === 'crate' || b.kind === 'ice')));
  at.y += vel.y * dt;
  if (swims && at.y < level + 0.1 && vel.y < 2) {
    at.y = mix(at.y, level, ease(4, dt));
    vel.y = 0;
    vel.x *= 1 - ease(0.45, dt);
    vel.z *= 1 - ease(0.45, dt);
    if (b.weigh === 0 && Math.abs(at.y - level) < 0.02 && Math.hypot(vel.x, vel.z) < 0.05) { b.vel = v3(); b.asleep = true; }
    return;
  }
  if (at.y > floor) return;
  if (vel.y < -4) g.events.push({ kind: 'thud', at: { ...at }, speed: -vel.y });
  at.y = floor;
  vel.y = vel.y < -6 ? -vel.y * 0.18 : 0;
  const e = 0.6;
  const gx = (land.heightAt(at.x + e, at.z) - land.heightAt(at.x - e, at.z)) / (2 * e);
  const gz = (land.heightAt(at.x, at.z + e) - land.heightAt(at.x, at.z - e)) / (2 * e);
  const onLand = floor < land.heightAt(at.x, at.z) + 0.05;
  const rolls = b.kind === 'boulder' && !b.flat;
  if (onLand && Math.hypot(gx, gz) > (rolls ? 0.42 : 0.75)) {
    vel.x -= gx * 8 * dt;
    vel.z -= gz * 8 * dt;
  }
  const grip = ease(b.kind === 'ice' ? 0.5 : rolls ? 1.5 : 3.5, dt);
  vel.x -= vel.x * grip;
  vel.z -= vel.z * grip;
  if (Math.hypot(vel.x, vel.z) < 0.09 && vel.y === 0 && !b.down && b.weigh >= 0) { b.vel = v3(); b.asleep = true; }
}

function circle(g: Game, b: Body, o: Orbit, dt: number) {
  // Every stone moves the ring on by its share, so a ring that has lost some goes slower.
  o.turn += (2.1 * dt) / o.n;
  const a = o.turn + b.phase;
  b.at.x = o.at.x + Math.sin(a) * o.r;
  b.at.z = o.at.z + Math.cos(a) * o.r;
  b.at.y = g.land.heightAt(b.at.x, b.at.z) + 0.15;
  b.vel = v3();
  settle(b);
}
