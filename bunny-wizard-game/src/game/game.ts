import { ahead, clamp, clamp01, dist3, ease, flatDist, mix, rng, v3, wrapAngle, type V3 } from '../core/math';
import { Forest, TREE_SIZE } from '../world/forest';
import { Land } from '../world/land';
import { BOG, DESERT, GORGE, PLACES, RIVER, TOWER, place, type PlaceId } from '../world/places';
import { group, makeBody, stepBody, stepBonds, type Body } from './bodies';
import { GEAR, GEARS, GIFT, MATERIALS, WANDS, affords, emptyBag, gain, spend, type Bag, type Gear, type Material } from './craft';
import { cast, stepMagic, type Effect, type Grip } from './magic';
import type { Rune, Target } from './runes';
import { BARROW_DOOR, DOOR_YAW, FLOOR, LANTERN_SPOTS, ROOM, roofOf, placeSpots, stillSolids, towerSolids } from './sites';
import type { Solid, Solids } from './solids';
import { HOOP_R, SPREAD, layTrials, prop, type Prop, type Trial } from './trials';

export interface Input {
  /** Strafe right and walk forward, each -1 to 1. */
  x: number;
  y: number;
  run: boolean;
  /** These are true for one step only. */
  jump: boolean;
  use: boolean;
  cast: boolean;
}

export const NO_INPUT: Input = { x: 0, y: 0, run: false, jump: false, use: false, cast: false };

export type Mode = 'walk' | 'glide';

export interface Wand {
  id: number;
  size: number;
  target: Target;
  slots: (Rune | null)[];
  charge: number;
  /** Which of its steps the next click plays, and how long since the last. */
  at: number;
  idle: number;
  grip: Grip | null;
}

export interface Item {
  kind: Material;
  at: V3;
  taken: boolean;
}

export type GameEvent =
  | { kind: 'jump' | 'launch' | 'unfurl' | 'bonk' | 'splash' | 'fizzle' | 'climb' | 'wake' | 'lost' | 'craft' }
  | { kind: 'step'; on: 'moss' | 'stone' | 'snow' | 'sand' | 'water' | 'wood'; run: boolean }
  | { kind: 'land'; speed: number; glided: boolean; far: number }
  | { kind: 'pick'; item: Item }
  | { kind: 'cast'; rune: Rune; at: V3 }
  | { kind: 'hit'; rune: Rune; at: V3 }
  | { kind: 'thud'; at: V3; speed: number }
  | { kind: 'open' | 'loot'; trial: Trial }
  | { kind: 'hoop'; at: V3; left: number }
  | { kind: 'burn' | 'melt' | 'freeze' | 'stir'; at: V3 }
  | { kind: 'banked'; bag: Bag }
  | { kind: 'gift'; at: V3 };

export type Prompt =
  | { do: 'pick'; item: Item }
  | { do: 'open'; trial: Trial }
  | { do: 'craft' | 'sleep' | 'climb' | 'descend' };

export interface Saved {
  v: 3;
  day: number;
  bank: Bag;
  found: PlaceId[];
  wands: { size: number; target: Target; slots: (Rune | null)[] }[];
  held: number[];
  gear: Record<Gear, number>;
  built: number;
  best: number;
}

const GRAVITY = 18;
const STEP_UP = 0.52;
const BODY = 0.3;
const TALL = 1;
export const EYE = 0.92;
const DEEP = 0.72;
/** Real seconds in one hour of the valley's day. */
const HOUR_SECONDS = 50;
export const WAKE_HOUR = 6.15;
/** Out after this and he falls asleep where he stands, and the day's haul is gone. */
export const LATEST = 24;
/** Loose things farther off than this wait until somebody is near. */
const AWAKE = 95;

export class Game {
  readonly land: Land;
  readonly forest: Forest;
  readonly solids: Solids;
  readonly spots: Record<PlaceId, V3>;

  pos = v3(0.9, FLOOR, 0.6);
  vel = v3();
  yaw = DOOR_YAW * 0.2;
  pitch = -0.05;
  mode: Mode = 'walk';
  grounded = true;
  /** Glider's flight angle, speed and lean, for the picture and the wind's sound. */
  path = 0;
  speed = 0;
  bank = 0;
  launchedAt: V3 | null = null;
  private aloft = 0;
  time = 0;

  /** What magic is doing to him, in seconds left. */
  cling = 0;
  /** Shared out among himself and this many others, he is lighter. */
  spread = 0;
  others = 0;
  /** The way he faced then, which they keep to, so that he can look round at them. */
  abreast = 0;
  /** Held in the air, with the motion he had. */
  still: { left: number; saved: V3 } | null = null;
  /** A loose thing that goes where he goes. */
  tie: { to: Body; off: V3; left: number } | null = null;

  effects: Effect[] = [];
  items: Item[] = [];
  trials: Trial[] = [];
  /** Fixed things at the great places that answer to magic. */
  readonly marks: Record<'thorns' | 'ice' | 'font', Prop> & { lamps: Prop[] };
  bodies: Body[] = [];
  events: GameEvent[] = [];
  prompt: Prompt | null = null;

