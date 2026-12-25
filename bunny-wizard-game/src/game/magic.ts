import { ahead, clamp, dist3, mix, v3, type V3 } from '../core/math';
import { bondBodies, makeBody, restBody, group, type Body } from './bodies';
import { EYE, type Game, type Wand } from './game';
import { read, type Move, type Rune } from './runes';
import type { Solid } from './solids';
import type { Prop } from './trials';

export type EffectKind = 'bolt' | 'wave' | 'ice' | 'strand' | 'anchor';

/** What a spell has hold of. Its later clicks act on the same things. */
export interface Grip {
  at: V3 | null;
  bodies: Body[];
}

/** Something magic has put in the world for a while. */
export interface Effect {
  id: number;
  kind: EffectKind;
  at: V3;
  age: number;
  life: number;
  r: number;
  solids: Solid[];
  /** For its colour. */
  rune: Rune;
  vel?: V3;
  step?: Move[];
  wand?: Wand;
  grip?: Grip;
  onto?: Body | null;
  mark?: Prop | null;
}

export interface Hit {
  at: V3;
  what: 'body' | 'solid' | 'ground' | 'water' | 'air';
  body?: Body;
}

export const AREA = 5.5;
const BOLT = 46;
const FASTEST = 34;
/** Pieces in the world at once, past which nothing will divide. */
const CROWD = 160;

const lookOf = (g: Game): V3 => {
  const f = ahead(g.yaw);
  const c = Math.cos(g.pitch);
  return v3(f.x * c, Math.sin(g.pitch), f.z * c);
};
const plus = (a: V3, d: V3, k: number) => v3(a.x + d.x * k, a.y + d.y * k, a.z + d.z * k);
const size = (a: V3) => Math.hypot(a.x, a.y, a.z);
const eyeOf = (at: V3) => v3(at.x, at.y + EYE, at.z);
const middle = (b: Body) => v3(b.at.x, b.at.y + b.h / 2, b.at.z);

/** What stands at a point, if anything does. */
function touch(g: Game, p: V3): Hit | null {
  for (const b of g.bodies) if (Math.abs(b.at.x - p.x) < 4 && Math.hypot(b.at.x - p.x, b.at.z - p.z) < b.r + 0.12 && p.y > b.at.y - 0.1 && p.y < b.at.y + b.h + 0.1) return { at: p, what: 'body', body: b };
  let solid = false;
  g.solids.near(p.x, p.z, (s) => { if (p.y > s.y0 && p.y < s.y1 && Math.hypot(s.x - p.x, s.z - p.z) < s.r + 0.05) solid = true; });
  if (solid) return { at: p, what: 'solid' };
  const land = g.land.heightAt(p.x, p.z);
  const water = g.land.waterAt(p.x, p.z);
  if (water > land && p.y <= water) {
    // Whatever lies on the bottom is what was meant.
    const sunk = g.bodies.find((b) => Math.abs(b.at.x - p.x) < 5 && Math.hypot(b.at.x - p.x, b.at.z - p.z) < b.r + 1.4 && b.at.y < water && b.at.y > water - 6);
    return sunk ? { at: { ...sunk.at }, what: 'body', body: sunk } : { at: v3(p.x, water, p.z), what: 'water' };
  }
  return p.y <= land ? { at: v3(p.x, land, p.z), what: 'ground' } : null;
}

function ray(g: Game, from: V3, d: V3, range: number): Hit | null {
  for (let k = 0.5; k < range; k += 0.3) {
    const hit = touch(g, plus(from, d, k));
    if (hit) return hit;
  }
  return null;
}

