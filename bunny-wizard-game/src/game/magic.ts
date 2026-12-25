import { ahead, clamp, dist3, flatDist, mix, v3, type V3 } from '../core/math';
import { DRY } from '../world/land';
import { growBody, shoveBody, type Body } from './bodies';
import { EYE, type Game } from './game';
import { read, type Force, type Rune, type Spell } from './runes';
import type { Solid } from './solids';
import type { Prop } from './trials';

export type EffectKind = 'bolt' | 'zone' | 'fire' | 'updraft' | 'ice' | 'strand' | 'pillar' | 'anchor';

/** Something magic has put in the world for a while. */
export interface Effect {
  id: number;
  kind: EffectKind;
  at: V3;
  age: number;
  life: number;
  r: number;
  h: number;
  solids: Solid[];
  vel?: V3;
  spell?: Spell;
  /** Follows him about. */
  worn?: boolean;
  onto?: Body | null;
  mark?: Prop | null;
}

export interface Hit {
  at: V3;
  what: 'body' | 'solid' | 'ground' | 'water' | 'air';
  body?: Body;
}

const look = (g: Game): V3 => {
  const f = ahead(g.yaw);
  const c = Math.cos(g.pitch);
  return v3(f.x * c, Math.sin(g.pitch), f.z * c);
};
const plus = (a: V3, d: V3, k: number) => v3(a.x + d.x * k, a.y + d.y * k, a.z + d.z * k);
const eyeOf = (g: Game) => v3(g.pos.x, g.pos.y + EYE, g.pos.z);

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

export function aim(g: Game, range: number): Hit | null {
  const d = look(g);
  const from = eyeOf(g);
  for (let k = 0.5; k < range; k += 0.3) {
    const hit = touch(g, plus(from, d, k));
    // Water is no hold for anything that wants to grip.
    if (hit) return hit;
  }
  return null;
}

function make(g: Game, kind: EffectKind, at: V3, life: number, o: Partial<Effect> = {}): Effect {
  const e: Effect = { id: g.newId(), kind, at: { ...at }, age: 0, life, r: 1, h: 1, solids: [], ...o };
  g.effects.push(e);
  if (e.solids.length) g.settleSolids();
  return e;
}

/** Works the spell in these slots. False when it has nothing to do or nothing to do it to. */
export function cast(g: Game, slots: readonly (Rune | null)[]): boolean {
  const s = read(slots);
  if (!s.forces.length || !once(g, s)) return false;
  for (let i = 1; i <= s.echo; i++) make(g, 'zone', g.pos, 0.65 * i, { spell: s, r: 0 });
  return true;
}

function once(g: Game, s: Spell): boolean {
  const [first] = s.forces[0];
  let did = false;
  if (s.field && s.self) {
    make(g, 'zone', g.pos, 9, { spell: s, r: 3.6, worn: true });
    did = true;
  } else if (s.self) for (const [f, n] of s.forces) did = onSelf(g, f, n) || did;
  else {
    const d = look(g);
    make(g, 'bolt', plus(plus(eyeOf(g), d, 0.6), v3(0, -0.12, 0), 1), 1.5, { vel: v3(d.x * 46, d.y * 46, d.z * 46), spell: s, r: 0.2 });
    did = true;
  }
  if (did) g.events.push({ kind: 'cast', force: first, at: { ...g.pos } });
  return did;
}

