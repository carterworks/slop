import { ahead, clamp, clamp01, dist3, ease, flatDist, mix, rng, smooth, v3, wrapAngle, type V3 } from '../core/math';
import { Forest, TREE_SIZE } from '../world/forest';
import { DRY, Land } from '../world/land';
import { BOG, GORGE, PLACES, RIVER, TOWER, place, type PlaceId } from '../world/places';
import {
  BARROW_DOOR, DOOR_YAW, FLOOR, LANTERN_HEIGHT, LANTERN_SPOTS, ROOM, roofOf, shardSpots, stillSolids, thornSolids, towerSolids,
} from './sites';
import type { Solid, Solids } from './solids';
import { CASTS_PER_BREW, MATERIALS, SPELLS, brewOf, type Material, type SpellId } from './spells';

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

export type Mode = 'walk' | 'glide' | 'ascend';

export interface Item {
  kind: Material;
  at: V3;
  taken: boolean;
}

export type EffectKind = 'lantern' | 'roots' | 'cap' | 'part' | 'fog' | 'spark' | 'glow' | 'hearth' | 'stones';

export interface Effect {
  id: number;
  kind: EffectKind;
  at: V3;
  vel?: V3;
  age: number;
  life: number;
  solids: Solid[];
}

export type GameEvent =
  | { kind: 'jump' | 'launch' | 'unfurl' | 'bonk' | 'splash' | 'bounce' | 'fizzle' | 'thorns' | 'melt' | 'font' | 'climb' | 'wake' | 'moon' | 'end' | 'rainstart' }
  | { kind: 'step'; on: 'moss' | 'stone' | 'snow' | 'sand' | 'water' | 'wood'; run: boolean }
  | { kind: 'land'; speed: number; glided: boolean; far: number }
  | { kind: 'pick'; item: Item }
  | { kind: 'cast'; spell: SpellId; at: V3 }
  | { kind: 'brew'; spell: SpellId; fresh: boolean }
  | { kind: 'light'; at: V3; left: number }
  | { kind: 'shard'; place: PlaceId; count: number }
  | { kind: 'found'; place: PlaceId };

export type Prompt =
  | { do: 'pick'; item: Item; text: string }
  | { do: 'brew' | 'sleep' | 'climb' | 'descend' | 'rest'; text: string };

export interface Saved {
  day: number;
  hour: number;
  bag: Record<Material, number>;
  spells: Partial<Record<SpellId, number>>;
  known: SpellId[];
  chosen: SpellId | null;
  shards: PlaceId[];
  built: number;
  seen: PlaceId[];
  lit: boolean[];
  open: PlaceId[];
  best: number;
  ended: boolean;
}

