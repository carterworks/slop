import { flatDist, hash2, rng, v3, type V3 } from '../core/math';
import { BOG, RIVER } from '../world/places';
import { makeBody, type Body } from './bodies';
import type { Material } from './craft';
import type { Game } from './game';
import { roofOf } from './sites';
import type { Solid } from './solids';

export type TrialKind = 'buried' | 'perch' | 'plate' | 'wisp' | 'thorns' | 'braziers' | 'twins' | 'ice' | 'sunken' | 'rings' | 'orbit' | 'trio' | 'heap';

/** Something fixed that answers to magic. */
export interface Prop {
  kind: 'thorn' | 'ice' | 'brazier' | 'bars' | 'plate' | 'glyph' | 'pillar' | 'font';
  at: V3;
  r: number;
  h: number;
  /** 0 as found; 1 lit, stilled, joined or pressed; 2 flowing. */
  state: number;
  /** Seconds since thorns began to stir. */
  burn: number;
  /** The weight that will press it. */
  need: number;
  gone: boolean;
  solids: Solid[];
}

export interface Trial {
  id: number;
  kind: TrialKind;
  at: V3;
  props: Prop[];
  bodies: Body[];
  /** Where the prize is, which for some of these moves. */
  chest: V3;
  open: boolean;
  taken: boolean;
  loot: Partial<Record<Material, number>>;
  hoops: V3[];
  next: number;
  vel: V3;
  /** Seconds a wisp will stay where it is. */
  still: number;
}

export const HOOP_R = 2.6;
/** How far to either side of him his others stand. */
export const SPREAD = 2.6;

const ring = (n: number, r: number, at: V3, thick: number, h: number): Solid[] =>
  Array.from({ length: n }, (_, i) => ({ x: at.x + Math.sin((i / n) * 6.283) * r, z: at.z + Math.cos((i / n) * 6.283) * r, r: thick, y0: at.y - 1, y1: at.y + h }));

export const prop = (kind: Prop['kind'], at: V3, r: number, h: number, solids: Solid[] = []): Prop => ({ kind, at, r, h, state: 0, burn: 0, need: 0, gone: false, solids });

const COMMON: Material[] = ['moss', 'ember', 'dew', 'feather', 'slate'];

