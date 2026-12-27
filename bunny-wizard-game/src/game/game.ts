import { ahead, clamp, clamp01, dist3, ease, flatDist, mix, rng, v3, wrapAngle, type V3 } from '../core/math';
import { Forest, TREE_SIZE } from '../world/forest';
import { Land } from '../world/land';
import { BOG, DESERT, GORGE, PLACES, RIVER, TOWER, place, type PlaceId } from '../world/places';
import { makeBody, stepBody, weightOf, type Body } from './bodies';
import { GEAR, GEARS, GIFT, MATERIALS, WANDS, affords, emptyBag, gain, spend, type Bag, type Gear, type Material } from './craft';
import { cast, grab, lookOf, stepMagic, within, type Effect, type Hit } from './magic';
import { FIRST_RUNES, PRIZE, isHome, makeTreasure, strewTreasures, washUp } from './treasures';
import { seed, stepPlant, type Plant } from './plants';
import { read, sum, type Rune, type Who } from './runes';
import { BARROW_DOOR, DOOR_YAW, FLOOR, LANTERN_SPOTS, ROOM, roofOf, placeSpots, stillSolids, towerSolids } from './sites';
import type { Solid, Solids } from './solids';
import { HOOP_R, layTrials, prop, type Prop, type Trial } from './trials';

export interface Input {
  /** Strafe right and walk forward, each -1 to 1. */
  x: number;
  y: number;
  run: boolean;
  /** These are true for one step only. */
  jump: boolean;
  use: boolean;
  /** A quick click, forward. Holding is `press`, `steer` and `release`. */
  cast: Who | null;
}

export const NO_INPUT: Input = { x: 0, y: 0, run: false, jump: false, use: false, cast: null };

export type Mode = 'walk' | 'glide';

export interface Wand {
  id: number;
  size: number;
  slots: (Rune | null)[];
  charge: number;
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
  | { kind: 'burn' | 'melt' | 'freeze' | 'crack' | 'ash' | 'steam' | 'grow'; at: V3 }
  | { kind: 'banked'; bag: Bag }
  | { kind: 'gift'; at: V3 }
  | { kind: 'home'; at: V3; rune: Rune | null; natures: Rune[] };

export type Prompt =
  | { do: 'pick'; item: Item }
  | { do: 'open'; trial: Trial }
  | { do: 'craft' | 'sleep' | 'climb' | 'descend' };

export interface Saved {
  v: 5;
  day: number;
  bank: Bag;
  found: PlaceId[];
  wands: { size: number; slots: (Rune | null)[] }[];
  held: number[];
  gear: Record<Gear, number>;
  built: number;
  best: number;
  runes: Rune[];
  treasures: { natures: Rune[]; gives: Rune | null; at: V3 }[];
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
/** Seconds a button is held before the arrow comes out. */
export const HOLD = 0.2;
const HIS_MASS = 0.12;

const ahead3 = (yaw: number) => { const f = ahead(yaw); return v3(f.x, 0, f.z); };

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

  /** His own dials, as a loose thing has them, with the seconds each has left. */
  tempo = 1;
  tempoLeft = 0;
  temp = 0;
  tempLeft = 0;
  weigh = 0;
  weighLeft = 0;
  down: V3 | null = null;
  /** What he is being drawn to, and the edge he then climbs over. */
  hook: { at: V3; age: number } | null = null;
  private ledge: V3 | null = null;
  /** Seconds he can still scramble up what is too steep. */
  private cling = 0;
  /** Metres a second that rising air lifts him. */
  updraft = 0;
  /** What he has hold of, and how the arrow over it is turned. */
  aiming: { who: Who; hit: Hit | null; yaw: number; swing: number; tilt: number; age: number } | null = null;

  /** He has thrown himself once since he last stood on anything. */
  sprung = false;

  effects: Effect[] = [];
  items: Item[] = [];
  trials: Trial[] = [];
  /** Fixed things at the great places that answer to magic. */
  readonly marks: Record<'thorns' | 'ice' | 'font', Prop> & { lamps: Prop[] };
  bodies: Body[] = [];
  /** The great stones still out there, which are among the bodies too. */
  treasures: Body[] = [];
  plants: Plant[] = [];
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
  /** What he knows how to put in a wand. */
  runes = new Set<Rune>(FIRST_RUNES);
  holding = 0;
  gear: Record<Gear, number> = { boots: 0, sail: 0, belt: 0, gloves: 0 };
  built = 0;
  best = 0;