const GRAVITY = 18;
const STEP_UP = 0.52;
const BODY = 0.3;
const TALL = 1;
export const EYE = 0.92;
const DEEP = 0.72;
/** Real seconds in one hour of the valley's day. */
const HOUR_SECONDS = 48;
export const WAKE_HOUR = 6.15;
const LATEST = 23.4;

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
  light = 0;
  rain = 0;
  effects: Effect[] = [];
  items: Item[] = [];
  events: GameEvent[] = [];
  prompt: Prompt | null = null;
  ascent = 0;
  /** Seconds since the glider opened. */
  private aloft = 0;

  day = 1;
  hour = WAKE_HOUR;
  bag: Record<Material, number> = { moss: 2, ember: 2, dew: 1, feather: 2, slate: 1 };
  spells: Partial<Record<SpellId, number>> = {};
  known = new Set<SpellId>();
  chosen: SpellId | null = null;
  shards = new Set<PlaceId>();
  built = 0;
  seen = new Set<PlaceId>();
  lit = [false, false, false];
  /** Places whose riddle is answered, whether or not the moonstone was taken. */
  open = new Set<PlaceId>(['gorge', 'bog', 'stump']);
  best = 0;
  ended = false;

  private nextId = 1;
  private stride = 0;
  private bounces = 0;
  private tower: Solid[] = [];
  private readonly thorns: Solid[];

  constructor(land = new Land(), forest = new Forest(land)) {
    this.land = land;
    this.forest = forest;
    this.solids = stillSolids(land, forest);
    this.spots = shardSpots(land);
    this.thorns = thornSolids(land);
    this.tower = towerSolids(0);
    this.sprout();
    this.settleSolids();
  }

  // ---- The day --------------------------------------------------------------------------------

  /** Weather is a mood for the day: mist 0.6 to 1.7, cloud 0.35 to 0.95. */
  get weather() {
    const r = rng(this.day * 7919 + 3);
    if (this.day === 1) return { mist: 1.05, cloud: 0.52, drizzle: false };
    const mist = 0.6 + r() * r() * 1.1;
    const cloud = 0.36 + r() * 0.55;
    return { mist, cloud, drizzle: cloud > 0.78 };
  }

  get raining() {
    return this.rain > 0 || (this.weather.drizzle && this.land.coverAt(this.pos.x, this.pos.z, 1) < 0.5);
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
    fill('moss', 120, () => { const p = anywhere(620); return this.forest.density(...p) > 0.75 ? p : null; });
    const trees = this.forest.trees;
    fill('ember', 110, () => {
      const t = trees[Math.floor(r() * trees.length)];
      if (Math.hypot(t.x, t.z) > 640 || t.kind === 2 || r() > 1.15 - Math.hypot(t.x, t.z) / 700) return null;
      const a = r() * Math.PI * 2;
      const d = TREE_SIZE[t.kind].trunk * t.scale * 1.5 + 0.35;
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
    fill('feather', 105, () => { const p = anywhere(860); return this.forest.density(...p) < 0.3 && this.land.slopeAt(...p) < 0.9 ? p : null; });
    fill('slate', 135, () => {
      if (r() < 0.35) { const g = GORGE[1 + Math.floor(r() * (GORGE.length - 2))]; const p: [number, number] = [g[0] + (r() - 0.5) * 60, g[1] + (r() - 0.5) * 90]; return this.land.slopeAt(...p) < 0.6 ? p : null; }
      const p = anywhere(880);
      const s = this.land.slopeAt(...p);
      return s > 0.42 && s < 0.95 ? p : null;
    });
  }

  private settleSolids() {
    this.solids.moving = [
      ...this.tower,
      ...(this.open.has('barrow') ? [] : this.thorns),
      ...this.effects.flatMap((e) => e.solids),
    ];
  }

  /** Night passes. `where` is the bed at home or the campfire. */
  sleep(where: 'bed' | 'camp') {
    this.day++;
    this.hour = WAKE_HOUR;
    this.rain = 0;
    this.light = 0;
    this.sprout();
    if (where === 'bed') {
      this.effects = [];
      this.built = this.shards.size;
      this.tower = towerSolids(this.built);
      this.mode = 'walk';
      this.launchedAt = null;
      this.pos = v3(0.75, FLOOR, 0.3);
      this.vel = v3();
      this.yaw = 0.6;
      this.pitch = -0.05;
    } else this.effects = this.effects.filter((e) => e.kind === 'hearth');
    this.settleSolids();
    this.events.push({ kind: 'wake' });
  }

  /** Once the moon is whole, he may stay up for it. */
  waitForMoon() {
    this.hour = 22.4;
    this.events.push({ kind: 'moon' });
  }

  // ---- Making and casting ---------------------------------------------------------------------

  brew(a: Material, b: Material): { spell: SpellId; fresh: boolean } | null {
    const made = brewOf(a, b);
    if (!made || this.bag[a] < 1 || this.bag[b] < 1) return null;
    this.bag[a]--;
    this.bag[b]--;
    this.spells[made.id] = (this.spells[made.id] ?? 0) + CASTS_PER_BREW;
    const fresh = !this.known.has(made.id);
    this.known.add(made.id);
    this.chosen = made.id;
    this.events.push({ kind: 'brew', spell: made.id, fresh });
    return { spell: made.id, fresh };
  }

  /** Spells with a cast left, in the order the book lists them. */
  get ready(): SpellId[] {
    return SPELLS.filter((s) => (this.spells[s.id] ?? 0) > 0).map((s) => s.id);
  }

  cycle(by: number) {
    const list = this.ready;
    if (!list.length) return;
    const i = this.chosen ? list.indexOf(this.chosen) : -1;
    this.chosen = list[(i + by + list.length) % list.length];
  }

  private effect(kind: EffectKind, at: V3, life: number, solids: Solid[] = [], vel?: V3): Effect {
    const e: Effect = { id: this.nextId++, kind, at, age: 0, life, solids, vel };
    this.effects.push(e);
    this.settleSolids();
    return e;
  }

  cast(id = this.chosen): boolean {
    if (!id || !(this.spells[id]! > 0) || this.mode === 'ascend') return false;
    const f = ahead(this.yaw);
    const { pos, land } = this;
    const front = (d: number) => {
      const x = pos.x + f.x * d;
      const z = pos.z + f.z * d;
      return v3(x, this.floorAt(x, z, pos.y + 1), z);
    };
    const fizzle = () => {
      this.events.push({ kind: 'fizzle' });
      return false;
    };
    switch (id) {
      case 'lantern':
        this.effects = this.effects.filter((e) => e.kind !== 'lantern');
        this.effect('lantern', v3(pos.x + f.x, pos.y + 1.4, pos.z + f.z), 300);
        break;
      case 'roots':
        if (!this.grounded) return fizzle();
        this.growRoots();
        break;
      case 'cap': {
        if (!this.grounded) return fizzle();
        const at = front(1.9);
        if (Math.abs(at.y - pos.y) > 1.6 || land.waterAt(at.x, at.z) > at.y + 0.3) return fizzle();
        this.effect('cap', at, 400, [{ x: at.x, z: at.z, r: 1.05, y0: at.y, y1: at.y + 0.42, wait: 0.5, bouncy: true }]);
        break;
      }
      case 'part': {
        this.effect('part', front(3), 8);
        if (!this.open.has('barrow') && flatDist(pos, BARROW_DOOR) < 13) {
          this.open.add('barrow');
          this.settleSolids();
          this.events.push({ kind: 'thorns' });
        }
        break;
      }
      case 'fog':
        this.effects = this.effects.filter((e) => e.kind !== 'fog');
        this.effect('fog', v3(pos.x, pos.y, pos.z), 110);
        break;
      case 'kindle': {
        const c = Math.cos(this.pitch);
        const dir = v3(f.x * c, Math.sin(this.pitch), f.z * c);
        this.effect('spark', v3(pos.x + dir.x * 0.6, pos.y + EYE - 0.1 + dir.y * 0.6, pos.z + dir.z * 0.6), 4, [], v3(dir.x * 27, dir.y * 27 + 1.2, dir.z * 27));
        break;
      }
      case 'hearth': {
        if (!this.grounded) return fizzle();
        const at = front(1.7);
        if (Math.abs(at.y - pos.y) > 1.2 || land.waterAt(at.x, at.z) > at.y) return fizzle();
        this.effects = this.effects.filter((e) => e.kind !== 'hearth');
        this.effect('hearth', at, 1e9, [{ x: at.x, z: at.z, r: 0.42, y0: at.y - 0.3, y1: at.y + 0.22 }]);
        break;
      }
      case 'rain':
        this.rain = 75;
        this.events.push({ kind: 'rainstart' });
        if (flatDist(pos, place('font')) < 70 && !this.open.has('font')) {
          this.open.add('font');
          this.events.push({ kind: 'font' });
        }
        this.regrow();
        break;
      case 'stones':
        if (!this.grounded) return fizzle();
        this.raiseStones();
        break;
      case 'lightfoot':
        this.light = 50;
        break;
    }
    this.spells[id]!--;
    this.events.push({ kind: 'cast', spell: id, at: { ...pos } });
    if (!this.spells[id]) this.chosen = this.ready[0] ?? null;
    return true;
  }

  private growRoots() {
    const f = ahead(this.yaw);
    const { pos } = this;
    const level = Math.abs(this.pitch) < 0.2;
    let length = 26;
    let rise = Math.tan(clamp(this.pitch, -0.45, 0.62));
    if (level) {
      // Look for the far side of whatever drops away in front.
      let dipped = false;
      rise = 0;
      for (let d = 2; d < 34; d += 0.5) {
        const g = this.floorAt(pos.x + f.x * d, pos.z + f.z * d, pos.y + 2.4);
        if (g < pos.y - 1.6) dipped = true;
        else if (dipped && g > pos.y - 1.4) {
          length = d + 1.2;
          rise = (g - pos.y) / length;
          break;
        }
      }
    } else if (rise > 0) {
      // Stop on top of the first thing tall enough to end on.
      for (let d = 4; d < 26; d += 0.5) {
        const y = pos.y + rise * d;
        const g = this.floorAt(pos.x + f.x * (d + 1.4), pos.z + f.z * (d + 1.4), y + 1.6);
        if (g > pos.y + 2 && g > y - 1.1) {
          length = d + 1.6;
          rise = (g + 0.05 - pos.y) / length;
          break;
        }
      }
    }
    const solids: Solid[] = [];
    const n = Math.ceil(length / 0.62);
    for (let i = 1; i <= n; i++) {
      const d = (i / n) * length;
      const top = pos.y + rise * d + Math.sin((i / n) * Math.PI) * (level ? 0.5 : 0) + 0.06;
      solids.push({ x: pos.x + f.x * d, z: pos.z + f.z * d, r: 0.92, y0: top - 0.5, y1: top, wait: i * 0.055 });
    }
    this.effect('roots', { ...pos }, 420, solids);
  }

  private raiseStones() {
    const f = ahead(this.yaw);
    const { pos, land } = this;
    const solids: Solid[] = [];
    for (let d = 1.2, i = 0; d < 32 && solids.length < 16; d += 1.75, i++) {
      const side = i % 2 ? 0.28 : -0.28;
      const x = pos.x + f.x * d + f.z * side;
      const z = pos.z + f.z * d - f.x * side;
      const water = land.waterAt(x, z);
      if (water === DRY || water - land.heightAt(x, z) < 0.12) continue;
      solids.push({ x, z, r: 0.98, y0: water - 5, y1: water + 0.16, wait: 0.15 + solids.length * 0.16 });
    }
    if (solids.length) {
      this.effect('stones', { ...pos }, 420, solids);
      return;
    }
    const top = pos.y + 4.2;
    this.effect('stones', { ...pos }, 420, [{ x: pos.x, z: pos.z, r: 1.15, y0: pos.y - 2, y1: top }]);
    pos.y = top;
  }

  private regrow() {
    let n = 0;
    for (const i of this.items) if (i.taken && flatDist(i.at, this.pos) < 90) { i.taken = false; n++; }
    const r = rng(this.day * 31 + Math.floor(this.hour * 60));
    for (let tries = 0; n < 9 && tries < 80; tries++) {
      const a = r() * 6.283;
      const d = 3 + r() * 14;
      const x = this.pos.x + Math.sin(a) * d;
      const z = this.pos.z + Math.cos(a) * d;
      if (this.land.depthAt(x, z) > 0.1 || flatDist({ x, z }, TOWER) < 6) continue;
      this.items.push({ kind: MATERIALS[Math.floor(r() * 5)], at: v3(x, this.land.heightAt(x, z), z), taken: false });
      n++;
    }
  }

  // ---- Moving ---------------------------------------------------------------------------------

  /** Highest thing under foot at most `STEP_UP` above `y`. */
  floorAt(x: number, z: number, y: number): number {
    let best = this.land.heightAt(x, z);
    this.solids.near(x, z, (s) => {
      if (s.y1 <= y + STEP_UP && s.y1 > best && Math.hypot(s.x - x, s.z - z) < s.r) best = s.y1;
    });
    return best;
  }

  private bouncyUnder(): boolean {
    let hit = false;
    this.solids.near(this.pos.x, this.pos.z, (s) => {
      if (s.bouncy && Math.hypot(s.x - this.pos.x, s.z - this.pos.z) < s.r && Math.abs(this.pos.y - s.y1) < 0.25) hit = true;
    });
    return hit;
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
    this.passTime(dt);
    if (this.mode === 'ascend') this.ascendStep(dt);
    else if (this.mode === 'glide') this.glideStep(dt, input);
    else this.walkStep(dt, input);
    if (input.cast && !this.cast() && !this.ready.length) this.events.push({ kind: 'fizzle' });
    this.stepEffects(dt);
    this.lookAround();
    if (input.use) this.use();
  }

  private passTime(dt: number) {
    if (this.hour < LATEST) this.hour = Math.min(LATEST, this.hour + dt / HOUR_SECONDS);
    this.rain = Math.max(0, this.rain - dt);
    this.light = Math.max(0, this.light - dt);
  }

  private walkStep(dt: number, input: Input) {
    const { pos, vel, land } = this;
    const f = ahead(this.yaw);
    const push = Math.min(1, Math.hypot(input.x, input.y));
    const l = Math.hypot(input.x, input.y) || 1;
    const wade = clamp01(land.waterAt(pos.x, pos.z) - pos.y);
    const top = (input.run ? 7.3 : 4.3) * push * (1 - wade * 0.45) * (this.light > 0 ? 1.18 : 1);
    const wx = ((f.x * input.y - f.z * input.x) / l) * top;
    const wz = ((f.z * input.y + f.x * input.x) / l) * top;
    const grip = ease(this.grounded ? 11 : 2.2, dt);
    vel.x = mix(vel.x, wx, grip);
    vel.z = mix(vel.z, wz, grip);

    const gravity = GRAVITY * (this.light > 0 ? 0.3 : 1);
    if (input.jump) {
      if (this.grounded) {
        vel.y = this.light > 0 ? 7 : 5.9;
        this.grounded = false;
        this.events.push({ kind: 'jump' });
      } else if (this.unfurl()) return;
    }
    if (!this.grounded) vel.y = Math.max(vel.y - gravity * dt, this.light > 0 ? -5 : -15);

    const from = { ...pos };
    pos.x += vel.x * dt;
    pos.z += vel.z * dt;
    this.shove();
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
      const moved = Math.hypot(pos.x - from.x, pos.z - from.z);
      this.stride += moved;
      if (this.stride > (input.run ? 2 : 1.35)) {
        this.stride = 0;
        this.events.push({ kind: 'step', on: this.underfoot(), run: input.run });
      }
    } else {
      pos.y += vel.y * dt;
      if (pos.y <= floor && vel.y <= 0) this.touchDown(floor, -vel.y);
    }
    if (this.grounded && !this.bouncyUnder()) this.bounces = 0;
    this.escapeWater();
  }

  private passable(from: V3, to: V3): boolean {
    const a = this.floorAt(from.x, from.z, from.y);
    const b = this.floorAt(to.x, to.z, from.y);
    if (this.land.waterAt(to.x, to.z) - b > DEEP && b < a) return false;
    const run = Math.hypot(to.x - from.x, to.z - from.z);
    if (run < 0.0005 || b <= a) return true;
    return this.land.slopeAt(to.x, to.z) < 1.35 || b > this.land.heightAt(to.x, to.z) + 0.02;
  }

  private underfoot() {
    const { pos, land } = this;
    if (land.waterAt(pos.x, pos.z) > pos.y + 0.03) return 'water';
    if (pos.y > land.heightAt(pos.x, pos.z) + 0.06) return this.effects.some((e) => e.kind === 'roots' && flatDist(e.at, pos) < 34) ? 'wood' : 'stone';
    if (land.coverAt(pos.x, pos.z, 0) > 0.45) return 'snow';
    if (land.coverAt(pos.x, pos.z, 1) > 0.45) return 'sand';
    return land.slopeAt(pos.x, pos.z) > 0.75 ? 'stone' : 'moss';
  }

  private touchDown(floor: number, speed: number, glided = false) {
    const { pos, vel } = this;
    pos.y = floor;
    if (this.bouncyUnder() && !glided) {
      this.bounces = Math.min(3, this.bounces + 1);
      vel.y = [0, 14, 17.5, 21][this.bounces] * (this.light > 0 ? 0.62 : 1);
      this.grounded = false;
      this.events.push({ kind: 'bounce' });
      return;
    }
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

  /** Metres forward for each metre down. The glider improves with every moonstone. */
  get glideRatio() {
    return 8.2 + this.shards.size * 0.5;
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
    if (fromTower && this.shards.size === PLACES.length && (this.hour > 20 || this.hour < 5)) {
      this.mode = 'ascend';
      this.ascent = 0;
    }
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

    // Speed can be traded for a flatter glide, but never for height: he can only come down.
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
    pos.y += vel.y * dt;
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

  /** The one flight that goes up: straight at the moon, which hangs in the north. */
  private ascendStep(dt: number) {
    this.ascent += dt;
    const k = smooth(1.2, 9, this.ascent);
    this.speed = mix(this.speed, 15 + k * 22, ease(0.8, dt));
    this.path = mix(-0.14, 0.62, k);
    this.pitch += (this.path * 0.85 - this.pitch) * ease(0.8, dt);
    this.bank = mix(this.bank, Math.sin(this.ascent * 0.4) * 0.16, ease(2, dt));
    this.yaw += wrapAngle(-0.405 - this.yaw) * ease(0.5, dt);
    const f = ahead(this.yaw);
    this.vel = v3(f.x * Math.cos(this.path) * this.speed, Math.sin(this.path) * this.speed, f.z * Math.cos(this.path) * this.speed);
    this.pos.x += this.vel.x * dt;
    this.pos.y += this.vel.y * dt;
    this.pos.z += this.vel.z * dt;
    if (this.ascent > 34 && !this.ended) {
      this.ended = true;
      this.events.push({ kind: 'end' });
    }
  }

  // ---- What spells do over time ---------------------------------------------------------------

  /** The nearest moonstone still out there. */
  get nearestShard(): PlaceId | null {
    let best: PlaceId | null = null;
    for (const p of PLACES) if (!this.shards.has(p.id) && (!best || flatDist(p, this.pos) < flatDist(place(best), this.pos))) best = p.id;
    return best;
  }

  private stepEffects(dt: number) {
    let changed = false;
    for (const e of this.effects) {
      e.age += dt;
      for (const s of e.solids) if (s.wait) s.wait = Math.max(0, s.wait - dt);
      if (e.kind === 'lantern') {
        const goal = this.nearestShard;
        const to = goal ? this.spots[goal] : this.pos;
        const d = flatDist(to, this.pos) || 1;
        const lean = goal ? 1.5 : 0;
        const want = v3(
          this.pos.x + ((to.x - this.pos.x) / d) * lean + Math.sin(e.age * 1.1) * 0.35,
          this.pos.y + 1.45 + Math.sin(e.age * 1.7) * 0.14,
          this.pos.z + ((to.z - this.pos.z) / d) * lean + Math.cos(e.age * 0.9) * 0.35,
        );
        const k = ease(this.mode === 'glide' ? 9 : 2.6, dt);
        e.at = v3(mix(e.at.x, want.x, k), mix(e.at.y, want.y, k), mix(e.at.z, want.z, k));
      } else if (e.kind === 'spark') this.stepSpark(e, dt);
      else if (e.kind === 'hearth' && !this.open.has('ice') && flatDist(e.at, place('ice')) < 7 && e.age > 3) this.melt();
      if (e.age >= e.life) changed = true;
    }
    if (changed) {
      this.effects = this.effects.filter((e) => e.age < e.life);
      this.settleSolids();
    }
    if (!this.open.has('hollow')) {
      const p = place('hollow');
      if (this.effects.some((e) => e.kind === 'fog' && e.age > 1 && flatDist(e.at, p) < 45)) this.open.add('hollow');
    }
  }

  private melt() {
    this.open.add('ice');
    this.events.push({ kind: 'melt' });
  }

  private stepSpark(e: Effect, dt: number) {
    const v = e.vel!;
    v.y -= 5 * dt;
    e.at = v3(e.at.x + v.x * dt, e.at.y + v.y * dt, e.at.z + v.z * dt);
    LANTERN_SPOTS.forEach((l, i) => {
      if (this.lit[i]) return;
      const y = this.land.heightAt(l.x, l.z) + LANTERN_HEIGHT;
      if (dist3(e.at, v3(l.x, y, l.z)) > 1.5) return;
      this.lit[i] = true;
      e.age = e.life;
      const left = this.lit.filter((on) => !on).length;
      this.events.push({ kind: 'light', at: v3(l.x, y, l.z), left });
      if (!left) this.open.add('lanterns');
    });
    if (!this.open.has('ice') && dist3(e.at, this.spots.ice) < 2.4) {
      this.melt();
      e.age = e.life;
    }
    if (e.at.y < this.land.heightAt(e.at.x, e.at.z) + 0.1 && e.age < e.life) {
      e.kind = 'glow';
      e.at.y = this.land.heightAt(e.at.x, e.at.z) + 0.25;
      e.age = 0;
      e.life = 45;
    }
  }

  // ---- What is near ---------------------------------------------------------------------------

  shardReady(id: PlaceId) {
    return this.open.has(id) && !this.shards.has(id);
  }

  private lookAround() {
    const { pos } = this;
    for (const p of PLACES) {
      if (!this.seen.has(p.id) && flatDist(p, pos) < (p.id === 'hollow' ? 30 : 48) && this.mode === 'walk') {
        this.seen.add(p.id);
        this.events.push({ kind: 'found', place: p.id });
      }
      if (this.shardReady(p.id) && dist3(this.spots[p.id], { ...pos, y: pos.y + 0.8 }) < (p.id === 'font' ? 2.9 : 2)) {
        this.shards.add(p.id);
        this.events.push({ kind: 'shard', place: p.id, count: this.shards.size });
      }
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
      if (pos.y > roof - 0.6) return reach(ROOM.hatch.x, ROOM.hatch.z, roof, 1.5) < 9 ? { do: 'descend', text: 'Climb down' } : null;
      if (reach(ROOM.cauldron.x, ROOM.cauldron.z, FLOOR, 1.7) < 9) return { do: 'brew', text: 'Brew something' };
      if (reach(ROOM.ladder.x, ROOM.ladder.z, FLOOR, 1.5) < 9) return { do: 'climb', text: 'Climb to the roof' };
      if (reach(ROOM.bed.x, ROOM.bed.z + 0.3, FLOOR, 1.7) < 9)
        return { do: 'sleep', text: this.shards.size === PLACES.length && this.hour < 20 ? 'Wait for the moon' : 'Sleep until morning' };
    }
    let best: Item | null = null;
    let near = 2.3;
    for (const i of this.items) {
      if (i.taken) continue;
      const d = reach(i.at.x, i.at.z, i.at.y, 2.3);
      if (d < near) { near = d; best = i; }
    }
    if (best) return { do: 'pick', item: best, text: 'Gather' };
    const fire = this.effects.find((e) => e.kind === 'hearth');
    if (fire && reach(fire.at.x, fire.at.z, fire.at.y, 2.4) < 9) return { do: 'rest', text: 'Rest until morning' };
    return null;
  }

  private use() {
    const p = this.prompt;
    if (!p) return;
    if (p.do === 'pick') {
      p.item.taken = true;
      this.bag[p.item.kind]++;
      this.events.push({ kind: 'pick', item: p.item });
      this.prompt = null;
    } else if (p.do === 'climb') {
      this.pos = v3(ROOM.hatch.x + 0.6, roofOf(this.built), ROOM.hatch.z - 0.3);
      this.vel = v3();
      this.yaw = 0;
      this.pitch = -0.06;
      this.events.push({ kind: 'climb' });
    } else if (p.do === 'descend') {
      this.pos = v3(-1.1, FLOOR, 0.6);
      this.vel = v3();
      this.events.push({ kind: 'climb' });
    }
    // Brewing and sleeping need the page: it shows a book, or closes its eyes, and then calls in.
  }

  // ---- Keeping --------------------------------------------------------------------------------

  save(): Saved {
    return {
      day: this.day, hour: this.hour, bag: { ...this.bag }, spells: { ...this.spells }, known: [...this.known], chosen: this.chosen,
      shards: [...this.shards], built: this.built, seen: [...this.seen], lit: [...this.lit], open: [...this.open], best: this.best, ended: this.ended,
    };
  }

  /** Picks up at the tower, at the hour he left off. */
  load(s: Saved) {
    this.day = s.day;
    this.hour = s.hour;
    this.bag = { ...s.bag };
    this.spells = { ...s.spells };
    this.known = new Set(s.known);
    this.chosen = s.chosen;
    this.shards = new Set(s.shards);
    this.built = s.built;
    this.seen = new Set(s.seen);
    this.lit = [...s.lit];
    this.open = new Set(s.open);
    this.best = s.best;
    this.ended = s.ended;
    this.tower = towerSolids(this.built);
    this.sprout();
    this.settleSolids();
  }
}