/** Where he is really pointing. Looking almost at something that would answer counts as looking at it. */
function meant(g: Game): V3 {
  const from = eyeOf(g.pos);
  const d = lookOf(g);
  if (ray(g, from, d, 36)?.body) return d;
  let best = d;
  let least = 1;
  const offer = (p: V3, r: number) => {
    const l = dist3(p, from);
    if (l < 1.5 || l > 36) return;
    const to = v3((p.x - from.x) / l, (p.y - from.y) / l, (p.z - from.z) / l);
    const off = Math.acos(clamp(to.x * d.x + to.y * d.y + to.z * d.z, -1, 1)) / (Math.atan2(r + 0.35, l) + 0.035);
    if (off >= least) return;
    const first = ray(g, from, to, l - r * 0.5 - 0.3);
    if (first && dist3(first.at, p) > r + 1) return;
    least = off;
    best = to;
  };
  for (const b of g.bodies) if (Math.abs(b.at.x - from.x) < 36 && Math.abs(b.at.z - from.z) < 36) offer(middle(b), b.r);
  for (const p of g.props(g.pos, 34)) if (['glyph', 'brazier', 'thorn', 'ice', 'font'].includes(p.kind)) offer(v3(p.at.x, p.at.y + p.h * (p.kind === 'brazier' ? 0.9 : 0.5), p.at.z), Math.min(p.r, p.h / 2));
  for (const t of g.trials) if (t.kind === 'wisp' && !t.taken) offer(t.chest, 0.4);
  return best;
}

export const aim = (g: Game, range: number): Hit | null => ray(g, eyeOf(g.pos), meant(g), range);

function make(g: Game, kind: EffectKind, rune: Rune, at: V3, life: number, o: Partial<Effect> = {}): Effect {
  const e: Effect = { id: g.newId(), kind, rune, at: { ...at }, age: 0, life, r: 1, solids: [], ...o };
  g.effects.push(e);
  if (e.solids.length) g.settleSolids();
  return e;
}

// ---- Casting ------------------------------------------------------------------------------------

/** Plays the wand's next step. False when there is nothing to do, or nothing to do it to. */
export function cast(g: Game, w: Wand): boolean {
  const steps = read(w.slots);
  const step = steps[w.at];
  if (!step) return false;
  if (w.target === 'self') {
    let did = false;
    for (const [r, n] of step) did = onSelf(g, r, n, lookOf(g)) || did;
    if (!did) return false;
  } else if (w.at === 0) {
    const d = meant(g);
    w.grip = { at: null, bodies: [] };
    for (const p of [g.pos, ...g.echoes])
      make(g, 'bolt', step[0][0], plus(plus(eyeOf(p), d, 0.6), v3(0, -0.12, 0), 1), 1.5, { vel: v3(d.x * BOLT, d.y * BOLT, d.z * BOLT), step, wand: w, grip: w.grip, r: 0.2 });
  } else {
    if (!w.grip?.at) return false;
    act(g, w.grip, step, lookOf(g), w.target === 'area');
    if (w.target === 'area') for (const [r, n] of step) if (r !== 'one' && dist3(g.pos, w.grip.at) < AREA) onSelf(g, r, n, lookOf(g));
  }
  g.events.push({ kind: 'cast', rune: step[0][0], at: { ...g.pos } });
  w.at = (w.at + 1) % steps.length;
  w.idle = 0;
  return true;
}

function onSelf(g: Game, r: Rune, n: number, d: V3): boolean {
  const { vel } = g;
  switch (r) {
    case 'one': {
      if (g.tie) { g.untie(); return true; }
      const hit = aim(g, 24 + 8 * n);
      if (!hit || hit.what === 'water') return false;
      if (hit.body) {
        const b = hit.body;
        Object.assign(b, { held: 0, orbit: null, asleep: false });
        g.tie = { to: b, off: v3(b.at.x - g.pos.x, Math.max(0.35, b.at.y - g.pos.y), b.at.z - g.pos.z), left: 14 * n };
      } else g.cling = 8 * n;
      return true;
    }
    case 'many': g.spread = 14; g.others = 2 * n; g.abreast = g.yaw; return true;
    case 'rest': {
      const saved = g.still?.saved ?? { ...vel };
      if (g.mode === 'glide') g.fold();
      g.still = { left: 3 + 2 * n, saved };
      g.vel = v3();
      return true;
    }
    case 'change': {
      if (g.mode === 'glide') { g.speed = Math.min(FASTEST, g.speed + 9 * n); return true; }
      const saved = g.still ? size(g.still.saved) : 0;
      g.still = null;
      const k = Math.min(FASTEST, (12 + 5 * (n - 1) + saved) * (g.spread > 0 ? 1.15 : 1));
      g.vel = v3(vel.x * 0.4 + d.x * k, Math.max(d.y * k * 1.05, g.grounded ? 3.4 : 1.5), vel.z * 0.4 + d.z * k);
      if (!g.grounded && d.y < -0.3) g.vel.y = d.y * k;
      g.grounded = false;
      return true;
    }
  }
}