  private nextId = 1;
  private stride = 0;
  /** Which way out from the thing he is climbing. */
  private holds: { x: number; z: number } | null = null;
  /** How much higher he can step for the water bearing him up. */
  private buoy = 0;
  private tower: Solid[] = [];
  near: Body[] = [];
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
    this.wands[0].slots = ['push', null, null];
    this.wands[1].slots = ['pull', null, null];
    this.held = this.wands.map((w) => w.id);
    strewTreasures(this);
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

  /** Weather is a mood for the day, and mostly a wet one: mist 0.85 to 1.8, cloud 0.55 to 0.95. */
  get weather() {
    const r = rng(this.day * 7919 + 3);
    if (this.day === 1) return { mist: 1.05, cloud: 0.74, drizzle: true };
    const mist = 0.85 + r() * r() * 0.95;
    const cloud = 0.55 + r() * 0.4;
    return { mist, cloud, drizzle: cloud > 0.66 };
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
    for (const b of this.treasures) washUp(this, b);
    this.bodies = [...this.trials.flatMap((t) => t.bodies), ...this.treasures];
    // A few loose things by the door, to try a new wand on.
    for (const [kind, x, z, r] of [['boulder', 7.5, 7, 0.7], ['boulder', 9.5, 3.5, 1.1], ['crate', 6, 9.5, 0.7], ['crate', -7, 8, 0.8]] as const)
      this.bodies.push(makeBody(this.newId(), kind, v3(x, this.land.heightAt(x, z), z), r));
    this.sow();
    this.nearIn = 0;
    this.sprout();
    this.settleSolids();
  }

  /** Seeds, wherever something to climb or cross might be wanted, and here and there besides. */
  private sow() {
    for (const p of this.plants) this.solids.remove(...p.nodes.slice(1).map((n) => n.solid));
    const r = rng(this.day * 6151 + 5);
    const { stump, gorge, bog } = { stump: place('stump'), gorge: place('gorge'), bog: place('bog') };
    const at: [number, number][] = [[2.5, 10], [stump.x + 8, stump.z], [stump.x - 5, stump.z + 7], [gorge.x - 17.5, gorge.z], [gorge.x + 17.5, gorge.z + 3], [bog.x - BOG.r, bog.z], [bog.x + BOG.r, bog.z]];
    for (const t of this.trials) if (t.kind === 'perch') { const a = r() * 6.283; at.push([t.at.x + Math.sin(a) * 4, t.at.z + Math.cos(a) * 4]); }
    for (let i = 0; i < 260; i++) { const a = r() * 6.283; const d = 30 + 720 * r() ** 0.62; at.push([Math.sin(a) * d, Math.cos(a) * d]); }
    for (let i = 0; i < 24; i++) { const g = GORGE[1 + Math.floor(r() * (GORGE.length - 2))]; at.push([g[0] + (r() < 0.5 ? -1 : 1) * (14 + r() * 8), g[1] + (r() - 0.5) * 50]); }
    this.plants = at.filter(([x, z]) => this.land.depthAt(x, z) < 0 && this.land.slopeAt(x, z) < 0.9).map(([x, z]) => seed(this, x, z));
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
    this.solids.moving = this.near.map((b) => b.solid);
  }

  /** Night passes and he wakes in his own bed. */
  sleep() {
    this.day++;
    this.hour = WAKE_HOUR;
    this.built = this.found.size;
    this.raiseTower();
    this.mode = 'walk';
    this.launchedAt = null;
    this.calm();
    this.pos = v3(0.75, FLOOR, 0.3);
    this.vel = v3();
    this.grounded = true;
    this.yaw = 0.6;
    this.pitch = -0.05;
    for (const w of this.wands) Object.assign(w, { charge: WANDS[w.size].casts });
    strewTreasures(this);
    this.dawn();
    this.events.push({ kind: 'wake' });
  }

  /** Undoes everything magic is doing to him. */
  calm() {
    this.tempo = 1;
    this.temp = this.weigh = this.tempoLeft = this.tempLeft = this.weighLeft = this.cling = 0;
    this.hook = this.ledge = this.down = this.aiming = null;
  }

