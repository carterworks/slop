import { ahead, clamp, dist3, ease, flatDist, mix, v3, type V3 } from '../core/math';
import { makeBody, natureOf, tempoOf, weightOf, type Body } from './bodies';
import { EYE, type Game } from './game';
import { THIN, cut, grow, ignite, thicken, type Plant } from './plants';
import { sum, read, type Dials, type Rune, type Who } from './runes';
import type { Prop, Trial } from './trials';

export type EffectKind = 'beam' | 'updraft' | 'gust' | 'trench' | 'current' | 'fire' | 'shower';

/** Something magic has put in the world for a while. */
export interface Effect {
  id: number;
  kind: EffectKind;
  at: V3;
  age: number;
  life: number;
  r: number;
  h: number;
  rune: Rune;
  /** The long ones run from `at` this way for `h` metres. */
  dir: V3;
}

export interface Hit {
  at: V3;
  what: 'body' | 'plant' | 'prop' | 'wisp' | 'solid' | 'ground' | 'water' | 'fog';
  body?: Body;
  plant?: Plant;
  node?: number;
  prop?: Prop;
  wisp?: Trial;
}

export const RANGE = 38;
/** Where the fog he takes hold of is, when he points at nothing else. */
const FOG = 7;
const STAIR = 3.6;
/** Beyond this it is the fog in between that he takes hold of, unless he means to be pulled there. */
const PLAIN = 15;
const FASTEST = 36;

export const lookOf = (g: Game): V3 => {
  const f = ahead(g.yaw);
  const c = Math.cos(g.pitch);
  return v3(f.x * c, Math.sin(g.pitch), f.z * c);
};
const plus = (a: V3, d: V3, k: number) => v3(a.x + d.x * k, a.y + d.y * k, a.z + d.z * k);
const size = (a: V3) => Math.hypot(a.x, a.y, a.z);
const unit = (a: V3) => { const l = size(a) || 1; return v3(a.x / l, a.y / l, a.z / l); };
const flat = (a: V3) => { const l = Math.hypot(a.x, a.z) || 1; return v3(a.x / l, 0, a.z / l); };
const eyeOf = (g: Game) => v3(g.pos.x, g.pos.y + EYE, g.pos.z);
export const middle = (b: Body) => v3(b.at.x, b.at.y + b.h / 2, b.at.z);

// ---- Taking hold --------------------------------------------------------------------------------

/** What stands at a point, if anything does. */
function touch(g: Game, p: V3, plants: Plant[], props: Prop[]): Hit | null {
  for (const b of g.bodies) if (Math.abs(b.at.x - p.x) < 4 && Math.hypot(b.at.x - p.x, b.at.z - p.z) < b.r + 0.12 && p.y > b.at.y - 0.1 && p.y < b.at.y + b.h + 0.1) return { at: p, what: 'body', body: b };
  for (const plant of plants) for (let i = plant.nodes.length - 1; i >= 0; i--) if (dist3(plant.nodes[i].at, p) < plant.nodes[i].r + 0.3) return { at: p, what: 'plant', plant, node: i };
  for (const prop of props) if (flatDist(prop.at, p) < prop.r + (prop.kind === 'thorn' ? 0.75 : 0.1) && p.y > prop.at.y - 0.2 && p.y < prop.at.y + prop.h + 0.1) return { at: p, what: 'prop', prop };
  let solid = false;
  g.solids.near(p.x, p.z, (s) => { if (!s.climb && p.y > s.y0 && p.y < s.y1 && Math.hypot(s.x - p.x, s.z - p.z) < s.r + 0.05) solid = true; });
  if (solid) return { at: p, what: 'solid' };
  const land = g.land.heightAt(p.x, p.z);
  const water = g.waterAt(p.x, p.z);
  if (water > land && p.y <= water) {
    // Whatever lies on the bottom is what was meant.
    const sunk = g.bodies.find((b) => Math.abs(b.at.x - p.x) < 5 && Math.hypot(b.at.x - p.x, b.at.z - p.z) < b.r + 1.4 && b.at.y < water && b.at.y > water - 6);
    return sunk ? { at: { ...sunk.at }, what: 'body', body: sunk } : { at: v3(p.x, water, p.z), what: 'water' };
  }
  return p.y <= land ? { at: v3(p.x, land, p.z), what: 'ground' } : null;
}