  day = 1;
  hour = WAKE_HOUR;
  /** What he carries, which counts for nothing until he is home, and what is safe there. */
  haul: Bag = emptyBag();
  store: Bag = emptyBag();
  found = new Set<PlaceId>();
  wands: Wand[] = [];
  /** Ids of the wands on his belt, in order. */
  held: number[] = [];
  holding = 0;
  gear: Record<Gear, number> = { boots: 0, sail: 0, belt: 0, gloves: 0 };
  built = 0;
  best = 0;

  private nextId = 1;
  private stride = 0;
  private tower: Solid[] = [];
  private near: Body[] = [];
  private nearIn = 0;

  constructor(land = new Land(), forest = new Forest(land)) {
    this.land = land;
    this.forest = forest;
    this.solids = stillSolids(land, forest);
    this.spots = placeSpots(land);
    const ground = (x: number, z: number) => v3(x, land.heightAt(x, z), z);
    const door = ground(BARROW_DOOR.x - 0.7, BARROW_DOOR.z);
    const ice = ground(place('ice').x, place('ice').z);
    this.marks = {
      thorns: prop('thorn', door, 1.6, 2.9, [-0.9, 0, 0.9].map((dz) => ({ x: door.x, z: door.z + dz, r: 0.75, y0: door.y - 1, y1: door.y + 2.9 }))),
      ice: prop('ice', ice, 1.5, 3.9, [{ x: ice.x, z: ice.z, r: 1.5, y0: ice.y - 1, y1: ice.y + 3.9 }]),
      font: prop('font', ground(place('font').x, place('font').z), 1.8, 1.2),
      lamps: LANTERN_SPOTS.map((l) => prop('brazier', ground(l.x, l.z), 0.6, 3.9)),
    };
    this.solids.add(...this.marks.thorns.solids, ...this.marks.ice.solids);
    this.raiseTower();
    this.wands = [this.makeWand(0), this.makeWand(0)];
    this.wands[0].slots = ['change', null, null];
    Object.assign(this.wands[1], { target: 'self', slots: ['rest', null, 'change'] });
    this.held = this.wands.map((w) => w.id);
    this.dawn();
  }

  newId() {
    return this.nextId++;
  }

  private raiseTower() {
    this.solids.remove(...this.tower);
    this.tower = towerSolids(this.built);
    this.solids.add(...this.tower);
  }

  // ---- The day --------------------------------------------------------------------------------

  /** Weather is a mood for the day: mist 0.6 to 1.7, cloud 0.35 to 0.95. */
  get weather() {
    const r = rng(this.day * 7919 + 3);
    if (this.day === 1) return { mist: 0.95, cloud: 0.52, drizzle: false };
    const mist = 0.6 + r() * r() * 1.1;
    const cloud = 0.36 + r() * 0.55;
    return { mist, cloud, drizzle: cloud > 0.78 };
  }

  get raining() {
    return this.weather.drizzle && this.land.coverAt(this.pos.x, this.pos.z, 1) < 0.5;
  }

  /** The valley rearranges itself overnight. */
  private dawn() {
    for (const p of this.trials.flatMap((t) => t.props)) if (!p.gone) this.solids.remove(...p.solids);
    this.effects = [];
    this.trials = layTrials(this);
    for (const p of this.trials.flatMap((t) => t.props)) this.solids.add(...p.solids);
    this.bodies = this.trials.flatMap((t) => t.bodies);
    // A few loose things by the door, to try a new wand on.
    for (const [kind, x, z, r] of [['boulder', 7.5, 7, 0.7], ['boulder', 9.5, 3.5, 1.1], ['crate', 6, 9.5, 0.7], ['crate', -7, 8, 0.8]] as const)
      this.bodies.push(makeBody(this.newId(), kind, v3(x, this.land.heightAt(x, z), z), r));
    this.nearIn = 0;
    this.sprout();
    this.settleSolids();
  }