  /** The day got away from him. */
  lose() {
    this.haul = emptyBag();
    this.events.push({ kind: 'lost' });
    this.sleep();
  }

  // ---- Making ---------------------------------------------------------------------------------

  private makeWand(size: number): Wand {
    return { id: this.newId(), size, slots: Array.from({ length: WANDS[size].slots }, () => null), charge: WANDS[size].casts };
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
    if (r === null || this.runes.has(r)) w.slots[slot] = r;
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

  /** The water's surface, wherever nothing is holding it apart. */
  waterAt(x: number, z: number): number {
    for (const e of this.effects) if (e.kind === 'trench' && within(e, v3(x, e.at.y, z)) !== null) return this.land.heightAt(x, z) - 1;
    return this.land.waterAt(x, z);
  }

  /** What holds him up, which for somebody cold enough includes water. */
  private footing(x: number, z: number, y: number) {
    const floor = this.floorAt(x, z, y + this.buoy);
    const water = this.temp < 0 ? this.waterAt(x, z) : -Infinity;
    return water <= y + STEP_UP ? Math.max(floor, water) : floor;
  }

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
    this.holds = null;
    const p = this.pos;
    this.solids.near(p.x, p.z, (s) => {
      if (p.y + this.buoy + STEP_UP >= s.y1 || p.y + TALL <= s.y0) return;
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
        if (s.climb) this.holds = { x: nx, z: nz };
        square = Math.max(square, into / Math.max(0.5, Math.hypot(this.vel.x, this.vel.z)));
        this.vel.x += nx * into;
        this.vel.z += nz * into;
      }
    });
    return square;
  }

  step(real: number, input: Input) {
    if (this.aiming) this.aiming.age += real;
    // The valley all but holds its breath while he chooses.
    const dt = real * (this.arrow ? 0.2 : 1);
    this.time += dt;
    this.hour += dt / HOUR_SECONDS;
    if (this.hour >= LATEST) return this.lose();
    this.cling = Math.max(0, this.cling - dt);
    if (this.tempoLeft > 0 && (this.tempoLeft -= dt) <= 0) this.tempo = 1;
    if (this.tempLeft > 0 && (this.tempLeft -= dt) <= 0) this.temp = 0;
    if (this.weighLeft > 0 && (this.weighLeft -= dt) <= 0) { this.weigh = 0; this.down = null; }
    for (const w of this.wands) w.charge = Math.min(WANDS[w.size].casts, w.charge + (dt / 3.2) * (this.mode === 'glide' ? 0.5 : 1));
    this.updraft = 0;
    if (this.grounded && this.mode === 'walk') this.sprung = false;
    this.stepBodies(dt);
    stepMagic(this, dt);
    for (const p of this.plants) if (p.growing || p.nodes.length > 1) stepPlant(this, p, dt);
    const own = dt * this.tempo;
    if (this.mode === 'glide') this.glideStep(own, input);
    else if (this.hook) this.hookStep(own);
    else this.walkStep(own, input);
    if (input.cast) { this.press(input.cast); this.release(); }
    this.stepTrials(dt);
    for (const b of this.treasures) if (isHome(b)) this.bringIn(b);
    this.lookAround();
    if (input.use) this.use();
  }

  // ---- Casting ----------------------------------------------------------------------------------

  /** Takes hold of what is under the dot, or of himself. Let go at once and the spell goes forward. */
  press(who: Who) {
    if (this.aiming) { this.aiming = null; return; }
    const w = this.wand;
    if (!w || w.charge < 1 || !sum(w.slots).length) { this.events.push({ kind: 'fizzle' }); return; }
    this.aiming = { who, hit: who === 'other' ? grab(this, read(w.slots).force < 0) : null, yaw: this.yaw, swing: 0, tilt: 0, age: 0 };
  }

  /** While the arrow is out the mouse turns that and not his head. Up is away, then overhead, then back at him. */
  steer(swing: number, tilt: number) {
    if (!this.arrow) return false;
    const a = this.aiming!;
    a.swing += swing;
    a.tilt = clamp(a.tilt + tilt, -Math.PI / 2, Math.PI);
    return true;
  }