/** Works a step on whatever the spell has hold of. */
function act(g: Game, grip: Grip, step: Move[], d: V3, wide: boolean) {
  const at = grip.at!;
  const reach = wide ? AREA : 0.6;
  for (const [r, n] of step) {
    grip.bodies = grip.bodies.filter((b) => g.bodies.includes(b));
    switch (r) {
      case 'one': join(g, grip, n, wide); break;
      case 'many': grip.bodies = grip.bodies.flatMap((b) => divide(g, b, n)); break;
      case 'rest':
        for (const b of grip.bodies) restBody(g, b, 8 + 6 * n);
        still(g, grip, n, wide);
        break;
      case 'change': {
        const seen = new Set<Body>();
        for (const b of grip.bodies) if (!seen.has(b)) { for (const o of group(g, b)) seen.add(o); throwBody(g, b, d, n); }
        wake(g, at, wide ? AREA : 1.2);
        for (const t of g.trials) if (t.kind === 'wisp' && !t.taken && dist3(t.chest, at) < reach + 1) t.still = 0;
        break;
      }
    }
  }
}

/** Sends a thing, and all that is one with it, the way he points. Motion it was holding comes back as well. */
function throwBody(g: Game, b: Body, d: V3, n: number) {
  const all = group(g, b);
  const mass = all.reduce((m, o) => m + o.mass, 0);
  const saved = Math.max(...all.map((o) => (o.held > 0 ? size(o.saved) : 0)));
  const k = Math.min(FASTEST, (12.5 * n) / clamp(mass, 0.12, 40) ** 0.22 + saved);
  for (const o of all) Object.assign(o, { vel: v3(d.x * k, Math.max(d.y * k, o.held > 0 ? -FASTEST : 3.6), d.z * k), held: 0, orbit: null, asleep: false });
}

/** Shares a thing out: along its path if it was moving, and round about if it was not. */
function divide(g: Game, b: Body, n: number): Body[] {
  if (b.kind === 'chest') { b.thin = true; b.asleep = false; return [b]; }
  const parts = n > 1 ? 9 : 5;
  // Flat pieces, so that one can stand on them. Together they are as much as the whole.
  const r = b.r * (n > 1 ? 0.6 : 0.75);
  const h = (b.h * b.r * b.r) / (r * r * parts);
  if (r < 0.32 || g.bodies.filter((o) => o.whole).length + parts > CROWD) return [b];
  const v = b.held > 0 ? b.saved : b.vel;
  const spots: { at: V3; vel: V3 }[] = [];
  const flat = Math.hypot(v.x, v.z);
  if (flat > 2.5 || Math.abs(v.y) > 4) {
    // Back the way it came as far as his paws, and what is left over goes on ahead.
    const gap = (r * 1.65) / Math.max(flat, 3);
    const on = (t: number) => ({ at: v3(b.at.x + v.x * t, b.at.y + v.y * t - 9 * t * t, b.at.z + v.z * t), vel: v3(v.x, v.y - 18 * t, v.z) });
    spots.push(on(0));
    for (let i = 1; i < parts; i++) {
      const s = on(-i * gap);
      if (Math.hypot(s.at.x - g.pos.x, s.at.z - g.pos.z) < 1.1) break;
      const ground = g.land.heightAt(s.at.x, s.at.z);
      const low = s.at.y <= ground;
      s.at.y = Math.max(s.at.y, ground);
      spots.push(s);
      if (low) break;
    }
    for (let i = 1; spots.length < parts; i++) { const s = on(i * gap); s.at.y = Math.max(s.at.y, g.land.heightAt(s.at.x, s.at.z)); spots.push(s); }
  } else for (let i = 0; i < parts; i++) {
    const a = (i / parts) * 6.283;
    const l = b.r + r * 0.5;
    const at = v3(b.at.x + Math.sin(a) * l, b.at.y + 0.05, b.at.z + Math.cos(a) * l);
    at.y = Math.max(at.y, g.land.heightAt(at.x, at.z));
    spots.push({ at, vel: v3(Math.sin(a) * 2.6, 1.5, Math.cos(a) * 2.6) });
  }
  const pieces = spots.map((s) => {
    const o = makeBody(g.newId(), b.kind, s.at, r);
    Object.assign(o, { h, mass: b.mass / parts, whole: { of: b.id, parts, r: b.r } });
    o.solid.y1 = o.at.y + h;
    o.vel = s.vel;
    if (b.held > 0) { o.held = b.held; o.saved = s.vel; o.vel = v3(); }
    return o;
  });
  g.swapBodies([b], pieces);
  return pieces;
}