  /** Scatters today's materials where each likes to grow. */
  private sprout() {
    const r = rng(this.day * 104729 + 11);
    this.items = [];
    const put = (kind: Material, x: number, z: number) => {
      if (flatDist({ x, z }, TOWER) < 7 || this.land.depthAt(x, z) > 0.3) return false;
      if (this.items.some((i) => i.kind === kind && Math.hypot(i.at.x - x, i.at.z - z) < 7)) return false;
      this.items.push({ kind, at: v3(x, this.land.heightAt(x, z), z), taken: false });
      return true;
    };
    const fill = (kind: Material, n: number, spot: () => [number, number] | null) => {
      for (let got = 0, tries = 0; got < n && tries < n * 60; tries++) {
        const p = spot();
        if (p && put(kind, ...p)) got++;
      }
    };
    const anywhere = (reach: number): [number, number] => {
      const a = r() * Math.PI * 2;
      const d = reach * r() ** 0.62;
      return [Math.sin(a) * d, Math.cos(a) * d];
    };
    fill('moss', 210, () => { const p = anywhere(620); return this.forest.density(...p) > 0.75 ? p : null; });
    const trees = this.forest.trees;
    fill('ember', 190, () => {
      const t = trees[Math.floor(r() * trees.length)];
      if (Math.hypot(t.x, t.z) > 640 || t.kind === 2 || r() > 1.15 - Math.hypot(t.x, t.z) / 700) return null;
      const a = r() * Math.PI * 2;
      const d = TREE_SIZE[t.kind].trunk * t.scale * 2.3 + 0.35;
      return [t.x + Math.sin(a) * d, t.z + Math.cos(a) * d];
    });
    fill('dew', 95, () => {
      if (r() < 0.3) { const a = r() * 6.283; const d = BOG.r * (0.35 + r() * 0.85); return [BOG.x + Math.sin(a) * d, BOG.z + Math.cos(a) * d]; }
      const i = 2 + Math.floor(r() * (RIVER.length - 3));
      const k = r();
      const side = (r() < 0.5 ? -1 : 1) * (4.5 + r() * 4);
      const [ax, az] = RIVER[i];
      const [bx, bz] = RIVER[i + 1] ?? RIVER[i - 1];
      const l = Math.hypot(bx - ax, bz - az);
      return [mix(ax, bx, k) + ((bz - az) / l) * side, mix(az, bz, k) - ((bx - ax) / l) * side];
    });
    fill('feather', 150, () => { const p = anywhere(860); return this.forest.density(...p) < 0.3 && this.land.slopeAt(...p) < 0.9 ? p : null; });
    fill('slate', 160, () => {
      if (r() < 0.35) { const g = GORGE[1 + Math.floor(r() * (GORGE.length - 2))]; const p: [number, number] = [g[0] + (r() - 0.5) * 60, g[1] + (r() - 0.5) * 90]; return this.land.slopeAt(...p) < 0.6 ? p : null; }
      const p = anywhere(880);
      const s = this.land.slopeAt(...p);
      return s > 0.42 && s < 0.95 ? p : null;
    });
    fill('frost', 45, () => { const a = r() * 6.283; const d = 620 + r() * 420; const p: [number, number] = [Math.sin(a) * d, Math.cos(a) * d]; return this.land.coverAt(...p, 0) > 0.5 && this.land.slopeAt(...p) < 0.8 ? p : null; });
    fill('sunstone', 34, () => { const a = r() * 6.283; const d = DESERT.r * Math.sqrt(r()); const p: [number, number] = [DESERT.x + Math.sin(a) * d, DESERT.z + Math.cos(a) * d]; return this.land.coverAt(...p, 1) > 0.5 ? p : null; });
  }

  settleSolids() {
    this.solids.moving = [...this.near.map((b) => b.solid), ...this.effects.flatMap((e) => e.solids)];
  }

  /** Night passes and he wakes in his own bed. */
  sleep() {
    this.day++;
    this.hour = WAKE_HOUR;
    this.built = this.found.size;
    this.raiseTower();
    this.mode = 'walk';
    this.launchedAt = null;
    this.still = this.tie = null;
    this.cling = this.spread = 0;
    this.pos = v3(0.75, FLOOR, 0.3);
    this.vel = v3();
    this.grounded = true;
    this.yaw = 0.6;
    this.pitch = -0.05;
    for (const w of this.wands) Object.assign(w, { charge: WANDS[w.size].casts, at: 0, grip: null });
    this.dawn();
    this.events.push({ kind: 'wake' });
  }

  /** The day got away from him. */
  lose() {
    this.haul = emptyBag();
    this.events.push({ kind: 'lost' });
    this.sleep();
  }

  // ---- Making ---------------------------------------------------------------------------------

  private makeWand(size: number): Wand {
    return { id: this.newId(), size, target: 'other', slots: Array.from({ length: WANDS[size].slots }, () => null), charge: WANDS[size].casts, at: 0, idle: 0, grip: null };
  }

  get carries() {
    return 2 + this.gear.belt;
  }

  get wand(): Wand | undefined {
    return this.wands.find((w) => w.id === this.held[this.holding]);
  }

  craftWand(size: number): boolean {
    if (!affords(this.store, WANDS[size].cost)) return false;
    spend(this.store, WANDS[size].cost);
    const w = this.makeWand(size);
    this.wands.push(w);
    if (this.held.length < this.carries) this.held.push(w.id);
    this.events.push({ kind: 'craft' });
    return true;
  }

  craftGear(g: Gear): boolean {
    const cost = GEAR[g][this.gear[g]];
    if (!cost || !affords(this.store, cost)) return false;
    spend(this.store, cost);
    this.gear[g]++;
    this.events.push({ kind: 'craft' });
    return true;
  }

  setRune(w: Wand, slot: number, r: Rune | null) {
    w.slots[slot] = r;
    w.at = 0;
  }

  setTarget(w: Wand, t: Target) {
    w.target = t;
    w.at = 0;
  }

  /** Moves a wand between the belt and the rack. */
  stow(w: Wand) {
    const i = this.held.indexOf(w.id);
    if (i >= 0) this.held.splice(i, 1);
    else if (this.held.length < this.carries) this.held.push(w.id);
    this.holding = Math.max(0, Math.min(this.holding, this.held.length - 1));
  }