  /** Which way the arrow points, once he has held on long enough to be choosing. */
  get arrow(): V3 | null {
    const a = this.aiming;
    if (!a || a.age < HOLD) return null;
    const f = ahead(a.yaw + a.swing);
    return v3(f.x * Math.cos(a.tilt), Math.sin(a.tilt), f.z * Math.cos(a.tilt));
  }

  release(): boolean {
    const a = this.aiming;
    const w = this.wand;
    if (!a || !w) return false;
    const chosen = this.arrow;
    this.aiming = null;
    if (a.hit?.body && !this.bodies.includes(a.hit.body)) a.hit = null;
    const look = lookOf(this);
    // Nobody means to push a thing into the ground by looking down at it.
    const dir = chosen ?? (a.who === 'other' && a.hit?.what !== 'fog' && look.y < 0 ? ahead3(this.yaw) : look);
    if ((a.who === 'other' && !a.hit) || !cast(this, w.slots, a.who, a.hit, dir, !!chosen)) {
      this.events.push({ kind: 'fizzle' });
      return false;
    }
    w.charge--;
    return true;
  }

  /** Puts some loose things in place of others, wherever those were known. */
  swapBodies(out: Body[], into: Body[]) {
    const change = (all: Body[]) => (all.some((b) => out.includes(b)) ? [...all.filter((b) => !out.includes(b)), ...into] : all);
    this.bodies = out.length ? change(this.bodies) : [...this.bodies, ...into];
    for (const t of this.trials) t.bodies = change(t.bodies);
    this.nearIn = 0;
    this.near = out.length ? change(this.near) : [...this.near, ...into];
    this.settleSolids();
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
    for (const b of this.near) stepBody(this, b, dt);
    if (under && was) {
      this.pos.x += under.at.x - was.x;
      this.pos.z += under.at.z - was.z;
      this.pos.y = under.at.y + under.h;
    }
  }

  /** Reeled in toward whatever a pull took hold of. */
  private hookStep(dt: number) {
    const { pos, vel } = this;
    const h = this.hook!;
    h.age += dt;
    const d = v3(h.at.x - pos.x, h.at.y - pos.y - 0.6, h.at.z - pos.z);
    const l = Math.hypot(d.x, d.y, d.z);
    const v = Math.min(23, 9 + h.age * 40);
    const from = { ...pos };
    if (l > 0.01) Object.assign(vel, v3((d.x / l) * v, (d.y / l) * v, (d.z / l) * v));
    pos.x += vel.x * dt;
    pos.y += vel.y * dt;
    pos.z += vel.z * dt;
    this.grounded = false;
    this.shove();
    pos.y = Math.max(pos.y, this.floorAt(pos.x, pos.z, pos.y));
    const moved = dist3(from, pos);
    if (l > 1.15 && h.age < 2.6 && (moved > v * dt * 0.25 || h.age < 0.12)) return;
    const f = ahead(Math.atan2(-d.x, -d.z));
    this.hook = null;
    this.ledge = this.ledgeBy(h.at, f);
    // Short of the edge, he can still hold on for a moment and scramble.
    if (!this.ledge) this.cling = 1.4 + this.gear.gloves * 1.2;
    const up = this.ledge ? Math.sqrt(2 * GRAVITY * Math.max(0.6, this.ledge.y - pos.y + 0.7)) : 6.5;
    Object.assign(vel, v3(f.x * 3, up, f.z * 3));
  }

  /** The top of whatever stands at a point, if a paw's reach would get him onto it. */
  private ledgeBy(at: V3, f: { x: number; z: number }): V3 | null {
    for (const k of [0.75, 0.4, 0]) {
      const x = at.x + f.x * k;
      const z = at.z + f.z * k;
      const y = this.floorAt(x, z, at.y + 1.6);
      if (y > at.y - 0.3) return v3(x, y, z);
    }
    return null;
  }