/** The first thing waits for a second, and then what happens to either happens to both. Two fixed ends make a bridge. */
function join(g: Game, grip: Grip, n: number, wide: boolean) {
  const at = grip.at!;
  const set = new Set(grip.bodies);
  if (set.size) for (const b of g.bodies) if (!b.orbit && dist3(b.at, at) < (wide ? AREA : 2.5 + 2 * n) + b.r) set.add(b);
  // Pieces of one thing find each other from farther off.
  const parts = new Set([...set].map((b) => b.whole?.of));
  for (const b of g.bodies) if (b.whole && parts.has(b.whole.of) && dist3(b.at, at) < 16) set.add(b);
  let mark: Prop | null = null;
  for (const p of g.props(at, 0.6)) if (p.kind === 'glyph') mark = p;
  const first = g.effects.find((e) => e.kind === 'anchor' && e.age < e.life);
  const lead = grip.bodies[0] ?? null;
  if (first) {
    first.life = 0;
    if (first.onto) set.add(first.onto);
    const fixed = !first.onto || !lead;
    if (first.mark && mark) { if (first.mark !== mark) first.mark.state = mark.state = 1; }
    else if (!first.onto && !lead) { const l = dist3(first.at, at); if (l > 1 && l < 24 + 18 * n) strand(g, first.at, at); }
    else if (fixed) for (const b of set) restBody(g, b, 30);
  } else if (!wide) make(g, 'anchor', 'one', at, 25, { onto: lead, mark });

  // All the pieces of a thing, brought together, are that thing again.
  const byWhole = new Map<number, Body[]>();
  for (const b of set) if (b.whole) byWhole.set(b.whole.of, [...(byWhole.get(b.whole.of) ?? []), b]);
  for (const pieces of byWhole.values()) {
    const { parts: all, r } = pieces[0].whole!;
    if (pieces.length < all) continue;
    const mean = (f: (b: Body) => number) => pieces.reduce((s, b) => s + f(b), 0) / all;
    const x = mean((b) => b.at.x);
    const z = mean((b) => b.at.z);
    const whole = makeBody(g.newId(), pieces[0].kind, v3(x, Math.max(mean((b) => b.at.y), g.land.heightAt(x, z)), z), r);
    whole.vel = v3(mean((b) => b.vel.x), mean((b) => b.vel.y), mean((b) => b.vel.z));
    g.swapBodies(pieces, [whole]);
    for (const b of pieces) set.delete(b);
    set.add(whole);
  }
  if (set.size > 1) bondBodies(g, [...set]);
  grip.bodies = [...set];
}

function strand(g: Game, a: V3, b: V3) {
  const l = dist3(a, b);
  const steps = Math.ceil(l / 0.55);
  const solids: Solid[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const y = mix(a.y, b.y, t) - Math.sin(t * Math.PI) * l * 0.03 + 0.05;
    solids.push({ x: mix(a.x, b.x, t), z: mix(a.z, b.z, t), r: 0.62, y0: y - 0.25, y1: y, wait: t * 0.5 });
  }
  make(g, 'strand', 'one', a, 1e9, { solids, r: 0.62 });
}