const answers = (p: Prop) => ['brazier', 'thorn', 'ice', 'font'].includes(p.kind);
const nearPlants = (g: Game) => g.plants.filter((p) => flatDist(p.nodes[0].at, g.pos) < 60);

function ray(g: Game, d: V3, range: number, plants: Plant[], props: Prop[]): Hit | null {
  const from = eyeOf(g);
  for (let k = 0.5; k < range; k += 0.3) {
    const hit = touch(g, plus(from, d, k), plants, props);
    if (hit) return hit;
  }
  return null;
}

/** What he is really pointing at. Looking almost at something that would answer counts as looking at it. */
export function grab(g: Game, pulls = false): Hit {
  const plants = nearPlants(g);
  const props = [...g.props(g.pos, RANGE)].filter(answers);
  const from = eyeOf(g);
  const d = lookOf(g);
  const straight = ray(g, d, RANGE, plants, props);
  if (straight && ['body', 'plant', 'prop'].includes(straight.what)) return straight;
  let best: Hit | null = null;
  let least = 1;
  const offer = (p: V3, r: number, hit: Hit) => {
    const l = dist3(p, from);
    if (l < 1 || l > RANGE) return;
    const to = unit(v3(p.x - from.x, p.y - from.y, p.z - from.z));
    const off = Math.acos(clamp(to.x * d.x + to.y * d.y + to.z * d.z, -1, 1)) / (Math.atan2(r + 0.35, l) + 0.035);
    if (off >= least) return;
    const first = ray(g, to, l - r * 0.5 - 0.3, plants, props);
    if (first && dist3(first.at, p) > r + 1) return;
    least = off;
    best = hit;
  };
  // A floe is never what he almost meant: he wants the water beside it, for the next.
  for (const b of g.bodies) if (b.kind !== 'ice' && Math.abs(b.at.x - from.x) < RANGE && Math.abs(b.at.z - from.z) < RANGE) offer(middle(b), b.r, { at: middle(b), what: 'body', body: b });
  for (const plant of plants) { const node = plant.nodes.length - 1; offer(plant.nodes[node].at, 0.3, { at: { ...plant.nodes[node].at }, what: 'plant', plant, node }); }
  for (const prop of props) { const at = v3(prop.at.x, prop.at.y + prop.h * (prop.kind === 'brazier' ? 0.9 : 0.5), prop.at.z); offer(at, Math.min(prop.r, prop.h / 2), { at, what: 'prop', prop }); }
  for (const wisp of g.trials) if (wisp.kind === 'wisp' && !wisp.taken) offer(wisp.chest, 0.4, { at: { ...wisp.chest }, what: 'wisp', wisp });
  const near = straight && (pulls || dist3(straight.at, from) < PLAIN) ? straight : null;
  return best ?? near ?? { at: plus(from, d, FOG), what: 'fog' };
}

function make(g: Game, kind: EffectKind, rune: Rune, at: V3, life: number, o: Partial<Effect> = {}): Effect {
  const e: Effect = { id: g.newId(), kind, rune, at: { ...at }, age: 0, life, r: 1, h: 1, dir: v3(0, 1, 0), ...o };
  g.effects.push(e);
  return e;
}

// ---- Casting ------------------------------------------------------------------------------------

/** Turns the dials of whatever he has hold of. `chosen` when he picked the way himself. False when nothing answers. */
export function cast(g: Game, slots: readonly (Rune | null)[], who: Who, hit: Hit | null, dir: V3, chosen: boolean): boolean {
  const [lead] = sum(slots);
  if (!lead) return false;
  const s = read(slots);
  const at = hit?.body ? middle(hit.body) : (hit?.at ?? eyeOf(g));
  const did = who === 'self' ? onSelf(g, s, dir, chosen)
    : hit!.what === 'body' ? onBody(g, hit!.body!, s, dir, chosen)
    : hit!.what === 'plant' ? onPlant(g, hit!, s, dir, chosen)
    : hit!.what === 'prop' ? onProp(g, hit!, s, dir, chosen)
    : hit!.what === 'wisp' ? onWisp(g, hit!.wisp!, s, dir)
    : hit!.what === 'water' ? onWater(g, at, s, dir, chosen)
    : hit!.what === 'fog' ? onFog(g, at, s, dir, chosen)
    : onRock(g, at, s, dir, chosen);
  if (!did) return false;
  g.events.push({ kind: 'cast', rune: lead, at: { ...g.pos } });
  if (who === 'other') {
    make(g, 'beam', lead, at, 0.25);
    g.events.push({ kind: 'hit', rune: lead, at });
  }
  return true;
}