/** Forces turned on himself. */
function onSelf(g: Game, f: Force, n: number): boolean {
  const d = look(g);
  const { pos, vel } = g;
  switch (f) {
    case 'push': {
      if (g.mode === 'glide') { g.speed = Math.min(36, g.speed + 9 * n); return true; }
      const k = 11.5 + 5 * (n - 1);
      vel.x = vel.x * 0.4 + d.x * k;
      vel.z = vel.z * 0.4 + d.z * k;
      vel.y = Math.max(vel.y, 0) * 0.3 + Math.max(d.y * k * 1.05, g.grounded ? 3.2 : 1.5);
      g.grounded = false;
      return true;
    }
    case 'pull': {
      const hit = aim(g, 24 + 10 * n);
      if (!hit || hit.what === 'water') return false;
      g.mode = 'walk';
      g.launchedAt = null;
      g.hook = { at: hit.at, age: 0 };
      g.events.push({ kind: 'hook' });
      return true;
    }
    case 'lift': g.float = 3.5 + 3.5 * n; if (g.mode === 'walk') { vel.y = Math.max(vel.y, 4.5); g.grounded = false; } return true;
    case 'bind': g.cling = 4 + 5 * n; return true;
    case 'heat': g.warm = 6 + 6 * n; return true;
    case 'chill': g.frost = 6 + 7 * n; return true;
    case 'grow': return g.mode === 'walk' && raisePillar(g, pos, 2.4 + 2 * n);
    case 'swap': {
      const hit = aim(g, 14 + 8 * n);
      if (!hit || hit.what === 'water') return false;
      if (hit.body) trade(g, hit.body);
      else blink(g, landing(g, hit, d));
      return true;
    }
  }
}

/** Up on the edge if there is one, or else just short of the wall. */
const landing = (g: Game, hit: Hit, d: V3) => (hit.what === 'solid' ? g.ledgeBy(hit.at) ?? plus(hit.at, d, -0.7) : hit.at);

function blink(g: Game, to: V3) {
  g.pos = v3(to.x, Math.max(to.y, g.floorAt(to.x, to.z, to.y)), to.z);
  g.vel = v3(0, 1, 0);
  g.grounded = false;
  g.mode = 'walk';
}

function trade(g: Game, b: Body) {
  const was = { ...g.pos };
  blink(g, b.at);
  b.at = was;
  b.vel = v3();
  b.asleep = false;
  Object.assign(b.solid, { x: b.at.x, z: b.at.z, y0: b.at.y, y1: b.at.y + b.h });
}

/** Living wood that shoves up whatever stood there. */
function raisePillar(g: Game, at: V3, h: number, r = 1.05): boolean {
  const y = g.floorAt(at.x, at.z, at.y + 0.3);
  const water = g.land.waterAt(at.x, at.z);
  const base = Math.max(y, water === DRY ? y : water - 0.3);
  const solid = { x: at.x, z: at.z, r, y0: base - 4, y1: base + 0.1 };
  make(g, 'pillar', v3(at.x, base, at.z), 1e9, { r, h, solids: [solid] });
  return true;
}

/** Forces landing on a loose thing. `from` is where the magic came from. */
function onBody(g: Game, b: Body, f: Force, n: number, from: V3, d: V3) {
  switch (f) {
    case 'push': shoveBody(b, d.x * 11 * n, Math.max(d.y * 11 * n, 2.6 * n), d.z * 11 * n); break;
    case 'pull': {
      // A light thing is tossed so as to land at his feet. A heavy one gets part of the way.
      const l = dist3(from, b.at) || 1;
      const k = Math.min(1, (0.75 * n) / Math.sqrt(b.mass));
      const t = clamp(l / 11, 0.45, 1.3);
      const near = Math.max(0, 1 - (b.r + 1) / l);
      b.vel = v3(((from.x - b.at.x) * near * k) / t, (Math.max(-1, from.y - b.at.y) / t + 9 * t) * k, ((from.z - b.at.z) * near * k) / t);
      b.asleep = false;
      break;
    }
    case 'lift': b.float = 6 * n + 2; b.top = b.at.y + 2.2 + 2.6 * n; b.asleep = false; break;
    case 'bind': knot(g, { at: b.at, what: 'body', body: b }, n); break;
    case 'heat': heatAt(g, b.at, b.r + 1); break;
    case 'chill': b.slick = 10 * n; b.asleep = false; break;
    case 'grow': for (let i = 0; i < n; i++) growBody(b); break;
    case 'swap': trade(g, b); break;
  }
}