  cycle(by: number) {
    if (this.held.length) this.holding = (this.holding + by + this.held.length) % this.held.length;
  }

  // ---- Moving ---------------------------------------------------------------------------------

  /** Highest thing under foot at most `STEP_UP` above `y`. */
  floorAt(x: number, z: number, y: number, except?: Solid): number {
    let best = this.land.heightAt(x, z);
    this.solids.near(x, z, (s) => {
      if (s !== except && s.y1 <= y + STEP_UP && s.y1 > best && Math.hypot(s.x - x, s.z - z) < s.r) best = s.y1;
    });
    return best;
  }

  /** Pushes the bunny out of anything it is inside. Returns how squarely it was running into it. */
  private shove(): number {
    let square = 0;
    const p = this.pos;
    this.solids.near(p.x, p.z, (s) => {
      if (p.y + STEP_UP >= s.y1 || p.y + TALL <= s.y0) return;
      const dx = p.x - s.x;
      const dz = p.z - s.z;
      const d = Math.hypot(dx, dz) || 0.001;
      const gap = s.r + BODY - d;
      if (gap <= 0) return;
      const nx = dx / d;
      const nz = dz / d;
      p.x += nx * gap;
      p.z += nz * gap;
      const into = -(this.vel.x * nx + this.vel.z * nz);
      if (into > 0) {
        square = Math.max(square, into / Math.max(0.5, Math.hypot(this.vel.x, this.vel.z)));
        this.vel.x += nx * into;
        this.vel.z += nz * into;
      }
    });
    return square;
  }

  step(dt: number, input: Input) {
    this.time += dt;
    this.hour += dt / HOUR_SECONDS;
    if (this.hour >= LATEST) return this.lose();
    for (const k of ['cling', 'spread'] as const) this[k] = Math.max(0, this[k] - dt);
    for (const w of this.wands) {
      w.charge = Math.min(WANDS[w.size].casts, w.charge + (dt / 3.2) * (this.mode === 'glide' ? 0.5 : 1));
      if (w.at && (w.idle += dt) > 20) w.at = 0;
    }
    this.stepBodies(dt);
    stepMagic(this, dt);
    if (this.mode === 'glide') this.glideStep(dt, input);
    else if (this.still) this.stillStep(dt, input);
    else this.walkStep(dt, input);
    if (input.cast) this.cast();
    this.stepTrials(dt);
    this.lookAround();
    if (input.use) this.use();
  }

  cast(): boolean {
    const w = this.wand;
    // The whole spell is paid for by its first click.
    const first = w?.at === 0;
    if (!w || (first && w.charge < 1) || !cast(this, w)) {
      this.events.push({ kind: 'fizzle' });
      return false;
    }
    if (first) w.charge--;
    return true;
  }

  /** Where his others stand: beside him, and doing as he does. */
  get echoes(): V3[] {
    if (this.spread <= 0) return [];
    const f = ahead(this.abreast);
    return Array.from({ length: this.others }, (_, i) => {
      const k = (i % 2 ? 1 : -1) * SPREAD * (1 + (i >> 1));
      const x = this.pos.x - f.z * k;
      const z = this.pos.z + f.x * k;
      return v3(x, this.grounded ? this.floorAt(x, z, this.pos.y + 0.6) : Math.max(this.pos.y, this.land.heightAt(x, z)), z);
    });
  }

  /** Puts some loose things in place of others, wherever those were known. */
  swapBodies(out: Body[], into: Body[]) {
    const change = (all: Body[]) => (all.some((b) => out.includes(b)) ? [...all.filter((b) => !out.includes(b)), ...into] : all);
    this.bodies = change(this.bodies);
    for (const t of this.trials) t.bodies = change(t.bodies);
    if (this.tie && out.includes(this.tie.to)) this.tie = null;
    for (const e of this.effects) if (e.onto && out.includes(e.onto)) e.onto = into[0];
    this.nearIn = 0;
    this.near = change(this.near);
    this.settleSolids();
  }

  untie() {
    if (this.tie) Object.assign(this.tie.to, { vel: { ...this.vel }, asleep: false });
    this.tie = null;
  }

  /** Folds the glider without a landing. */
  fold() {
    this.mode = 'walk';
    this.grounded = false;
    this.launchedAt = null;
  }

  private stepBodies(dt: number) {
    this.nearIn -= dt;
    if (this.nearIn <= 0) {
      this.nearIn = 0.4;
      this.near = this.bodies.filter((b) => flatDist(b.at, this.pos) < AWAKE);
      this.settleSolids();
    }
    // Whatever he stands on carries him along.
    const under = this.mode === 'walk' && this.grounded ? this.near.find((b) => Math.abs(b.at.y + b.h - this.pos.y) < 0.2 && flatDist(b.at, this.pos) < b.r + 0.1) : undefined;
    const was = under && { ...under.at };
    if (this.tie) this.haulTie(dt);
    for (const b of this.near) stepBody(this, b, dt);
    stepBonds(this, this.near, dt);
    if (under && was) {
      this.pos.x += under.at.x - was.x;
      this.pos.z += under.at.z - was.z;
      this.pos.y = under.at.y + under.h;
    }
  }