  private walkStep(dt: number, input: Input) {
    const { pos, vel, land } = this;
    const f = ahead(this.yaw);
    const push = Math.min(1, Math.hypot(input.x, input.y));
    const l = Math.hypot(input.x, input.y) || 1;
    const wade = this.temp < 0 ? 0 : clamp01(this.waterAt(pos.x, pos.z) - pos.y);
    this.buoy = Math.min(0.4, wade);
    const steep = this.cling > 0 && this.grounded ? 1 / Math.hypot(1, land.slopeAt(pos.x, pos.z)) : 1;
    const top = (input.run ? 7.3 : 4.3) * push * (1 - wade * 0.45) * steep * (this.weigh > 0 ? 0.7 : 1);
    const wx = ((f.x * input.y - f.z * input.x) / l) * top;
    const wz = ((f.z * input.y + f.x * input.x) / l) * top;
    // Thrown fast, he keeps going: legs do little in the air.
    const thrown = !this.grounded && Math.hypot(vel.x, vel.z) > 8;
    const grip = ease(this.grounded ? 11 : thrown ? 0.35 : 6, dt);
    if (!this.down) {
      vel.x = mix(vel.x, wx, grip);
      vel.z = mix(vel.z, wz, grip);
    }
    if (this.grounded) this.ledge = null;
    else if (this.ledge && pos.y > this.ledge.y - 0.1) {
      vel.x = (this.ledge.x - pos.x) * 5;
      vel.z = (this.ledge.z - pos.z) * 5;
    }

    if (input.jump) {
      if (this.grounded) {
        vel.y = Math.sqrt(2 * GRAVITY * (0.97 + this.gear.boots * 0.95) * (this.weigh > 0 ? 0.6 : 1));
        this.grounded = false;
        this.events.push({ kind: 'jump' });
      } else if (this.unfurl()) return;
    }
    if (!this.grounded) {
      const heft = this.weigh < 0 ? 0.36 ** -this.weigh : this.weigh > 0 ? 1.6 : 1;
      if (this.down) for (const k of ['x', 'y', 'z'] as const) vel[k] = clamp(vel[k] + this.down[k] * GRAVITY * dt, -20, 20);
      else vel.y = Math.max(vel.y - GRAVITY * heft * dt, this.weigh < 0 ? -26 * heft : -26);
      if (this.updraft > 0) vel.y = Math.min(this.updraft * 1.3, Math.max(vel.y, 0) + this.updraft * 5 * dt);
    } else if (this.updraft > 1) {
      vel.y = this.updraft;
      this.grounded = false;
    }

    const from = { ...pos };
    pos.x += vel.x * dt;
    pos.z += vel.z * dt;
    const square = this.shove();
    // What he presses toward counts here, since the trunk itself has already stopped him.
    const climbs = this.holds && -(wx * this.holds.x + wz * this.holds.z) > top * 0.3;
    if (push > 0 && (climbs || (this.cling > 0 && square > 0.35))) {
      vel.y = 4;
      this.grounded = false;
      if (this.holds && !input.x) {
        // Otherwise a round trunk turns him aside before he is up.
        const { x, z } = this.holds;
        const slid = (pos.z - from.z) * x - (pos.x - from.x) * z;
        pos.x += z * slid;
        pos.z -= x * slid;
      }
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

    const floor = this.footing(pos.x, pos.z, pos.y);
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
      if (this.down && this.down.y > -0.5) pos.y = Math.max(pos.y, floor);
      else if (pos.y <= floor && vel.y <= 0) this.touchDown(floor, -vel.y);
    }
    this.escapeWater();
  }

  private passable(from: V3, to: V3): boolean {
    const a = this.footing(from.x, from.z, from.y);
    const b = this.footing(to.x, to.z, from.y);
    if (this.weigh <= 0 && this.waterAt(to.x, to.z) - b > DEEP && b < a) return false;
    const run = Math.hypot(to.x - from.x, to.z - from.z);
    if (run < 0.0005 || b <= a) return true;
    return this.cling > 0 || this.land.slopeAt(to.x, to.z) < 1.35 + this.gear.gloves * 0.5 || b > this.land.heightAt(to.x, to.z) + 0.02;
  }