/** Forces landing on ground, water, wood or stone. */
function onPlace(g: Game, hit: Hit, f: Force, n: number, d: V3) {
  const { at } = hit;
  switch (f) {
    case 'push': {
      const reach = 3.6 + n;
      for (const b of g.bodies) {
        const l = dist3(b.at, at);
        if (l < reach + b.r) shoveBody(b, ((b.at.x - at.x) / (l || 1)) * 9 * n, 4.5 * n, ((b.at.z - at.z) / (l || 1)) * 9 * n);
      }
      const l = dist3(g.pos, at);
      if (l < reach) {
        const k = (1 - l / reach) * 6 + 9 * n;
        g.vel.x += ((g.pos.x - at.x) / (l || 1)) * k * 0.7;
        g.vel.z += ((g.pos.z - at.z) / (l || 1)) * k * 0.7;
        g.vel.y = Math.max(g.vel.y, 0) + k * 0.8;
        g.grounded = false;
      }
      if (n > 1) for (const p of g.props(at, 1.6)) if (p.kind === 'thorn') g.clearProp(p);
      break;
    }
    case 'pull': {
      for (const i of g.items) if (!i.taken && dist3(i.at, at) < 3 + n) g.take(i);
      for (const b of g.bodies) if (dist3(b.at, at) < 5 + n) shoveBody(b, (at.x - b.at.x) * 2 * n, 2, (at.z - b.at.z) * 2 * n);
      break;
    }
    case 'lift': make(g, 'updraft', at, 6 + 5 * n, { r: 2.3, h: 9 + 6 * n }); break;
    case 'bind': knot(g, hit, n); break;
    case 'heat': heatAt(g, at, 1.4); if (hit.what !== 'water') make(g, 'fire', at, 9 + 5 * n, { r: 0.7 + 0.3 * n, h: 9 }); break;
    case 'chill': chillAt(g, at, 1.7 + 0.9 * n, 40); break;
    case 'grow': {
      // On a wall it is a ledge to stand on. On the ground it is a stump.
      if (hit.what === 'solid') {
        const x = at.x - d.x * 0.5;
        const z = at.z - d.z * 0.5;
        make(g, 'pillar', v3(x, at.y - 0.35, z), 1e9, { r: 0.75 + 0.2 * n, h: 0.35, solids: [{ x, z, r: 0.75 + 0.2 * n, y0: at.y - 0.4, y1: at.y }] });
      } else raisePillar(g, at, 2.2 + 1.9 * n);
      break;
    }
    case 'swap': blink(g, landing(g, hit, d)); break;
  }
}

/** The first knot waits for a second, and then the two are drawn together. Two fixed ends make a bridge. */
function knot(g: Game, hit: Hit, n: number) {
  let mark: Prop | null = null;
  for (const p of g.props(hit.at, 0.6)) if (p.kind === 'glyph') mark = p;
  const first = g.effects.find((e) => e.kind === 'anchor');
  if (!first) {
    make(g, 'anchor', hit.at, 25, { onto: hit.body ?? null, mark });
    return;
  }
  first.life = 0;
  if (first.mark && mark && first.mark !== mark) first.mark.state = mark.state = 1;
  const a = first.onto;
  const b = hit.body;
  if (a && b) { if (a !== b) a.tether = { to: b, len: dist3(a.at, b.at) }; }
  else if (a || b) (a ?? b)!.tether = { to: a ? { ...hit.at } : { ...first.at }, len: dist3(first.at, hit.at) };
  else if (dist3(first.at, hit.at) < 24 + 18 * n) strand(g, first.at, hit.at);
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
  make(g, 'strand', a, 1e9, { solids, r: 0.62 });
}

export function heatAt(g: Game, at: V3, r: number) {
  for (const p of g.props(at, r)) {
    if (at.y < p.at.y - r - 0.5 || at.y > p.at.y + p.h + r) continue;
    if (p.kind === 'brazier' && !p.state) { p.state = 1; g.events.push({ kind: 'burn', at: v3(p.at.x, p.at.y + p.h, p.at.z) }); }
    if (p.kind === 'thorn' && !p.burn) { p.burn = 0.01; g.events.push({ kind: 'burn', at: p.at }); }
    if (p.kind === 'ice') { g.clearProp(p); g.events.push({ kind: 'melt', at: p.at }); }
    if (p.kind === 'font' && p.state === 1) { p.state = 2; g.events.push({ kind: 'melt', at: p.at }); }
  }
  for (const e of g.effects) if (e.kind === 'ice' && flatDist(e.at, at) < e.r + r) e.life = Math.min(e.life, e.age + 0.1);
}