  /** What he is one with keeps its place beside him. */
  private haulTie(dt: number) {
    const { to, off } = this.tie!;
    this.tie!.left -= dt;
    if (this.tie!.left <= 0) return this.untie();
    const goal = v3(this.pos.x + off.x, this.pos.y + off.y, this.pos.z + off.z);
    const k = Math.min(12, 32 / (dist3(goal, to.at) + 0.01));
    // Its weight is cancelled ahead of the step that will add it.
    Object.assign(to, { vel: v3((goal.x - to.at.x) * k, (goal.y - to.at.y) * k + 18 * dt, (goal.z - to.at.z) * k), asleep: false, held: 0 });
  }

  private stillStep(dt: number, input: Input) {
    const s = this.still!;
    s.left -= dt;
    if (s.left > 0 && !input.jump && !(this.grounded && (input.x || input.y))) return;
    this.still = null;
    this.vel = { ...s.saved };
  }

  private walkStep(dt: number, input: Input) {
    const { pos, vel, land } = this;
    const f = ahead(this.yaw);
    const push = Math.min(1, Math.hypot(input.x, input.y));
    const l = Math.hypot(input.x, input.y) || 1;
    const wade = clamp01(land.waterAt(pos.x, pos.z) - pos.y);
    const steep = this.cling > 0 && this.grounded ? 1 / Math.hypot(1, land.slopeAt(pos.x, pos.z)) : 1;
    const top = (input.run ? 7.3 : 4.3) * push * (1 - wade * 0.45) * steep;
    const wx = ((f.x * input.y - f.z * input.x) / l) * top;
    const wz = ((f.z * input.y + f.x * input.x) / l) * top;
    // Thrown fast, he keeps going: legs do little in the air.
    const thrown = !this.grounded && Math.hypot(vel.x, vel.z) > 8;
    const grip = ease(this.grounded ? 11 : thrown ? 0.35 : 6, dt);
    vel.x = mix(vel.x, wx, grip);
    vel.z = mix(vel.z, wz, grip);

    if (input.jump) {
      if (this.grounded) {
        vel.y = Math.sqrt(2 * GRAVITY * (0.97 + this.gear.boots * 0.95));
        this.grounded = false;
        this.events.push({ kind: 'jump' });
      } else if (this.unfurl()) return;
    }
    if (!this.grounded) {
      vel.y = Math.max(vel.y - GRAVITY * (this.spread > 0 ? 0.42 : 1) * dt, this.spread > 0 ? -7 : -26);
    }

    const from = { ...pos };
    pos.x += vel.x * dt;
    pos.z += vel.z * dt;
    const square = this.shove();
    if (this.cling > 0 && square > 0.35 && push > 0) {
      vel.y = 4;
      this.grounded = false;
    }
    // Too steep to climb, or too deep to wade: slide along it, or stay put.
    if (this.grounded && !this.passable(from, pos)) {
      const x = pos.x;
      const z = pos.z;
      if (this.passable(from, { ...pos, x: from.x })) pos.x = from.x;
      else if (this.passable(from, { ...pos, z: from.z })) pos.z = from.z;
      else { pos.x = from.x; pos.z = from.z; }
      vel.x *= pos.x === x ? 1 : 0.2;
      vel.z *= pos.z === z ? 1 : 0.2;
    }

    const floor = this.floorAt(pos.x, pos.z, pos.y);
    if (this.grounded) {
      if (pos.y - floor > 0.55) this.grounded = false;
      else pos.y = floor > pos.y ? mix(pos.y, floor, ease(22, dt)) : floor;
      vel.y = 0;
      this.stride += Math.hypot(pos.x - from.x, pos.z - from.z);
      if (this.stride > (input.run ? 2 : 1.35)) {
        this.stride = 0;
        this.events.push({ kind: 'step', on: this.underfoot(), run: input.run });
      }
    } else {
      pos.y += vel.y * dt;
      if (pos.y <= floor && vel.y <= 0) this.touchDown(floor, -vel.y);
    }
    this.escapeWater();
  }

  private passable(from: V3, to: V3): boolean {
    const a = this.floorAt(from.x, from.z, from.y);
    const b = this.floorAt(to.x, to.z, from.y);
    if (this.land.waterAt(to.x, to.z) - b > DEEP && b < a) return false;
    const run = Math.hypot(to.x - from.x, to.z - from.z);
    if (run < 0.0005 || b <= a) return true;
    return this.cling > 0 || this.land.slopeAt(to.x, to.z) < 1.35 + this.gear.gloves * 0.5 || b > this.land.heightAt(to.x, to.z) + 0.02;
  }

  private underfoot() {
    const { pos, land } = this;
    if (land.waterAt(pos.x, pos.z) > pos.y + 0.03) return 'water';
    if (pos.y > land.heightAt(pos.x, pos.z) + 0.06) return 'stone';
    if (land.coverAt(pos.x, pos.z, 0) > 0.45) return 'snow';
    if (land.coverAt(pos.x, pos.z, 1) > 0.45) return 'sand';
    return land.slopeAt(pos.x, pos.z) > 0.75 ? 'stone' : 'moss';
  }