/** Quiet water will bear him, and a quiet light may be caught. */
function still(g: Game, grip: Grip, n: number, wide: boolean) {
  const at = grip.at!;
  const reach = wide ? AREA : 1.2;
  for (const p of g.props(at, reach)) if (p.kind === 'font' && !p.state) { p.state = 1; g.events.push({ kind: 'freeze', at: p.at }); }
  for (const t of g.trials) if (t.kind === 'wisp' && !t.taken && dist3(t.chest, at) < reach + 0.4) t.still = 6 + 6 * n;
  const water = g.land.waterAt(at.x, at.z);
  if (grip.bodies.length && !wide) return;
  if (water <= g.land.heightAt(at.x, at.z) || Math.abs(water - at.y) > 3) return;
  const r = wide ? AREA + n : 1.9 + 0.9 * n;
  make(g, 'ice', 'rest', v3(at.x, water, at.z), 45, { r, solids: [{ x: at.x, z: at.z, r, y0: water - 0.5, y1: water + 0.08 }] });
  g.events.push({ kind: 'freeze', at });
}

/** Whatever was sleeping stirs: lamps light, thorns creep off, ice runs. */
export function wake(g: Game, at: V3, r: number) {
  for (const p of g.props(at, r)) {
    if (at.y < p.at.y - r - 0.5 || at.y > p.at.y + p.h + r) continue;
    if (p.kind === 'brazier' && !p.state) { p.state = 1; g.events.push({ kind: 'burn', at: v3(p.at.x, p.at.y + p.h, p.at.z) }); }
    if (p.kind === 'thorn' && !p.burn) { p.burn = 0.01; g.events.push({ kind: 'stir', at: p.at }); }
    if (p.kind === 'ice') { g.clearProp(p); g.events.push({ kind: 'melt', at: p.at }); }
    if (p.kind === 'font' && p.state === 1) { p.state = 2; g.events.push({ kind: 'melt', at: p.at }); }
  }
  for (const e of g.effects) if (e.kind === 'ice' && dist3(e.at, at) < e.r + r) e.life = Math.min(e.life, e.age + 0.1);
}

// ---- What goes on by itself ---------------------------------------------------------------------

export function stepMagic(g: Game, dt: number) {
  let changed = false;
  for (const e of [...g.effects]) {
    e.age += dt;
    for (const s of e.solids) if (s.wait) s.wait = Math.max(0, s.wait - dt);
    if (e.kind === 'bolt') stepBolt(g, e, dt);
    else if (e.kind === 'anchor' && e.onto) e.at = middle(e.onto);
    if (e.age >= e.life) changed = true;
  }
  if (!changed) return;
  const spent = g.effects.filter((e) => e.kind === 'bolt' && e.age >= e.life);
  g.effects = g.effects.filter((e) => e.age < e.life);
  // A spell that took hold of nothing begins again.
  for (const e of spent) if (!e.grip!.at && e.wand!.grip === e.grip && !g.effects.some((o) => o.grip === e.grip)) { e.wand!.at = 0; e.wand!.grip = null; }
  g.settleSolids();
}

function stepBolt(g: Game, e: Effect, dt: number) {
  const v = e.vel!;
  const d = v3(v.x / BOLT, v.y / BOLT, v.z / BOLT);
  const steps = Math.ceil((BOLT * dt) / 0.3);
  for (let i = 0; i < steps; i++) {
    e.at = plus(e.at, v, dt / steps);
    const light = g.trials.find((t) => t.kind === 'wisp' && !t.taken && dist3(t.chest, e.at) < 0.9);
    const hit: Hit | null = light ? { at: { ...light.chest }, what: 'air' } : touch(g, e.at);
    if (hit) return land(g, e, hit, d);
  }
  if (e.age >= e.life && e.wand!.target === 'area') land(g, e, { at: e.at, what: 'air' }, d);
}

function land(g: Game, e: Effect, hit: Hit, d: V3) {
  const grip = e.grip!;
  const wide = e.wand!.target === 'area';
  e.age = e.life;
  g.events.push({ kind: 'hit', rune: e.rune, at: hit.at });
  const caught = wide ? g.bodies.filter((b) => dist3(b.at, hit.at) < AREA + b.r) : hit.body ? [hit.body] : [];
  const mine: Grip = { at: hit.at, bodies: caught };
  act(g, mine, e.step!, d, wide);
  grip.at = hit.at;
  grip.bodies = [...new Set([...grip.bodies, ...mine.bodies])];
  if (!wide) return;
  make(g, 'wave', e.rune, hit.at, 0.7, { r: AREA });
  for (const [r, n] of e.step!) if (r !== 'one' && dist3(g.pos, hit.at) < AREA) onSelf(g, r, n, d);
}
