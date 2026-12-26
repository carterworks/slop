import { flatDist, hash2, rng, v3, wrapAngle, type V3 } from '../core/math';
import { BOG, TOWER } from '../world/places';
import { CRAG_TOP } from '../world/land';
import { makeBody, tempoOf, type Body } from './bodies';
import type { Cost } from './craft';
import type { Game } from './game';
import type { Rune } from './runes';

/** What he can do before he has brought anything home. */
export const FIRST_RUNES: readonly Rune[] = ['push', 'pull'];
/** The rest, in the order their stones turn up. */
export const HIDDEN: readonly Rune[] = ['light', 'heat', 'slow', 'cool', 'speed', 'heavy'];
/** How many wait in the valley at once. */
const OUT = 3;
/** What is in a stone once no rune is left to learn. */
export const PRIZE: Cost = { amber: 8, frost: 2, sunstone: 2 };
/** Metres from the tower that its stones lie, the first ones nearest. */
const REACH = [[125, 200], [210, 320], [320, 470]] as const;
/** This near the door it is home. */
export const YARD = 9;

/**
 * A stone too big to carry, already under the spell of whatever is inside it. Light drifts, cool skates and
 * freezes water, slow keeps its motion, and so he has met each rune before he owns it.
 */
export function makeTreasure(g: Game, natures: readonly Rune[], gives: Rune | null, at: V3): Body {
  const b = makeBody(g.newId(), 'treasure', at, 0.78, 1.4);
  const has = (up: Rune, down: Rune) => natures.filter((n) => n === up).length - natures.filter((n) => n === down).length;
  b.treasure = { natures: [...natures], gives, base: { tempo: has('speed', 'slow'), temp: has('heat', 'cool'), weigh: has('heavy', 'light') } };
  const { tempo, temp, weigh } = b.treasure.base;
  Object.assign(b, { tempo: tempoOf(tempo), temp, weigh });
  return b;
}

/** Tops up what waits outside. Whatever he left lying on the way home stays where it is. */
export function strewTreasures(g: Game) {
  const waits = g.treasures;
  for (const rune of HIDDEN) {
    if (waits.length >= OUT) break;
    if (g.runes.has(rune) || waits.some((b) => b.treasure!.gives === rune)) continue;
    waits.push(makeTreasure(g, [rune], rune, lair(g, Math.floor(HIDDEN.indexOf(rune) / 3), waits)));
  }
  for (let i = 0; waits.length < OUT; i++) {
    const r = rng(g.day * 3571 + i * 97);
    const pairs: Rune[][] = [['speed', 'slow'], ['heat', 'cool'], ['heavy', 'light']];
    pairs.splice(Math.floor(r() * 3), 1);
    waits.push(makeTreasure(g, pairs.map((p) => p[Math.floor(r() * 2)]), null, lair(g, 1 + Math.floor(r() * 2), waits)));
  }
}

/** Somewhere open, and well round from the others so that each is its own way to go. */
function lair(g: Game, tier: number, others: readonly Body[]): V3 {
  const [near, far] = REACH[tier];
  const { land, forest } = g;
  let best = v3(0, 0, 0);
  let score = -Infinity;
  forest.spots.lanes.forEach(([a, b], i) => {
    const p = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
    const d = flatDist(p, TOWER);
    if (d < near || d > far || land.slopeAt(p.x, p.z) > 0.3 || land.depthAt(p.x, p.z) > -0.5) return;
    const turn = Math.min(1.6, ...others.map((o) => Math.abs(wrapAngle(Math.atan2(p.x, p.z) - Math.atan2(o.at.x, o.at.z)))));
    const s = turn * 2 + hash2(i, g.day, 911);
    if (s > score) { score = s; best = v3(p.x, land.heightAt(p.x, p.z), p.z); }
  });
  return best;
}

/** By morning nothing is left where it could not be got at. */
export function washUp(g: Game, b: Body) {
  Object.assign(b, { vel: v3(), asleep: false, down: null });
  const { land } = g;
  if (land.depthAt(b.at.x, b.at.z) < 0.5) return;
  for (let r = 2; r < BOG.r; r += 2) for (let i = 0; i < 24; i++) {
    const x = b.at.x + Math.sin(i * 0.2618) * r;
    const z = b.at.z + Math.cos(i * 0.2618) * r;
    if (land.depthAt(x, z) > -0.05 || land.slopeAt(x, z) > 0.5) continue;
    b.at = v3(x, land.heightAt(x, z), z);
    return;
  }
}

export const isHome = (b: Body) => flatDist(b.at, TOWER) < YARD && b.at.y > CRAG_TOP - 1.5;