function chillAt(g: Game, at: V3, r: number, life: number) {
  for (const p of g.props(at, 1)) if (p.kind === 'font' && !p.state) { p.state = 1; g.events.push({ kind: 'freeze', at: p.at }); }
  for (const e of g.effects) if (e.kind === 'fire' && flatDist(e.at, at) < r + e.r) e.life = 0;
  const water = g.land.waterAt(at.x, at.z);
  if (water <= g.land.heightAt(at.x, at.z) || Math.abs(water - at.y) > 3) return;
  make(g, 'ice', v3(at.x, water, at.z), life, { r, solids: [{ x: at.x, z: at.z, r, y0: water - 0.5, y1: water + 0.08 }] });
  g.events.push({ kind: 'freeze', at });
}

// ---- What goes on by itself ---------------------------------------------------------------------

export function stepMagic(g: Game, dt: number) {
  if (g.warm > 0) heatAt(g, g.pos, 1.5);
  let changed = false;
  for (const e of [...g.effects]) {
    e.age += dt;
    for (const s of e.solids) if (s.wait) s.wait = Math.max(0, s.wait - dt);
    if (e.kind === 'bolt') stepBolt(g, e, dt);
    else if (e.kind === 'zone') stepZone(g, e, dt);
    else if (e.kind === 'pillar') risePillar(g, e, dt);
    else if (e.kind === 'fire') { heatAt(g, e.at, e.r + 0.7); draft(g, e, 3.6); }
    else if (e.kind === 'updraft') draft(g, e, 6.5);
    else if (e.kind === 'anchor' && e.onto) e.at = v3(e.onto.at.x, e.onto.at.y + e.onto.h / 2, e.onto.at.z);
    if (e.age >= e.life) changed = true;
  }
  if (!changed) return;
  for (const e of g.effects) if (e.kind === 'zone' && !e.r && e.age >= e.life) once(g, e.spell!);
  g.effects = g.effects.filter((e) => e.age < e.life);
  g.settleSolids();
}

function risePillar(g: Game, e: Effect, dt: number) {
  const s = e.solids[0];
  const goal = e.at.y + e.h;
  if (s.y1 >= goal) return;
  const was = s.y1;
  s.y1 = Math.min(goal, s.y1 + dt * 9);
  const carry = (at: V3, r: number) => Math.hypot(at.x - s.x, at.z - s.z) < s.r + r * 0.3 && at.y > was - 0.7 && at.y < s.y1 + 0.05;
  if (g.mode === 'walk' && carry(g.pos, 0.3)) { g.pos.y = s.y1; g.vel.y = Math.max(0, g.vel.y); if (s.y1 >= goal) { g.vel.y = 5; g.grounded = false; } }
  for (const b of g.bodies) if (carry(b.at, b.r)) { b.at.y = s.y1; b.vel.y = 0; b.asleep = false; }
}

/** Air that rises off a fire or a lifted place. */
function draft(g: Game, e: Effect, speed: number) {
  const inside = (p: V3, r: number) => flatDist(p, e.at) < e.r + r && p.y > e.at.y - 1 && p.y < e.at.y + e.h;
  const wide = g.mode === 'glide' ? 2.2 : 0;
  if (inside(g.pos, wide) && (e.kind === 'updraft' || g.mode === 'glide')) g.updraft = Math.max(g.updraft, speed * clamp((e.at.y + e.h - g.pos.y) / 3, 0.25, 1));
  if (e.kind === 'updraft') for (const b of g.bodies) if (Math.abs(b.at.x - e.at.x) < 5 && inside(b.at, 0)) { b.float = Math.max(b.float, 0.3); b.top = e.at.y + e.h * 0.8; b.asleep = false; }
}