function onSelf(g: Game, s: Dials, dir: V3, chosen: boolean): boolean {
  // He needs something to have pushed off from, so there is one throw for each landing.
  const thrown = s.force > 0 || (chosen && s.weight > 0);
  if (thrown && g.sprung && !g.grounded) return false;
  if (thrown) g.sprung = true;
  if (s.force > 0) {
    const k = (12 + 6 * (s.force - 1)) * (g.weigh < 0 ? 1.2 : g.weigh > 0 ? 0.7 : 1);
    if (g.mode === 'glide' && !chosen && g.tempo >= 1) g.speed = Math.min(FASTEST, g.speed + 9 * s.force);
    else {
      // A slowed fall is still a fall. Pushed, all of it goes the new way.
      const kept = g.tempo < 1 ? size(g.vel) : g.mode === 'glide' ? g.speed * 0.8 : 0;
      if (g.mode === 'glide') g.fold();
      const v = Math.min(FASTEST, k + kept);
      g.vel = v3(dir.x * v, Math.max(dir.y * v * 1.05, g.grounded ? 3.6 : -FASTEST), dir.z * v);
      if (!kept && !g.grounded && dir.y > -0.3) g.vel.y = Math.max(g.vel.y, 1.5);
      g.grounded = false;
    }
    if (g.tempo < 1) { g.tempo = 1; g.tempoLeft = 0; }
  }
  if (s.force < 0) gather(g, g.pos, null, dir, -s.force, true);
  if (s.tempo) { g.tempo = tempoOf(s.tempo); g.tempoLeft = s.tempo > 0 ? 9 + 3 * s.tempo : 5; }
  if (s.warmth) { g.temp = s.warmth; g.tempLeft = 14 + 4 * Math.abs(s.warmth); }
  if (s.weight) {
    g.weigh = s.weight;
    g.down = chosen && s.weight > 0 ? { ...dir } : null;
    g.weighLeft = g.down ? 2 + s.weight : 12 + 4 * Math.abs(s.weight);
    if (g.down) { if (g.mode === 'glide') g.fold(); g.grounded = false; }
  }
  return true;
}

/** The dials that loose things have. */
function onBody(g: Game, b: Body, s: Dials, dir: V3, chosen: boolean): boolean {
  if (b.kind === 'ice' && s.warmth < 0 && spread(g, b, flat(dir), -s.warmth)) return true;
  b.asleep = false;
  if (s.weight) {
    b.weigh = natureOf(b).weigh + s.weight;
    b.weighLeft = 16;
    b.down = chosen && s.weight > 0 ? { ...dir } : null;
    b.top = b.at.y + (b.weigh < -1 ? -2.6 * b.weigh : 0.5);
    if (s.weight < 0 && b.orbit) b.orbit = null;
  }
  if (s.tempo) for (const o of b.orbit ? g.bodies.filter((q) => q.orbit === b.orbit) : [b]) { o.tempo = tempoOf(natureOf(o).tempo + s.tempo); o.tempoLeft = 10 + 4 * Math.abs(s.tempo); o.asleep = false; }
  if (s.warmth) for (const o of warm(g, b, s.warmth, s.tempo > 0)) if (o !== b && s.force > 0) throwBody(o, dir, s.force);
  if (s.force > 0) throwBody(b, dir, s.force);
  if (s.force < 0) gather(g, middle(b), b, chosen ? dir : unit(v3(g.pos.x - b.at.x, 0, g.pos.z - b.at.z)), -s.force, false);
  return true;
}

/** More cold on a floe makes the next one, on the far side of it. */
function spread(g: Game, b: Body, along: V3, n: number) {
  let made = 0;
  for (let k = b.r + 1.55; k < 20 && made < n + 1; k += 1.5) {
    const p = plus(b.at, along, k);
    if (g.bodies.some((o) => Math.abs(o.at.x - p.x) < 4 && flatDist(o.at, p) < o.r + 1.4)) continue;
    if (!floe(g, p.x, p.z, 1.5)) break;
    made++;
  }
  return made > 0;
}