/** Lays out a day's worth of things to try. The same spots, never the same things at them. */
export function layTrials(g: Game): Trial[] {
  const { land, forest, day } = g;
  const out: Trial[] = [];
  const body = (kind: Body['kind'], x: number, z: number, r: number) => makeBody(g.newId(), kind, v3(x, land.heightAt(x, z), z), r);
  const add = (kind: TrialKind, x: number, z: number, r: () => number, y = land.heightAt(x, z)): Trial => {
    const hard = kind !== 'buried' && kind !== 'wisp' && kind !== 'perch';
    const loot: Trial['loot'] = { amber: hard ? 2 : 1 };
    for (let i = 0; i < 3; i++) { const m = COMMON[Math.floor(r() * COMMON.length)]; loot[m] = (loot[m] ?? 0) + 1; }
    if (land.coverAt(x, z, 0) > 0.4) loot.frost = 2;
    if (land.coverAt(x, z, 1) > 0.4) loot.sunstone = 2;
    const at = v3(x, y, z);
    const t: Trial = { id: out.length, kind, at, props: [], bodies: [], chest: { ...at }, open: false, taken: false, loot, hoops: [], next: 0, vel: v3(), still: 0 };
    out.push(t);
    return t;
  };
  const plate = (t: Trial, x: number, z: number, size: number, need: number) => t.props.push({ ...prop('plate', v3(x, land.heightAt(x, z), z), size, 0.1), need });
  const cage = (t: Trial) => t.props.push(prop('bars', t.at, 1.25, 3.2, ring(10, 1.25, t.at, 0.28, 3.2)));

  for (const s of forest.spots.list) {
    const r = rng(day * 7349 + s.id * 101);
    const cold = land.coverAt(s.x, s.z, 0) > 0.4;
    const pick = r();
    const kind: TrialKind = cold && pick < 0.4 ? 'ice' : pick < 0.17 ? 'buried' : pick < 0.34 ? 'perch' : pick < 0.46 ? 'plate' : pick < 0.56 ? 'wisp' : pick < 0.64 ? 'thorns' : pick < 0.7 ? 'braziers' : pick < 0.77 ? 'twins' : pick < 0.85 ? 'orbit' : pick < 0.93 ? 'trio' : 'heap';
    const t = add(kind, s.x, s.z, r);
    const around = (d: number, a = r() * 6.283) => ({ x: s.x + Math.sin(a) * d, z: s.z + Math.cos(a) * d });
    if (kind === 'buried') t.bodies.push(body('boulder', s.x, s.z, 1.15 + r() * 0.45));
    else if (kind === 'perch') {
      const h = 5 + r() * 6;
      t.props.push(prop('pillar', t.at, 1.3, h, [{ x: s.x, z: s.z, r: 1.3, y0: t.at.y - 2, y1: t.at.y + h }]));
      t.chest.y += h;
      if (r() < 0.6) { const p = around(5); t.bodies.push(body('crate', p.x, p.z, 0.8)); }
      t.open = true;
    } else if (kind === 'plate') {
      cage(t);
      const p = around(5.2);
      plate(t, p.x, p.z, 1.35, 0.14);
      const b = around(6 + r() * 4);
      t.bodies.push(body('boulder', b.x, b.z, 0.85 + r() * 0.3));
      if (r() < 0.5) { const c = around(7); t.bodies.push(body('crate', c.x, c.z, 0.75)); }
    } else if (kind === 'heap') {
      cage(t);
      const a = r() * 6.283;
      const p = around(5.4, a);
      plate(t, p.x, p.z, 1.6, 1.25);
      for (const [d, q] of [[8.6, 0.05], [8.4, 0.42], [10.8, 0.2]]) { const b = around(d, a + q); t.bodies.push(body('boulder', b.x, b.z, 0.8 + r() * 0.06)); }
    } else if (kind === 'trio') {
      cage(t);
      const a = r() * 6.283;
      const p = around(5.6, a);
      for (const k of [-1, 0, 1]) plate(t, p.x + Math.cos(a) * k * SPREAD, p.z - Math.sin(a) * k * SPREAD, 1.05, 0.02);
    } else if (kind === 'orbit') {
      t.open = true;
      const orbit = { at: t.at, r: 3.1, n: 7, turn: r() * 6.283, still: 0 };
      for (let i = 0; i < orbit.n; i++) { const b = body('boulder', s.x, s.z, 0.72); Object.assign(b, { orbit, phase: (i / orbit.n) * 6.283 }); t.bodies.push(b); }
    } else if (kind === 'wisp') t.chest.y += 1.2;
    else if (kind === 'thorns') t.props.push(prop('thorn', t.at, 1.7, 2.7, ring(9, 1.7, t.at, 0.7, 2.7)));
    else if (kind === 'ice') t.props.push(prop('ice', t.at, 1.25, 2.4, [{ x: s.x, z: s.z, r: 1.25, y0: t.at.y - 1, y1: t.at.y + 2.4 }]));
    else if (kind === 'braziers') {
      cage(t);
      const a = r() * 6.283;
      for (let i = 0; i < 3; i++) { const p = around(5.5, a + i * 2.094); const y = land.heightAt(p.x, p.z); t.props.push(prop('brazier', v3(p.x, y, p.z), 0.4, 1.3, [{ x: p.x, z: p.z, r: 0.4, y0: y - 1, y1: y + 1.2 }])); }
    } else if (kind === 'twins') {
      cage(t);
      const a = r() * 6.283;
      for (const q of [0, Math.PI]) { const p = around(6.5, a + q); const y = land.heightAt(p.x, p.z); t.props.push(prop('glyph', v3(p.x, y, p.z), 0.6, 3, [{ x: p.x, z: p.z, r: 0.6, y0: y - 1, y1: y + 3 }])); }
    }
  }

  // Chests that rolled into the water.
  for (let i = 0, tries = 0; i < 9 && tries < 400; tries++) {
    const a = hash2(day, tries, 5);
    const b = hash2(day, tries, 6);
    const seg = 3 + Math.floor(a * (RIVER.length - 4));
    const bog = tries % 3 === 0;
    const [x, z] = bog ? [BOG.x + Math.sin(a * 6.283) * (45 + b * 70), BOG.z + Math.cos(a * 6.283) * (45 + b * 70)]
      : [RIVER[seg][0] + (RIVER[seg + 1]?.[0] - RIVER[seg][0]) * b, RIVER[seg][1] + (RIVER[seg + 1]?.[1] - RIVER[seg][1]) * b];
    if (!(land.depthAt(x, z) > 0.85) || out.some((t) => t.kind === 'sunken' && flatDist(t.at, { x, z }) < 60)) continue;
    const t = add('sunken', x, z, rng(day * 31 + tries));
    t.bodies.push(body('chest', x, z, 0.55));
    t.open = true;
    i++;
  }

  // Hoops lead away from the roof, so the first look of the morning offers a few ways to go.
  for (let c = 0; c < 6; c++) {
    const r = rng(day * 977 + c);
    let a = (c / 6) * 6.283 + (r() - 0.5) * 0.6;
    const bend = (r() - 0.5) * 0.16;
    const t = add('rings', 0, 0, r, roofOf(g.built));
    let [x, z] = [0, 0];
    let y = roofOf(g.built) + 1;
    for (let i = 0; i < 5; i++) {
      const d = i ? 34 : 38;
      x += Math.sin(a) * d;
      z += Math.cos(a) * d;
      a += bend;
      y -= d / 7.2;
      t.hoops.push(v3(x, Math.max(y, land.heightAt(x, z) + 5), z));
    }
    t.at = t.hoops[0];
    t.chest = t.hoops[4];
  }
  return out;
}