function stepBolt(g: Game, e: Effect, dt: number) {
  const v = e.vel!;
  const l = Math.hypot(v.x, v.y, v.z) || 1;
  const d = v3(v.x / l, v.y / l, v.z / l);
  const steps = Math.ceil((l * dt) / 0.3);
  for (let i = 0; i < steps; i++) {
    e.at = plus(e.at, v, dt / steps);
    for (const t of g.trials) if (t.kind === 'wisp' && !t.taken && dist3(t.chest, e.at) < 1.1 && e.spell!.forces.some(([f]) => f === 'pull')) { t.chest = plus(g.pos, d, 1); e.age = e.life; return; }
    const hit = touch(g, e.at);
    if (hit) { land(g, e, hit, d); return; }
  }
  if (e.age >= e.life && e.spell!.field) land(g, e, { at: e.at, what: 'air' }, d);
}

function land(g: Game, e: Effect, hit: Hit, d: V3) {
  const s = e.spell!;
  e.age = e.life;
  g.events.push({ kind: 'hit', force: s.forces[0][0], at: hit.at });
  if (s.field) {
    make(g, 'zone', hit.at, 11, { spell: s, r: 4.2 });
    return;
  }
  for (const [f, n] of s.forces) {
    if (hit.body) onBody(g, hit.body, f, n, g.pos, d);
    else onPlace(g, hit, f, n, d);
  }
}

function stepZone(g: Game, e: Effect, dt: number) {
  if (!e.r) return;
  if (e.worn) e.at = { ...g.pos };
  const fresh = e.age <= dt * 1.5;
  for (const [f, n] of e.spell!.forces) {
    const near = g.bodies.filter((b) => dist3(b.at, e.at) < e.r + b.r);
    const mine = !e.worn && dist3(g.pos, e.at) < e.r + 0.5;
    switch (f) {
      case 'push': case 'pull': {
        const sign = f === 'push' ? 1 : -1;
        for (const b of near) {
          const l = flatDist(b.at, e.at) || 0.5;
          if (sign < 0 && l < b.r + 0.6) continue;
          shoveBody(b, ((b.at.x - e.at.x) / l) * 26 * n * sign * dt, 20 * dt * (sign > 0 ? 1 : 0.6), ((b.at.z - e.at.z) / l) * 26 * n * sign * dt);
        }
        if (mine) {
          const l = flatDist(g.pos, e.at) || 0.5;
          g.vel.x += ((g.pos.x - e.at.x) / l) * 34 * n * sign * dt;
          g.vel.z += ((g.pos.z - e.at.z) / l) * 34 * n * sign * dt;
        }
        if (f === 'push' && (mine || (e.worn && !g.grounded))) g.updraft = Math.max(g.updraft, 3.4 * n);
        if (f === 'pull') for (const i of g.items) if (!i.taken && dist3(i.at, e.at) < e.r + 1.5) g.take(i);
        if (f === 'pull') for (const t of g.trials) if (t.kind === 'wisp' && !t.taken && dist3(t.chest, e.at) < e.r + 2) { t.chest.x = mix(t.chest.x, e.at.x, 4 * dt); t.chest.z = mix(t.chest.z, e.at.z, 4 * dt); }
        break;
      }
      case 'lift':
        for (const b of near) { b.float = Math.max(b.float, 0.3); b.top = e.at.y + 3.5 * n; b.asleep = false; }
        if (mine || e.worn) g.updraft = Math.max(g.updraft, 3.2 * n);
        break;
      case 'bind':
        for (const b of near) b.held = 0.2;
        if (mine || e.worn) g.hover = true;
        break;
      case 'heat':
        heatAt(g, e.at, e.r);
        draft(g, e, 4);
        break;
      case 'chill':
        if (e.worn) g.frost = Math.max(g.frost, 0.3);
        else if (fresh) chillAt(g, e.at, e.r * (0.8 + 0.4 * n), 60);
        break;
      case 'grow':
        // A field of growth winds itself into a stair.
        if (fresh) for (let i = 0; i < 6 + n * 2; i++) {
          const a = i * 0.95 + g.yaw;
          raisePillar(g, v3(e.at.x + Math.sin(a) * 2.7, e.at.y, e.at.z + Math.cos(a) * 2.7), 0.9 * (i + 1), 0.95);
        }
        break;
      case 'swap':
        if (fresh) for (let i = 0; i + 1 < near.length; i += 2) { const p = near[i].at; near[i].at = near[i + 1].at; near[i + 1].at = p; near[i].asleep = near[i + 1].asleep = false; }
        break;
    }
  }
}