function throwBody(b: Body, d: V3, n: number) {
  // The slower a thing's time, the more of its motion is left to turn round.
  const kept = b.tempo < 1 ? size(b.vel) : 0;
  const k = Math.min(FASTEST, (12.5 * n) / clamp(weightOf(b), 0.08, 40) ** 0.3 + kept);
  if (kept) { b.tempo = tempoOf(natureOf(b).tempo); b.tempoLeft = 0; }
  Object.assign(b, { vel: v3(d.x * k, d.y * k, d.z * k), orbit: null, asleep: false });
  // Along the ground it needs a hop to get going.
  if (b.weigh >= 0 && Math.abs(d.y) < 0.25) b.vel.y = Math.max(b.vel.y, 3.6);
}

/** Heats or cools a loose thing, and gives back what is left of it. */
export function warm(g: Game, b: Body, n: number, quick = false): Body[] {
  b.asleep = false;
  if (b.kind === 'ice') { if (n > 0) melt(g, b); return n > 0 ? [] : [b]; }
  if (b.kind === 'crate') {
    if (n > 0) { b.burn ||= 0.01; b.quick ||= quick; } else b.burn = 0;
    return [b];
  }
  if (b.kind === 'chest') return [b];
  if (b.kind === 'treasure') { Object.assign(b, { temp: clamp(natureOf(b).temp + n, -2, 2), tempLeft: 16 }); g.events.push({ kind: n > 0 ? 'burn' : 'freeze', at: middle(b) }); return [b]; }
  if (b.temp > 0 && n < 0) return crack(g, b);
  b.temp = clamp(b.temp + n, -3, 3);
  b.tempLeft = 16;
  if (b.temp >= 2 && !b.flat) {
    // Soft stone slumps, and stays slumped.
    b.h *= 0.42;
    b.r *= 1.5;
    b.flat = true;
  }
  g.events.push({ kind: n > 0 ? 'burn' : 'freeze', at: middle(b) });
  return [b];
}

function melt(g: Game, b: Body) {
  g.swapBodies([b], []);
  g.events.push({ kind: 'melt', at: { ...b.at } });
}

/** Hot stone that is cooled in a hurry comes apart in slabs. */
function crack(g: Game, b: Body): Body[] {
  g.events.push({ kind: 'crack', at: middle(b) });
  b.temp = b.tempLeft = 0;
  const r = b.r * (b.flat ? 0.5 : 0.75);
  if (r < 0.32) return [b];
  const h = (b.h * b.r * b.r) / (r * r * 5);
  const pieces = Array.from({ length: 5 }, (_, i) => {
    const a = (i / 5) * 6.283;
    const l = b.r + r * 0.5;
    const at = v3(b.at.x + Math.sin(a) * l, b.at.y + 0.05, b.at.z + Math.cos(a) * l);
    at.y = Math.max(at.y, g.land.heightAt(at.x, at.z));
    const o = makeBody(g.newId(), 'boulder', at, r, h);
    Object.assign(o, { flat: true, mass: b.mass / 5, vel: v3(b.vel.x + Math.sin(a) * 2.6, b.vel.y + 1.5, b.vel.z + Math.cos(a) * 2.6), weigh: b.weigh, weighLeft: b.weighLeft, top: b.top });
    return o;
  });
  g.swapBodies([b], pieces);
  return pieces;
}

/**
 * Draws what lies one way from a place toward it. Things meet in proportion to their weight, so what is fixed or
 * heavier than he is stays put, and he comes.
 */
