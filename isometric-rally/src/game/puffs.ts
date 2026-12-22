/**
 * Exhaust puffs for the two trail words. Pure state so the cadence, pool cap and
 * lifetime are testable without a canvas; the overlay owns sprite look and drawing.
 */
export type TrailWord = 'VRRROOM!' | 'SKREEE!';

export const PUFF_CAP = 4;
export const PUFF_CADENCE = 0.4;
export const PUFF_MIN_LIFE = 0.7;
export const PUFF_MAX_LIFE = 0.9;
export const TRAIL_DURATION = 1.0;

export interface ProjectedPoint {
  x: number;
  y: number;
}

/** World metres to overlay CSS px. Called for each live trail puff every frame. */
export type PuffProjector = (x: number, y: number, z: number, out: ProjectedPoint) => void;

export interface Puff {
  word: TrailWord;
  variant: 0 | 1;
  active: boolean;
  age: number;
  /** Seconds alive before it is fully gone. */
  life: number;
  /** Sprite centre in overlay CSS px; captions only (trail puffs re-project). */
  x: number;
  y: number;
  /** Sprite width in CSS px at spawn. */
  size: number;
  rot: number;
  spin: number;
  /** CSS px/s; `age` integrates the drift, so no per-frame maths allocation. */
  driftX: number;
  driftY: number;
  /** Trail puffs pin to a world spawn point (the rear bumper); captions do not. */
  anchored: boolean;
  wx: number;
  wy: number;
  wz: number;
  /** Screen-space offset from the world anchor, CSS px: keeps the word off the car. */
  offX: number;
  offY: number;
  /** Spawn counter, not slot index: the draw order follows it so the newest puff is on top. */
  seq: number;
}

export interface PuffPool {
  readonly all: readonly Puff[];
  /** `all` sorted by spawn sequence, oldest first: the order puffs should be drawn in. */
  readonly order: readonly Puff[];
  /** An inactive slot, or the oldest live one when the pool is full. */
  take(): Puff;
  advance(dt: number): void;
  live(): number;
}

export function createPuffPool(cap = PUFF_CAP): PuffPool {
  const all: Puff[] = [];
  for (let i = 0; i < cap; i++) {
    all.push({
      word: 'VRRROOM!',
      variant: 0,
      active: false,
      age: 0,
      life: 0,
      x: 0,
      y: 0,
      size: 0,
      rot: 0,
      spin: 0,
      driftX: 0,
      driftY: 0,
      anchored: false,
      wx: 0,
      wy: 0,
      wz: 0,
      offX: 0,
      offY: 0,
      seq: 0,
    });
  }
  // Draw order, kept as one preallocated array so the overlay can walk age order without
  // sorting or allocating per frame.
  const order: Puff[] = all.slice();
  let nextSeq = 0;
  return {
    all,
    order,
    take() {
      let slot = all[0]!;
      let found = false;
      for (const p of all) {
        if (!p.active) {
          slot = p;
          found = true;
          break;
        }
      }
      if (!found) {
        for (const p of all) {
          if (p.life > 0 && p.age / p.life > slot.age / slot.life) slot = p;
        }
      }
      slot.age = 0;
      slot.seq = nextSeq++;
      const at = order.indexOf(slot);
      for (let i = at; i < cap - 1; i++) order[i] = order[i + 1]!;
      order[cap - 1] = slot;
      return slot;
    },
    advance(dt) {
      for (const p of all) {
        if (!p.active) continue;
        p.age += dt;
        if (p.age >= p.life) p.active = false;
      }
    },
    live() {
      let n = 0;
      for (const p of all) if (p.active && p.age < p.life) n++;
      return n;
    },
  };
}

/** Pins a trail puff to its world spawn point and its screen-space clearance at spawn. */
export function anchorTrailPuff(
  p: Puff,
  x: number,
  y: number,
  z: number,
  offX: number,
  offY: number,
): void {
  p.anchored = true;
  p.wx = x;
  p.wy = y;
  p.wz = z;
  p.offX = offX;
  p.offY = offY;
}

/**
 * Drawn centre of a puff, CSS px. Trail puffs re-project their world anchor every frame
 * (so they stay on the road while the camera pans) and then add the spawn bias and the
 * screen-space drift. Captions were placed in screen space and never touch the projector.
 */
export function puffCentre(p: Puff, project: PuffProjector, out: ProjectedPoint): void {
  if (p.anchored) project(p.wx, p.wy, p.wz, out);
  else {
    out.x = p.x;
    out.y = p.y;
  }
  out.x += p.offX + p.driftX * p.age;
  out.y += p.offY + p.driftY * p.age;
}

/** Seconds of trail left and time until the next puff. */
export interface Trail {
  left: number;
  wait: number;
}

export function createTrail(): Trail {
  return { left: 0, wait: 0 };
}

export function armTrail(trail: Trail, duration = TRAIL_DURATION): void {
  if (trail.left <= 0) trail.wait = 0;
  trail.left = duration;
}

/** Returns how many puffs the trail wants this frame. */
export function advanceTrail(trail: Trail, dt: number, cadence = PUFF_CADENCE): number {
  if (trail.left <= 0) return 0;
  trail.left = Math.max(0, trail.left - dt);
  trail.wait -= dt;
  let due = 0;
  while (trail.wait <= 0 && trail.left > 0) {
    due++;
    trail.wait += cadence;
    if (due >= PUFF_CAP) break;
  }
  return due;
}
