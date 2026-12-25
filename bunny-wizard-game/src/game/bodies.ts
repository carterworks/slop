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
  /** Seconds left of weighing nothing, of being held still, and of sliding like ice. */
  float: number;
  held: number;
  slick: number;
  /** How high it may drift while it floats. */
  top: number;
  tether: { to: Body | V3; len: number } | null;
  asleep: boolean;
  solid: Solid;
}

export const isBody = (o: Body | V3): o is Body => 'solid' in o;

export function makeBody(id: number, kind: Body['kind'], at: V3, r: number): Body {
  const h = kind === 'boulder' ? r * 1.7 : r * 1.6;
  const density = kind === 'boulder' ? 1 : kind === 'crate' ? 0.35 : 0.5;
  return {
    id, kind, at: { ...at }, vel: v3(), r, h, mass: r ** 3 * density, float: 0, held: 0, slick: 0, top: 0, tether: null, asleep: false,
    solid: { x: at.x, z: at.z, r, y0: at.y, y1: at.y + h },
  };
}

/** Light things fly and heavy things shuffle, but nothing is ever quite immovable. */
export function shoveBody(b: Body, x: number, y: number, z: number) {
  const k = 1 / Math.sqrt(Math.max(0.35, b.float > 0 ? b.mass * 0.25 : b.mass));
  b.vel.x += x * k;
  b.vel.y += y * k;
  b.vel.z += z * k;
  b.asleep = false;
}

export function growBody(b: Body) {
  if (b.r > 2.6) return;
  b.r *= 1.4;
  b.h *= 1.4;
  b.mass *= 2.7;
  b.asleep = false;
}

const settle = (b: Body) => Object.assign(b.solid, { x: b.at.x, z: b.at.z, r: b.r, y0: b.at.y, y1: b.at.y + b.h });

export function stepBody(g: Game, b: Body, dt: number) {
  if (b.held > 0) {
    b.held -= dt;
    b.vel = v3();
    b.asleep = false;
    settle(b);
    return;
  }
  if (b.tether) pullTether(b, dt);
  if (b.asleep) return;
  const { at, vel } = b;
  b.slick = Math.max(0, b.slick - dt);
  if (b.float > 0) {
    b.float -= dt;
    vel.y = mix(vel.y, at.y < b.top ? 1.7 : 0, ease(3, dt));
    vel.x *= 1 - 0.25 * dt;
    vel.z *= 1 - 0.25 * dt;
  } else vel.y = Math.max(-22, vel.y - 18 * dt);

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
  if (swims && b.float <= 0 && b.kind === 'crate' && at.y < water - b.h * 0.55) {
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
    if (onLand && (Math.hypot(gx, gz) > (b.kind === 'boulder' ? 0.42 : 0.75) || b.slick > 0)) {
      vel.x -= gx * 8 * dt;
      vel.z -= gz * 8 * dt;
    }
    const grip = ease(b.slick > 0 ? 0.12 : b.kind === 'boulder' ? 1.5 : 3.5, dt);
    vel.x -= vel.x * grip;
    vel.z -= vel.z * grip;
    if (Math.hypot(vel.x, vel.z) < 0.09 && vel.y === 0 && b.float <= 0 && !b.tether) { b.vel = v3(); b.asleep = true; }
  }
  settle(b);
}

function pullTether(b: Body, dt: number) {
  const t = b.tether!;
  const to = isBody(t.to) ? t.to.at : t.to;
  const reach = b.r + (isBody(t.to) ? t.to.r : 0) + 0.15;
  t.len = Math.max(reach, t.len - dt * 9);
  const d = v3(to.x - b.at.x, to.y - b.at.y, to.z - b.at.z);
  const l = Math.hypot(d.x, d.y, d.z);
  if (l <= t.len + 0.05) return;
  b.asleep = false;
  const k = Math.min(14, (l - t.len) * 9);
  // The lighter end does most of the travelling.
  const share = isBody(t.to) ? t.to.mass / (t.to.mass + b.mass) : 1;
  const pull = (o: Body, sign: number, w: number) => {
    const g = ease(12, dt) * w;
    o.vel.x = mix(o.vel.x, (d.x / l) * k * sign, g);
    o.vel.y = mix(o.vel.y, (d.y / l) * k * sign, g);
    o.vel.z = mix(o.vel.z, (d.z / l) * k * sign, g);
    o.asleep = false;
  };
  pull(b, 1, share);
  if (isBody(t.to)) pull(t.to, -1, 1 - share);
}