function gather(g: Game, at: V3, held: Body | null, dir: V3, n: number, self: boolean) {
  const far = 14 + 8 * n;
  const lies = (p: V3) => { const d = v3(p.x - at.x, p.y - at.y, p.z - at.z); const l = size(d); return l > 0.6 && l < far && (d.x * dir.x + d.y * dir.y + d.z * dir.z) / l > 0.72; };
  const toss = (b: Body, to: V3, share: number, stop: number) => {
    const l = dist3(to, b.at) || 1;
    const t = clamp(l / 11, 0.4, 1.4);
    const near = Math.max(0, 1 - (b.r + stop) / l) * share;
    b.vel = v3(((to.x - b.at.x) * near) / t, b.weigh < 0 ? ((to.y - b.at.y) * near) / t : ((to.y - b.at.y) * share) / t + 9 * t * share, ((to.z - b.at.z) * near) / t);
    Object.assign(b, { orbit: null, asleep: false });
  };
  for (const b of g.bodies) if (b !== held && !b.orbit && Math.abs(b.at.x - at.x) < far && lies(b.at)) toss(b, at, held ? weightOf(held) / (weightOf(held) + weightOf(b)) : 1, self ? 1.6 : 0.4);
  for (const t of g.trials) if (t.kind === 'wisp' && !t.taken && lies(t.chest)) { if (self) g.loot(t); else { t.chest = plus(at, dir, 0.6); t.still = 2; } }
  if (self) { for (const i of g.items) if (!i.taken && Math.abs(i.at.x - at.x) < far && lies(i.at)) g.take(i); return; }
  if (!lies(eyeOf(g))) return;
  const mine = 3 ** g.weigh;
  const share = held ? weightOf(held) / (weightOf(held) + mine) : 1;
  if (held && share < 0.75) toss(held, g.pos, 1 - share * 0.5, 1.6);
  if (share >= 0.4) {
    g.hook = { at: { ...at }, age: 0 };
    if (g.mode === 'glide') g.fold();
  }
}

function onPlant(g: Game, hit: Hit, s: Dials, dir: V3, chosen: boolean): boolean {
  const p = hit.plant!;
  const bare = p.nodes.length < 2;
  let did = false;
  if (s.warmth > 0) {
    if (bare) return false;
    ignite(p, hit.node!, s.tempo > 0);
    g.events.push({ kind: 'burn', at: hit.at });
    return true;
  }
  if (s.weight > 0 && !bare) { thicken(g, p, s.weight); did = true; }
  if (s.tempo > 0) {
    grow(p, dir, 8 * s.tempo, THIN + 0.4 * Math.max(0, s.weight));
    g.events.push({ kind: 'grow', at: hit.at });
    did = true;
  }
  if (s.warmth < 0 && !bare) { p.brittle = 25; for (const n of p.nodes) n.burn = 0; g.events.push({ kind: 'freeze', at: hit.at }); did = true; }
  if (s.force > 0 && p.brittle > 0) { cut(g, p, hit.node!); g.events.push({ kind: 'crack', at: hit.at }); did = true; }
  if (s.force < 0) { gather(g, hit.at, null, back(g, hit.at, dir, chosen), -s.force, false); did = true; }
  return did;
}

const back = (g: Game, at: V3, dir: V3, chosen: boolean) => (chosen ? dir : unit(v3(g.pos.x - at.x, g.pos.y + EYE - at.y, g.pos.z - at.z)));

function onProp(g: Game, hit: Hit, s: Dials, dir: V3, chosen: boolean): boolean {
  const p = hit.prop!;
  if (s.force < 0) { gather(g, hit.at, null, back(g, hit.at, dir, chosen), -s.force, false); return true; }
  if (s.warmth > 0) { burnAt(g, hit.at, 0.8); return true; }
  if (s.warmth < 0 && p.kind === 'thorn') { p.state = 1; p.burn = 0; g.events.push({ kind: 'freeze', at: p.at }); }
  if (s.warmth < 0 && p.kind === 'font' && !p.state) { p.state = 1; g.events.push({ kind: 'freeze', at: p.at }); }
  if (s.force > 0 && p.kind === 'thorn' && p.state) { g.clearProp(p); g.events.push({ kind: 'crack', at: hit.at }); return true; }
  return s.warmth < 0;
}

function onWisp(g: Game, t: Trial, s: Dials, dir: V3): boolean {
  if (s.tempo < 0) t.still = 7 * -s.tempo;
  if (s.force < 0) { t.chest = plus(eyeOf(g), lookOf(g), 1); t.still = 1; }
  if (s.force > 0) t.vel = v3(dir.x * 14, 0, dir.z * 14);
  return s.tempo < 0 || s.force !== 0;
}