  private touchDown(floor: number, speed: number, glided = false) {
    const { pos, vel } = this;
    pos.y = floor;
    this.grounded = true;
    vel.y = 0;
    const far = glided && this.launchedAt ? flatDist(this.launchedAt, pos) : 0;
    if (glided) {
      this.best = Math.max(this.best, far);
      this.launchedAt = null;
    }
    this.events.push({ kind: 'land', speed, glided, far });
  }

  /** The bunny does not swim. If he ends up in deep water he scrambles to the nearest bank. */
  private escapeWater() {
    const { pos, land } = this;
    const water = land.waterAt(pos.x, pos.z);
    if (water - Math.max(land.heightAt(pos.x, pos.z), pos.y) <= DEEP) return;
    if (this.floorAt(pos.x, pos.z, pos.y) > water - DEEP) return;
    for (let r = 1; r < 70; r += 1)
      for (let i = 0; i < 24; i++) {
        const a = this.yaw + (i / 24) * Math.PI * 2;
        const x = pos.x + Math.sin(a) * r;
        const z = pos.z + Math.cos(a) * r;
        if (land.depthAt(x, z) > 0.3) continue;
        this.pos = v3(x, this.floorAt(x, z, water + 1), z);
        this.vel = v3();
        this.grounded = true;
        this.mode = 'walk';
        this.events.push({ kind: 'splash' });
        return;
      }
  }

  // ---- Gliding --------------------------------------------------------------------------------

  /** Metres forward for each metre down. */
  get glideRatio() {
    return 8.2 + this.gear.sail * 1.7;
  }

  private unfurl(): boolean {
    this.aloft = 0;
    const { pos, vel } = this;
    if (pos.y - this.floorAt(pos.x, pos.z, pos.y) < 1.6) return false;
    this.mode = 'glide';
    this.speed = Math.max(9, Math.hypot(vel.x, vel.z) + 3);
    this.path = clamp(Math.atan2(Math.min(0, vel.y), this.speed), -0.6, -0.1);
    this.launchedAt = { ...pos };
    const fromTower = flatDist(pos, TOWER) < 16 && pos.y > roofOf(this.built) - 3;
    this.events.push({ kind: fromTower ? 'launch' : 'unfurl' });
    return true;
  }

  private glideStep(dt: number, input: Input) {
    const { pos, vel } = this;
    this.aloft += dt;
    this.yaw += -input.x * 1.25 * dt;
    const heading = Math.atan2(-vel.x, -vel.z);
    const turn = wrapAngle(this.yaw - heading);
    const flat = Math.hypot(vel.x, vel.z);
    const head = flat < 1 ? this.yaw : heading + clamp(turn, -1, 1) * ease(2.4, dt);
    this.bank = mix(this.bank, clamp(turn * 1.5 + input.x * -0.4, -0.95, 0.95), ease(4, dt));

    // Speed can be traded for a flatter glide, but only magic or hot air gives height back.
    const trim = 1 / this.glideRatio;
    const flattest = mix(trim, 0.02, clamp01((this.speed - 14) / 9));
    const want = -clamp(-(this.pitch + 0.1) + (input.y < 0 ? -0.12 : input.y * 0.35), flattest, 1.05);
    this.path = mix(this.path, want, ease(2.6, dt));
    const drag = (GRAVITY * 0.5 * Math.sin(trim)) / 13 ** 2;
    this.speed += (GRAVITY * 0.5 * Math.sin(-this.path) - drag * this.speed * this.speed) * dt;
    this.speed = clamp(this.speed, 7.5, 34);

    vel.x = -Math.sin(head) * Math.cos(this.path) * this.speed;
    vel.z = -Math.cos(head) * Math.cos(this.path) * this.speed;
    vel.y = Math.min(-0.05, Math.sin(this.path) * this.speed);
    pos.x += vel.x * dt;
    pos.y += (vel.y + (this.spread > 0 ? 2.2 : 0)) * dt;
    pos.z += vel.z * dt;
    if (this.shove() > 0.6) {
      this.mode = 'walk';
      this.grounded = false;
      this.launchedAt = null;
      vel.y = 0;
      this.events.push({ kind: 'bonk' });
      return;
    }
    // Many people press jump twice to be sure. The second press must not fold the glider again.
    if (input.jump && this.aloft > 0.8) {
      this.mode = 'walk';
      this.grounded = false;
      this.launchedAt = null;
      return;
    }
    const water = this.land.waterAt(pos.x, pos.z);
    const floor = this.floorAt(pos.x, pos.z, pos.y);
    if (pos.y <= Math.max(floor, water - DEEP) + 0.05) {
      this.mode = 'walk';
      vel.x *= 0.45;
      vel.z *= 0.45;
      this.touchDown(Math.max(floor, water - DEEP), this.speed, true);
      this.escapeWater();
    }
  }

  // ---- Things to try --------------------------------------------------------------------------