  private underfoot() {
    const { pos, land } = this;
    if (this.waterAt(pos.x, pos.z) > pos.y + 0.03) return 'water';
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
    // Heavy enough, he walks along the bottom.
    if (this.weigh > 0) return;
    const water = this.waterAt(pos.x, pos.z);
    if (water - Math.max(land.heightAt(pos.x, pos.z), pos.y) <= DEEP) return;
    if (this.footing(pos.x, pos.z, pos.y) > water - DEEP) return;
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
    this.buoy = 0;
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
    pos.y += (vel.y + this.updraft + (this.weigh < 0 ? 1 - this.weigh : 0)) * dt;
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
    const water = this.waterAt(pos.x, pos.z);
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
          plate: () => this.pressed(t),
          heap: () => this.pressed(t),
          thorns: () => t.props.every((p) => p.gone),
          ice: () => t.props.every((p) => p.gone),
          braziers: () => t.props.every((p) => p.kind !== 'brazier' || p.state > 0),
        }[t.kind as 'buried']();
        // However he got in there, he is in there.
        const within = this.mode === 'walk' && t.kind !== 'buried' && flatDist(pos, t.chest) < 1 && Math.abs(pos.y - t.chest.y) < 1.2;
        if (done || within) {
          t.open = true;
          for (const p of t.props) if (p.kind === 'bars') this.clearProp(p);
          this.events.push({ kind: 'open', trial: t });
        }
      }
    }
  }

  /** It gives up what it holds as soon as it is in the yard. */
  private bringIn(b: Body) {
    const { gives, natures } = b.treasure!;
    this.treasures = this.treasures.filter((o) => o !== b);
    this.swapBodies([b], []);
    if (gives) this.runes.add(gives);
    else gain(this.store, PRIZE);
    this.events.push({ kind: 'home', at: { ...b.at }, rune: gives, natures });
  }

  /** Whether every plate has enough on it. He is not enough, unless he has made himself so. */
  private pressed(t: Trial) {
    let all = true;
    for (const p of t.props) {
      if (p.kind !== 'plate') continue;
      const him = this.grounded && flatDist(this.pos, p.at) < p.r && Math.abs(this.pos.y - p.at.y) < 0.6 ? HIS_MASS * 3 ** this.weigh : 0;
      const weight = this.near.filter((b) => flatDist(b.at, p.at) < p.r && b.at.y < p.at.y + 0.6).reduce((m, b) => m + weightOf(b), him);
      p.state = weight > p.need ? 1 : 0;
      all &&= p.state > 0;
    }
    return all;
  }

  private burnProp(p: Prop, dt: number) {
    if (p.kind !== 'thorn' || p.gone || p.burn <= 0) return;
    p.burn += dt;
    if (p.burn > 2.6) this.clearProp(p);
  }

  private stepRings(t: Trial) {
    if (this.mode !== 'glide') { if (this.grounded) t.next = 0; return; }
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
    t.chest.y = mix(t.chest.y, Math.max(land.heightAt(t.chest.x, t.chest.z), this.waterAt(t.chest.x, t.chest.z)) + 1.1 + Math.sin(this.time * 2 + t.id) * 0.25, k);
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
      v: 5, day: this.day, bank: { ...this.store }, found: [...this.found],
      wands: this.wands.map((w) => ({ size: w.size, slots: [...w.slots] })), held: this.held.map((id) => this.wands.findIndex((w) => w.id === id)),
      gear: { ...this.gear }, built: this.built, best: this.best, runes: [...this.runes],
      treasures: this.treasures.map((b) => ({ natures: b.treasure!.natures, gives: b.treasure!.gives, at: { ...b.at } })),
    };
  }

  /** Picks up at the tower on the morning of the day he left off. */
  load(s: Saved) {
    this.day = s.day;
    this.store = { ...emptyBag(), ...s.bank };
    this.found = new Set(s.found);
    this.wands = s.wands.map((w) => ({ ...this.makeWand(w.size), slots: [...w.slots] }));
    this.held = s.held.map((i) => this.wands[i].id);
    for (const g of GEARS) this.gear[g] = s.gear[g] ?? 0;
    this.built = s.built;
    this.best = s.best;
    this.runes = new Set(s.runes);
    this.treasures = s.treasures.map((t) => makeTreasure(this, t.natures, t.gives, t.at));
    for (const [id, p] of [['barrow', this.marks.thorns], ['ice', this.marks.ice]] as const) if (this.found.has(id) && !p.gone) this.clearProp(p);
    if (this.found.has('font')) this.marks.font.state = 2;
    if (this.found.has('lanterns')) for (const l of this.marks.lamps) l.state = 1;
    this.raiseTower();
    this.dawn();
  }
}