/** Ground, trees and walls do not move, whatever is done to them. */
function onRock(g: Game, at: V3, s: Dials, dir: V3, chosen: boolean): boolean {
  if (s.force < 0) { gather(g, at, null, back(g, at, dir, chosen), -s.force, false); return true; }
  if (s.warmth > 0) { make(g, 'fire', 'heat', at, 7 + 4 * s.warmth, { r: 0.6 + 0.3 * s.warmth, h: 8 }); g.events.push({ kind: 'burn', at }); return true; }
  if (s.warmth < 0) { douse(g, at, 2 + s.warmth * -1); g.events.push({ kind: 'freeze', at }); return true; }
  return false;
}

function onWater(g: Game, at: V3, s: Dials, dir: V3, chosen: boolean): boolean {
  const along = flat(dir);
  if (s.warmth > 0) { steam(g, at, s.warmth); return true; }
  if (s.warmth < 0) {
    for (let i = 0; i <= -s.warmth; i++) {
      const p = plus(at, along, i * 2.9);
      const b = floe(g, p.x, p.z, 1.5);
      if (b && s.force > 0) throwBody(b, along, s.force);
      if (b && s.weight < 0) onBody(g, b, { force: 0, tempo: 0, warmth: 0, weight: s.weight }, dir, chosen);
    }
    return true;
  }
  if (s.weight > 0) {
    // Only one at a time, since the picture can only part the water once.
    g.effects = g.effects.filter((e) => e.kind !== 'trench');
    // It reaches back to the bank, or he could not get in.
    make(g, 'trench', 'heavy', plus(at, along, -10), 16 + 6 * s.weight, { r: 1.5 + 0.4 * s.weight, h: 18 + 10 * s.weight, dir: along });
    return true;
  }
  if (s.tempo > 0 || s.force > 0) {
    make(g, 'current', s.tempo > 0 ? 'speed' : 'push', plus(at, along, -3), s.tempo > 0 ? 14 : 2, { r: 2.6, h: 18 + 10 * Math.max(s.tempo, s.force), dir: along });
    return true;
  }
  return false;
}

/** Fog is water that has not made up its mind. */
function onFog(g: Game, at: V3, s: Dials, dir: V3, chosen: boolean): boolean {
  if (s.warmth < -1) {
    const n = -s.warmth - 1;
    // Near and low enough to be the next step of a stair for somebody who looks straight ahead.
    const eye = eyeOf(g);
    const p = plus(eye, unit(v3(at.x - eye.x, at.y - eye.y, at.z - eye.z)), STAIR);
    const b = makeBody(g.newId(), 'ice', v3(p.x, p.y - 0.65, p.z), 1 + 0.35 * (n - 1), 0.4);
    b.tempLeft = 70;
    b.temp = -1;
    g.swapBodies([], [b]);
    if (s.weight || s.tempo) onBody(g, b, { ...s, force: 0, warmth: 0 }, dir, chosen);
    if (s.weight < 0) { b.top = b.at.y + (s.weight < -1 ? -2.6 * s.weight : 0); b.weighLeft = 40; }
    if (s.force > 0) throwBody(b, dir, s.force);
    g.events.push({ kind: 'freeze', at });
    return true;
  }
  if (s.warmth < 0 || s.weight > 0) { make(g, 'shower', 'cool', v3(at.x, g.land.heightAt(at.x, at.z), at.z), 5, { r: 2.2 + Math.max(0, s.weight), h: Math.max(3, at.y - g.land.heightAt(at.x, at.z)) }); return true; }
  if (s.warmth > 0) { make(g, 'updraft', 'heat', v3(at.x, Math.max(g.land.heightAt(at.x, at.z), at.y - 14), at.z), 8 + 3 * s.warmth, { r: 2.8, h: 24 + 6 * s.warmth }); return true; }
  if (s.tempo > 0 || s.force > 0) { make(g, 'gust', s.tempo > 0 ? 'speed' : 'push', plus(at, dir, -4), 3 + 2 * Math.max(0, s.tempo), { r: 3, h: 22 + 10 * Math.max(s.tempo, s.force), dir: { ...dir } }); return true; }
  return false;
}

// ---- Heat, cold and water, whoever brought them --------------------------------------------------