  /** Every fixed thing that answers to magic, near a point. */
  *props(at: V3, reach: number): Generator<Prop> {
    for (const t of this.trials) if (flatDist(t.at, at) < reach + 12) for (const p of t.props) if (!p.gone && flatDist(p.at, at) < reach + p.r) yield p;
    for (const p of [this.marks.thorns, this.marks.ice, this.marks.font, ...this.marks.lamps]) if (!p.gone && flatDist(p.at, at) < reach + p.r) yield p;
  }

  clearProp(p: Prop) {
    p.gone = true;
    this.solids.remove(...p.solids);
  }

  private stepTrials(dt: number) {
    const { pos } = this;
    for (const m of [this.marks.thorns]) this.burnProp(m, dt);
    for (const t of this.trials) {
      if (t.taken || (t.kind !== 'rings' && flatDist(t.at, pos) > AWAKE)) continue;
      for (const p of t.props) this.burnProp(p, dt);
      if (t.kind === 'rings') this.stepRings(t);
      else if (t.kind === 'wisp') this.stepWisp(t, dt);
      else if (t.kind === 'sunken') t.chest = t.bodies[0].at;
      else if (!t.open) {
        const done = {
          buried: () => t.bodies.every((b) => flatDist(b.at, t.at) > b.r + 0.35 || b.at.y > t.at.y + 1.3),
          plate: () => this.press(t).every((n) => n === 'thing'),
          heap: () => this.press(t).every((n) => n === 'thing'),
          trio: () => this.press(t).every(Boolean),
          thorns: () => t.props.every((p) => p.gone),
          ice: () => t.props.every((p) => p.gone),
          braziers: () => t.props.every((p) => p.kind !== 'brazier' || p.state > 0),
          twins: () => t.props.every((p) => p.kind !== 'glyph' || p.state > 0),
        }[t.kind as 'buried']();
        if (done) {
          t.open = true;
          for (const p of t.props) if (p.kind === 'bars') this.clearProp(p);
          this.events.push({ kind: 'open', trial: t });
        }
      }
    }
  }

  /** What is on each plate. His own weight alone only counts where there are several to hold down at once. */
  private press(t: Trial) {
    const feet = this.grounded ? [this.pos, ...this.echoes] : [];
    return t.props.filter((p) => p.kind === 'plate').map((p) => {
      const on = this.near.filter((b) => flatDist(b.at, p.at) < p.r && b.at.y < p.at.y + 0.6 && b.held <= 0);
      // Things that are one weigh as one, wherever the rest of it lies.
      const weight = [...new Set(on.flatMap((b) => group(this, b)))].reduce((m, b) => m + b.mass, 0);
      const by = weight > p.need ? 'thing' : feet.some((f) => flatDist(f, p.at) < p.r && Math.abs(f.y - p.at.y) < 0.6) ? 'him' : null;
      p.state = by ? 1 : 0;
      return by;
    });
  }

  private burnProp(p: Prop, dt: number) {
    if (p.kind !== 'thorn' || p.gone || p.burn <= 0) return;
    p.burn += dt;
    if (p.burn > 2.6) this.clearProp(p);
  }

  private stepRings(t: Trial) {
    if (this.mode !== 'glide') { t.next = 0; return; }
    const h = t.hoops[t.next];
    if (dist3(h, { ...this.pos, y: this.pos.y + 0.5 }) > HOOP_R + 0.4) return;
    t.next++;
    this.events.push({ kind: 'hoop', at: h, left: t.hoops.length - t.next });
    if (t.next >= t.hoops.length) this.loot(t);
  }

  /** A shy light. It keeps its distance, but not for ever, and it can be pulled. */
  private stepWisp(t: Trial, dt: number) {
    const { pos, land } = this;
    const d = flatDist(t.chest, pos);
    if (d < 1.6 && Math.abs(t.chest.y - pos.y - 0.8) < 1.8) return this.loot(t);
    if (t.still > 0) { t.still -= dt; return; }
    const away = Math.atan2(t.chest.x - pos.x, t.chest.z - pos.z) + Math.sin(this.time * 0.9 + t.id) * 0.9;
    const home = flatDist(t.chest, t.at);
    const run = d < 9 ? 6.6 : 0;
    const k = ease(3, dt);
    t.vel.x = mix(t.vel.x, Math.sin(away) * run + (home > 16 ? (t.at.x - t.chest.x) * 0.45 : 0), k);
    t.vel.z = mix(t.vel.z, Math.cos(away) * run + (home > 16 ? (t.at.z - t.chest.z) * 0.45 : 0), k);
    t.chest.x += t.vel.x * dt;
    t.chest.z += t.vel.z * dt;
    t.chest.y = mix(t.chest.y, Math.max(land.heightAt(t.chest.x, t.chest.z), land.waterAt(t.chest.x, t.chest.z)) + 1.1 + Math.sin(this.time * 2 + t.id) * 0.25, k);
  }

  loot(t: Trial) {
    t.taken = true;
    gain(this.haul, t.loot);
    for (const b of t.bodies) if (b.kind === 'chest') this.bodies = this.bodies.filter((o) => o !== b);
    this.nearIn = 0;
    this.events.push({ kind: 'loot', trial: t });
  }

  // ---- What is near ---------------------------------------------------------------------------

