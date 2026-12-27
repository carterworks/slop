import { clamp, dist3, flatDist, v3, type V3 } from '../core/math';
import type { Game } from './game';
import { burnAt } from './magic';
import type { Solid } from './solids';

export interface Node {
  at: V3;
  r: number;
  /** Seconds it has been alight. */
  burn: number;
  solid: Solid;
}

/** A seed and whatever has grown out of it. */
export interface Plant {
  id: number;
  nodes: Node[];
  growing: { dir: V3; left: number; r: number; owed: number } | null;
  /** Seconds left of being cold enough to snap. */
  brittle: number;
  /** Burns up in a moment. */
  quick: boolean;
  strain: number;
}

const STEP = 0.5;
const LONGEST = 90;
export const THIN = 0.22;

const node = (at: V3, r: number): Node => ({ at, r, burn: 0, solid: { x: at.x, z: at.z, r: Math.max(0.5, r), y0: at.y - Math.max(0.3, r), y1: at.y + r, climb: true } });

export const seed = (g: Game, x: number, z: number): Plant => {
  const at = v3(x, g.land.heightAt(x, z) + 0.12, z);
  const first = node(at, 0.2);
  // A seed is too small to stand in anybody's way.
  Object.assign(first.solid, { y0: at.y - 0.5, y1: at.y - 0.05 });
  return { id: g.newId(), nodes: [first], growing: null, brittle: 0, quick: false, strain: 0 };
};

export const grow = (p: Plant, dir: V3, metres: number, r: number) => { p.growing = { dir: { ...dir }, left: Math.round(metres / STEP), r, owed: 0 }; };

export function thicken(g: Game, p: Plant, by: number) {
  for (const n of p.nodes.slice(1)) {
    g.solids.remove(n.solid);
    n.r = Math.min(1.6, n.r + 0.4 * by);
    Object.assign(n.solid, node(n.at, n.r).solid);
    g.solids.add(n.solid);
  }
}

/** Takes away everything from a place onward. The seed itself always stays. */
export function cut(g: Game, p: Plant, from: number) {
  const i = Math.max(1, from);
  for (const n of p.nodes.slice(i)) g.solids.remove(n.solid);
  p.nodes.length = Math.min(p.nodes.length, i);
  p.growing = null;
}

export function ignite(p: Plant, i: number, quick = false) {
  if (p.nodes.length < 2) return;
  const n = p.nodes[clamp(i, 1, p.nodes.length - 1)];
  if (!n.burn) n.burn = 0.01;
  p.quick ||= quick;
}

export function stepPlant(g: Game, p: Plant, dt: number) {
  p.brittle = Math.max(0, p.brittle - dt);
  if (p.growing) stretch(g, p, dt);
  if (p.nodes.some((n) => n.burn)) smoulder(g, p, dt);
  if (p.brittle > 0 && g.grounded && p.nodes.slice(1).some((n) => flatDist(n.at, g.pos) < n.solid.r && Math.abs(n.solid.y1 - g.pos.y) < 0.2)) {
    p.strain += dt;
    if (p.strain > 0.9) {
      const i = p.nodes.findIndex((n, k) => k > 0 && dist3(n.at, g.pos) < 1.4);
      if (i > 0) { cut(g, p, i); g.events.push({ kind: 'crack', at: { ...g.pos } }); }
    }
  } else p.strain = 0;
}

function stretch(g: Game, p: Plant, dt: number) {
  const { dir, r } = p.growing!;
  p.growing!.owed += dt * 20;
  while (p.growing && p.growing.owed >= 1) {
    p.growing.owed--;
    const tip = p.nodes[p.nodes.length - 1].at;
    const at = v3(tip.x + dir.x * STEP, tip.y + dir.y * STEP, tip.z + dir.z * STEP);
    // It creeps over the ground, never into it.
    at.y = Math.max(at.y, g.land.heightAt(at.x, at.z) + Math.min(0.3, r));
    let blocked = false;
    g.solids.near(at.x, at.z, (s) => { if (!s.climb && at.y > s.y0 && at.y < s.y1 && Math.hypot(s.x - at.x, s.z - at.z) < s.r) blocked = true; });
    const n = node(at, r);
    p.nodes.push(n);
    g.solids.add(n.solid);
    p.growing.left--;
    if (p.growing.left <= 0 || blocked || p.nodes.length > LONGEST) p.growing = null;
  }
}

function smoulder(g: Game, p: Plant, dt: number) {
  const pace = p.quick ? 9 : 1;
  const all = p.nodes;
  for (let i = 1; i < all.length; i++) {
    const n = all[i];
    if (!n.burn) continue;
    const was = n.burn;
    n.burn += dt * pace;
    if (was < 0.16 && n.burn >= 0.16) {
      for (const o of [all[i - 1], all[i + 1]]) if (o && o !== all[0] && !o.burn) o.burn = 0.01;
      burnAt(g, n.at, n.r + 0.5);
    }
  }
  const gone = all.filter((n) => n.burn > 2.2);
  if (!gone.length) return;
  for (const n of gone) { g.solids.remove(n.solid); g.events.push({ kind: 'ash', at: n.at }); }
  p.nodes = all.filter((n) => n.burn <= 2.2);
  if (p.nodes.length === 1) p.quick = false;
}