export function steam(g: Game, at: V3, n: number) {
  make(g, 'updraft', 'heat', at, 8 + 3 * n, { r: 2.8, h: 12 + 7 * n });
  g.events.push({ kind: 'steam', at });
}

function floe(g: Game, x: number, z: number, r: number): Body | null {
  const water = g.waterAt(x, z);
  if (water - g.land.heightAt(x, z) < 0.2) return null;
  const b = makeBody(g.newId(), 'ice', v3(x, water - 0.28, z), r, 0.4);
  Object.assign(b, { temp: -1, tempLeft: 70 });
  g.swapBodies([], [b]);
  g.events.push({ kind: 'freeze', at: b.at });
  return b;
}

/** Everything near enough to a flame catches, lights, melts or thaws, each in its own way. */
export function burnAt(g: Game, at: V3, r: number) {
  for (const p of g.props(at, r)) {
    if (at.y < p.at.y - r - 0.5 || at.y > p.at.y + p.h + r) continue;
    const top = v3(p.at.x, p.at.y + p.h, p.at.z);
    if (p.kind === 'brazier' && !p.state) { p.state = 1; g.events.push({ kind: 'burn', at: top }); }
    if (p.kind === 'thorn' && !p.burn) { p.burn = 0.01; g.events.push({ kind: 'burn', at: p.at }); }
    if (p.kind === 'ice') { g.clearProp(p); g.events.push({ kind: 'melt', at: p.at }); }
    if (p.kind === 'font' && p.state === 1) { p.state = 2; g.events.push({ kind: 'melt', at: p.at }); }
  }
  for (const p of g.plants) if (flatDist(p.nodes[0].at, at) < 50) p.nodes.forEach((n, i) => { if (i && !n.burn && dist3(n.at, at) < r + n.r) ignite(p, i); });
  for (const b of [...g.bodies]) if ((b.kind === 'crate' || b.kind === 'ice') && !b.burn && Math.abs(b.at.x - at.x) < 6 && dist3(middle(b), at) < r + b.r) warm(g, b, 1);
}

function douse(g: Game, at: V3, r: number) {
  for (const e of g.effects) if (e.kind === 'fire' && dist3(e.at, at) < r + e.r) e.life = 0;
  for (const p of g.plants) for (const n of p.nodes) if (n.burn && dist3(n.at, at) < r) n.burn = 0;
  for (const b of g.bodies) if (b.burn && dist3(b.at, at) < r + b.r) b.burn = 0;
}

// ---- What goes on by itself ---------------------------------------------------------------------

/** How far along a long effect a point is, or null when it is outside. */
export function within(e: Effect, p: V3, pad = 0): number | null {
  const d = v3(p.x - e.at.x, p.y - e.at.y, p.z - e.at.z);
  const k = d.x * e.dir.x + (e.kind === 'gust' ? d.y * e.dir.y : 0) + d.z * e.dir.z;
  if (k < 0 || k > e.h) return null;
  const off = Math.hypot(d.x - e.dir.x * k, e.kind === 'gust' ? d.y - e.dir.y * k : 0, d.z - e.dir.z * k);
  return off < e.r + pad ? k : null;
}

export function stepMagic(g: Game, dt: number) {
  if (g.temp > 0) burnAt(g, v3(g.pos.x, g.pos.y + 0.5, g.pos.z), 0.8);
  for (const b of g.near) stepHeat(g, b, dt);
  for (const e of [...g.effects]) {
    e.age += dt;
    if (e.kind === 'fire') { burnAt(g, e.at, e.r + 0.4); draft(g, e, 3.6); }
    else if (e.kind === 'updraft') draft(g, e, 7);
    else if (e.kind === 'gust' || e.kind === 'current') carry(g, e, dt);
    else if (e.kind === 'shower') rain(g, e);
  }
  g.effects = g.effects.filter((e) => e.age < e.life);
}