  placeReady(id: PlaceId) {
    if (this.found.has(id)) return false;
    if (id === 'barrow') return this.marks.thorns.gone;
    if (id === 'ice') return this.marks.ice.gone;
    if (id === 'font') return this.marks.font.state === 2;
    if (id === 'lanterns') return this.marks.lamps.every((l) => l.state > 0);
    return true;
  }

  private lookAround() {
    const { pos } = this;
    for (const p of PLACES)
      if (this.placeReady(p.id) && dist3(this.spots[p.id], { ...pos, y: pos.y + 0.8 }) < (p.id === 'font' ? 2.9 : 2)) {
        this.found.add(p.id);
        gain(this.store, GIFT);
        this.events.push({ kind: 'gift', at: this.spots[p.id] });
      }
    if (this.mode === 'walk' && flatDist(pos, TOWER) < 3.4 && pos.y < FLOOR + 1 && MATERIALS.some((m) => this.haul[m])) {
      this.events.push({ kind: 'banked', bag: this.haul });
      gain(this.store, this.haul);
      this.haul = emptyBag();
    }
    this.prompt = this.mode === 'walk' ? this.findPrompt() : null;
  }

  private findPrompt(): Prompt | null {
    const { pos } = this;
    const f = ahead(this.yaw);
    const reach = (x: number, z: number, y: number, far: number) => {
      const d = Math.hypot(x - pos.x, z - pos.z);
      if (d > far || Math.abs(y - pos.y) > 1.7) return Infinity;
      return d < 0.7 || ((x - pos.x) * f.x + (z - pos.z) * f.z) / d > 0.35 ? d : Infinity;
    };
    if (flatDist(pos, TOWER) < 4.5) {
      const roof = roofOf(this.built);
      if (pos.y > roof - 0.6) return reach(ROOM.hatch.x, ROOM.hatch.z, roof, 1.5) < 9 ? { do: 'descend' } : null;
      if (reach(ROOM.cauldron.x, ROOM.cauldron.z, FLOOR, 1.7) < 9) return { do: 'craft' };
      if (reach(ROOM.ladder.x, ROOM.ladder.z, FLOOR, 1.5) < 9) return { do: 'climb' };
      if (reach(ROOM.bed.x, ROOM.bed.z + 0.3, FLOOR, 1.7) < 9) return { do: 'sleep' };
    }
    for (const t of this.trials)
      if (t.open && !t.taken && t.kind !== 'rings' && t.kind !== 'wisp' && reach(t.chest.x, t.chest.z, t.chest.y, 2.4) < 9) return { do: 'open', trial: t };
    let best: Item | null = null;
    let near = 2.3;
    for (const i of this.items) {
      if (i.taken) continue;
      const d = reach(i.at.x, i.at.z, i.at.y, 2.3);
      if (d < near) { near = d; best = i; }
    }
    return best ? { do: 'pick', item: best } : null;
  }

  take(i: Item) {
    i.taken = true;
    this.haul[i.kind]++;
    this.events.push({ kind: 'pick', item: i });
  }

  private use() {
    const p = this.prompt;
    if (!p) return;
    if (p.do === 'pick') this.take(p.item);
    else if (p.do === 'open') this.loot(p.trial);
    else if (p.do === 'climb') {
      this.pos = v3(ROOM.hatch.x + 0.6, roofOf(this.built), ROOM.hatch.z - 0.3);
      this.vel = v3();
      this.yaw = 0;
      this.pitch = -0.06;
      this.events.push({ kind: 'climb' });
    } else if (p.do === 'descend') {
      this.pos = v3(-1.1, FLOOR, 0.6);
      this.vel = v3();
      this.events.push({ kind: 'climb' });
    } else return;
    this.prompt = null;
    // Crafting and sleeping need the page: it shows the bench, or closes its eyes, and then calls in.
  }

  // ---- Keeping --------------------------------------------------------------------------------

  save(): Saved {
    return {
      v: 3, day: this.day, bank: { ...this.store }, found: [...this.found],
      wands: this.wands.map((w) => ({ size: w.size, target: w.target, slots: [...w.slots] })), held: this.held.map((id) => this.wands.findIndex((w) => w.id === id)),
      gear: { ...this.gear }, built: this.built, best: this.best,
    };
  }

  /** Picks up at the tower on the morning of the day he left off. */
  load(s: Saved) {
    this.day = s.day;
    this.store = { ...emptyBag(), ...s.bank };
    this.found = new Set(s.found);
    this.wands = s.wands.map((w) => ({ ...this.makeWand(w.size), target: w.target, slots: [...w.slots] }));
    this.held = s.held.map((i) => this.wands[i].id);
    for (const g of GEARS) this.gear[g] = s.gear[g] ?? 0;
    this.built = s.built;
    this.best = s.best;
    for (const [id, p] of [['barrow', this.marks.thorns], ['ice', this.marks.ice]] as const) if (this.found.has(id) && !p.gone) this.clearProp(p);
    if (this.found.has('font')) this.marks.font.state = 2;
    if (this.found.has('lanterns')) for (const l of this.marks.lamps) l.state = 1;
    this.raiseTower();
    this.dawn();
  }
}
