import { ease, mix, v3, type V3 } from '../core/math';
import type { Game } from './game';
import type { Solid } from './solids';

/** Anything loose. `at` is the middle of its underside. */
export interface Body {
  id: number;
  kind: 'boulder' | 'crate' | 'chest';
  at: V3;
  vel: V3;
  r: number;
  h: number;
  mass: number;
  /** Seconds left of being held still, and the motion that is waiting for it to end. */
  held: number;
  saved: V3;
  /** Shared out so thin that it swims. */
  thin: boolean;
  /** Things with the same number are one thing. `off` is its place among them. */
  bond: number;
  off: V3;
  /** What it was before it was divided. */
  whole: { of: number; parts: number; r: number } | null;
  orbit: Orbit | null;
  phase: number;
  asleep: boolean;
  solid: Solid;
}

/** A ring of stones going round, which moves and stops together. */
export interface Orbit {
  at: V3;
  r: number;
  n: number;
  turn: number;
  still: number;
}

export function makeBody(id: number, kind: Body['kind'], at: V3, r: number): Body {
  const h = kind === 'boulder' ? r * 1.7 : r * 1.6;
  const density = kind === 'boulder' ? 1 : kind === 'crate' ? 0.35 : 0.5;
  return {
    id, kind, at: { ...at }, vel: v3(), r, h, mass: r ** 3 * density, held: 0, saved: v3(), thin: false, bond: 0, off: v3(), whole: null, orbit: null, phase: 0, asleep: false,
    solid: { x: at.x, z: at.z, r, y0: at.y, y1: at.y + h },
  };
}

/** Light things fly and heavy things shuffle, but nothing is ever quite immovable. */
export function shoveBody(b: Body, x: number, y: number, z: number) {
  const k = 1 / Math.sqrt(Math.max(0.35, b.mass));
  b.vel.x += x * k;
  b.vel.y += y * k;
  b.vel.z += z * k;
  b.asleep = false;
}

/** Everything that is one with a thing, itself included. */
export const group = (g: Game, b: Body) => (b.bond ? g.bodies.filter((o) => o.bond === b.bond) : [b]);

export function bondBodies(g: Game, set: Body[]) {
  const all = [...new Set(set.flatMap((b) => group(g, b)))];
  const id = g.newId();
  const [lead] = all;
  const held = Math.max(...all.map((b) => b.held));
  for (const b of all) Object.assign(b, { bond: id, off: v3(b.at.x - lead.at.x, b.at.y - lead.at.y, b.at.z - lead.at.z), orbit: null, asleep: false });
  if (held > 0) restBody(g, lead, held);
}

export function restBody(g: Game, b: Body, seconds: number) {
  for (const o of group(g, b)) {
    if (o.held <= 0) o.saved = { ...o.vel };
    o.held = Math.max(o.held, seconds);
    o.vel = v3();
    o.asleep = false;
  }
}

const settle = (b: Body) => Object.assign(b.solid, { x: b.at.x, z: b.at.z, r: b.r, y0: b.at.y, y1: b.at.y + b.h });

export function stepBody(g: Game, b: Body, dt: number) {
  if (b.held > 0) {
    b.held -= dt;
    b.vel = b.held > 0 ? v3() : { ...b.saved };
    if (b.orbit) b.orbit.still = 0.1;
    settle(b);
    return;
  }
  if (b.orbit) return circle(g, b, b.orbit, dt);
  if (b.asleep) return;
  const { at, vel } = b;
  vel.y = Math.max(-26, vel.y - 18 * dt);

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
      if (into > 0.4) shoveBody(other, -nx * into * 0.7 * Math.sqrt(b.mass), 0, -nz * into * 0.7 * Math.sqrt(b.mass));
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
  const water = land.waterAt(at.x, at.z);
  const swims = b.kind !== 'boulder' && water > floor + b.h * 0.6;
  at.y += vel.y * dt;
  if (swims && (b.kind === 'crate' || b.thin) && at.y < water - b.h * 0.55) {
    vel.y = mix(vel.y, 1.2, ease(5, dt));
    vel.x *= 1 - ease(1.2, dt);
    vel.z *= 1 - ease(1.2, dt);
  }
  if (at.y <= floor) {
    if (vel.y < -4) g.events.push({ kind: 'thud', at: { ...at }, speed: -vel.y });
    at.y = floor;
    vel.y = vel.y < -6 ? -vel.y * 0.18 : 0;
    const e = 0.6;
    const gx = (land.heightAt(at.x + e, at.z) - land.heightAt(at.x - e, at.z)) / (2 * e);
    const gz = (land.heightAt(at.x, at.z + e) - land.heightAt(at.x, at.z - e)) / (2 * e);
    const onLand = floor < land.heightAt(at.x, at.z) + 0.05;
    if (onLand && (Math.hypot(gx, gz) > (b.kind === 'boulder' ? 0.42 : 0.75) )) {
      vel.x -= gx * 8 * dt;
      vel.z -= gz * 8 * dt;
    }
    const grip = ease(b.kind === 'boulder' ? 1.5 : 3.5, dt);
    vel.x -= vel.x * grip;
    vel.z -= vel.z * grip;
    if (Math.hypot(vel.x, vel.z) < 0.09 && vel.y === 0 && !b.bond) { b.vel = v3(); b.asleep = true; }
  }
  settle(b);
}

function circle(g: Game, b: Body, o: Orbit, dt: number) {
  // Every stone moves the ring on by its share, so a ring that has lost some goes slower.
  if (o.still > 0) o.still -= dt / o.n;
  else o.turn += (2.1 * dt) / o.n;
  const a = o.turn + b.phase;
  b.at.x = o.at.x + Math.sin(a) * o.r;
  b.at.z = o.at.z + Math.cos(a) * o.r;
  b.at.y = g.land.heightAt(b.at.x, b.at.z) + 0.15;
  b.vel = v3();
  settle(b);
}

/** Makes things that are one move as one: they share their motion, and any that is held up holds up the rest. */
export function stepBonds(g: Game, near: Body[], dt: number) {
  const bonds = new Map<number, Body[]>();
  for (const b of near) if (b.bond) bonds.set(b.bond, [...(bonds.get(b.bond) ?? []), b]);
  for (const all of bonds.values()) {
    if (all.every((b) => b.held > 0 || b.asleep)) continue;
    const mass = all.reduce((m, b) => m + b.mass, 0);
    const mean = (f: (b: Body) => number) => all.reduce((s, b) => s + f(b) * b.mass, 0) / mass;
    const vel = v3(mean((b) => b.vel.x), mean((b) => b.vel.y), mean((b) => b.vel.z));
    const up = all.filter((b) => b.at.y <= g.floorAt(b.at.x, b.at.z, b.at.y, b.solid) + 0.02);
    if (up.length) vel.y = Math.max(0, vel.y);
    const lead = v3(mean((b) => b.at.x - b.off.x), up.length ? Math.max(...up.map((b) => b.at.y - b.off.y)) : mean((b) => b.at.y - b.off.y), mean((b) => b.at.z - b.off.z));
    const still = up.length > 0 && Math.hypot(vel.x, vel.y, vel.z) < 0.12;
    for (const b of all) {
      b.vel = { ...vel };
      const k = ease(30, dt);
      b.at.x = mix(b.at.x, lead.x + b.off.x, k);
      b.at.z = mix(b.at.z, lead.z + b.off.z, k);
      b.at.y = Math.max(mix(b.at.y, lead.y + b.off.y, k), g.land.heightAt(b.at.x, b.at.z));
      b.asleep = still;
      settle(b);
    }
  }
}