function stepHeat(g: Game, b: Body, dt: number) {
  if (b.kind === 'ice') { if (b.tempLeft <= 0) melt(g, b); return; }
  if (b.burn) {
    b.burn += dt * (b.quick ? 9 : 1);
    if (b.burn > 0.4) burnAt(g, middle(b), b.r + 0.6);
    if (b.burn > 4) { g.swapBodies([b], []); g.events.push({ kind: 'ash', at: middle(b) }); }
    return;
  }
  if (!b.temp) return;
  const water = g.waterAt(b.at.x, b.at.z);
  const wet = water > b.at.y + 0.1 && water > g.land.heightAt(b.at.x, b.at.z) + 0.2;
  if (b.kind === 'treasure') {
    if (b.temp > 0) burnAt(g, middle(b), b.r + 0.35);
    if (!wet) return;
    b.asleep = false;
    if (b.temp > 0) {
      // It cannot bear to touch water, and skips over it on its own steam.
      b.at.y = water;
      b.vel.y = 7 + b.temp;
      if (!g.effects.some((e) => e.kind === 'updraft' && flatDist(e.at, b.at) < 3)) steam(g, v3(b.at.x, water, b.at.z), b.temp);
      return;
    }
    if (!g.bodies.some((o) => o.kind === 'ice' && flatDist(o.at, b.at) < 1.6)) floe(g, b.at.x, b.at.z, 2.4);
    b.at.y = water + 0.14;
    b.vel.y = Math.max(0, b.vel.y);
    return;
  }
  if (b.temp > 0) {
    burnAt(g, middle(b), b.r + 0.35);
    if (wet) { steam(g, v3(b.at.x, water, b.at.z), b.temp); crack(g, b); }
  } else if (wet) {
    b.temp = b.tempLeft = 0;
    floe(g, b.at.x, b.at.z, 2.4);
  }
}

/** Moving air has to stand on something, so it gives out some way above the ground. */
const THIN_AIR = 34;
const bears = (g: Game) => clamp((Math.max(g.land.heightAt(g.pos.x, g.pos.z), g.waterAt(g.pos.x, g.pos.z)) + THIN_AIR - g.pos.y) / 8, 0, 1);

/** Warm air bears up him and whatever is light. */
function draft(g: Game, e: Effect, speed: number) {
  const inside = (p: V3, r: number) => flatDist(p, e.at) < e.r + r && p.y > e.at.y - 1.5 && p.y < e.at.y + e.h;
  if (inside(g.pos, g.mode === 'glide' ? 2.4 : 0) && (e.kind === 'updraft' || g.mode === 'glide')) g.updraft = Math.max(g.updraft, speed * clamp((e.at.y + e.h - g.pos.y) / 3, 0.2, 1) * bears(g));
  for (const b of g.near) if (b.weigh < 0 && inside(b.at, 0)) { b.vel.y = Math.max(b.vel.y, 3); b.asleep = false; }
}

/** Wind and water that go somewhere take things along. */
function carry(g: Game, e: Effect, dt: number) {
  const pace = e.kind === 'current' ? 7 : 17;
  const drag = (v: V3, k: number) => { for (const c of ['x', 'y', 'z'] as const) if (c !== 'y' || e.kind === 'gust') v[c] = mix(v[c], e.dir[c] * pace, ease(k, dt)); };
  for (const b of g.near) {
    if (b.orbit || within(e, b.at, b.r) === null) continue;
    if (e.kind === 'current' ? b.at.y < g.waterAt(b.at.x, b.at.z) : true) { drag(b.vel, e.kind === 'current' ? 1.6 : 1.4 / clamp(weightOf(b), 0.12, 9)); b.asleep = false; }
  }
  if (e.kind !== 'gust' || within(e, g.pos, 1) === null) return;
  if (g.mode === 'glide') { g.speed = Math.min(FASTEST, g.speed + 14 * dt); g.updraft = Math.max(g.updraft, (1.5 + Math.max(0, e.dir.y) * 9) * bears(g)); }
  else if (!g.grounded || g.weigh < 0) { drag(g.vel, g.weigh < 0 ? 3 : 1.6); if (e.dir.y > 0.3) g.grounded = false; }
}

function rain(g: Game, e: Effect) {
  if (e.age < 0.6) return;
  douse(g, e.at, e.r + 1);
  for (const p of g.plants) if (p.nodes.length === 1 && !p.growing && flatDist(p.nodes[0].at, e.at) < e.r) { grow(p, v3(0, 1, 0), 3, THIN); g.events.push({ kind: 'grow', at: p.nodes[0].at }); }
  for (const b of g.near) if (b.temp > 0 && b.kind !== 'treasure' && flatDist(b.at, e.at) < e.r) crack(g, b);
}
