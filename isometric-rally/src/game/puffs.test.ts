import { describe, expect, it } from 'vitest';
import {
  PUFF_CADENCE,
  PUFF_CAP,
  PUFF_MAX_LIFE,
  PUFF_MIN_LIFE,
  TRAIL_DURATION,
  advanceTrail,
  anchorTrailPuff,
  armTrail,
  createPuffPool,
  createTrail,
  puffCentre,
  type Puff,
  type PuffProjector,
} from './puffs';

function runTrail(seconds: number, step = 1 / 60): number[] {
  const trail = createTrail();
  armTrail(trail);
  const times: number[] = [];
  for (let t = 0; t < seconds; t += step) {
    const due = advanceTrail(trail, step);
    for (let i = 0; i < due; i++) times.push(t + step);
  }
  return times;
}

describe('puff trail', () => {
  it('starts at once and then follows the spawn cadence', () => {
    const times = runTrail(TRAIL_DURATION + 0.5);
    expect(times).toHaveLength(3);
    expect(times[0]!).toBeLessThan(0.05);
    for (let i = 1; i < times.length; i++) {
      expect(times[i]! - times[i - 1]!).toBeCloseTo(PUFF_CADENCE, 1);
    }
  });

  it('stops when the trail duration is spent', () => {
    const trail = createTrail();
    armTrail(trail);
    expect(advanceTrail(trail, 0)).toBe(1);
    advanceTrail(trail, 3);
    expect(advanceTrail(trail, 1)).toBe(0);
  });

  it('re-arming keeps the cadence instead of restarting it', () => {
    const trail = createTrail();
    armTrail(trail);
    advanceTrail(trail, 0.1);
    armTrail(trail);
    expect(advanceTrail(trail, 0.05)).toBe(0);
    expect(advanceTrail(trail, 0.3)).toBe(1);
  });
});

describe('puff pool', () => {
  it('caps the live puffs by recycling the oldest', () => {
    const pool = createPuffPool();
    for (let i = 0; i < PUFF_CAP; i++) {
      const p = pool.take();
      p.active = true;
      p.life = 1;
      p.x = i;
    }
    expect(pool.live()).toBe(PUFF_CAP);
    const recycled = pool.take();
    recycled.active = true;
    recycled.life = 1;
    recycled.x = 99;
    expect(pool.live()).toBe(PUFF_CAP);
    expect(pool.all).toHaveLength(PUFF_CAP);
    expect(pool.all.filter((p) => p.x === 99)).toHaveLength(1);
  });

  it('reuses slots as puffs expire', () => {
    const pool = createPuffPool();
    const p = pool.take();
    p.active = true;
    p.life = 0.7;
    pool.advance(0.5);
    expect(pool.live()).toBe(1);
    pool.advance(0.3);
    expect(pool.live()).toBe(0);
    expect(pool.take()).toBe(p);
  });

  it('draws oldest first so the newest puff lands on top', () => {
    const pool = createPuffPool();
    const spawned: Puff[] = [];
    for (let i = 0; i < PUFF_CAP; i++) {
      const p = pool.take();
      p.active = true;
      p.life = 1;
      p.x = i;
      spawned.push(p);
    }
    expect(pool.order.map((p) => p.x)).toEqual(spawned.map((p) => p.x));

    pool.advance(1);
    const again = pool.take();
    again.active = true;
    again.life = 1;
    again.x = 99;
    expect(again).toBe(spawned[0]);
    expect(pool.order[pool.order.length - 1]).toBe(again);
    expect(pool.order.map((p) => p.x)).toEqual([...spawned.slice(1).map((p) => p.x), 99]);
  });

  it('lives between 0.6 and 0.9 s', () => {
    expect(PUFF_MIN_LIFE).toBeGreaterThanOrEqual(0.6);
    expect(PUFF_MAX_LIFE).toBeLessThanOrEqual(0.9);
    expect(PUFF_MIN_LIFE).toBeLessThan(PUFF_MAX_LIFE);
  });
});

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** About the aspect of a baked trail word (wide lettering, little vertical body). */
const PUFF_ASPECT = 0.32;
/** Measured world-to-screen scale at road speed in the default landscape framing. */
const PX_PER_M = 9.5;

/** A 2:1 dimetric projection, close to the game camera at the default zoom. */
function dimetric(cx: number, cy: number): PuffProjector {
  return (x, y, z, out) => {
    out.x = cx + (x - z) * 0.866 * PX_PER_M;
    out.y = cy + (x + z) * 0.5 * PX_PER_M - y * PX_PER_M;
  };
}

function puffRect(p: Puff, project: PuffProjector): Rect {
  const c = { x: 0, y: 0 };
  puffCentre(p, project, c);
  const t = p.age / p.life;
  const w = p.size * (1 + 0.2 * t);
  return { x: c.x - w / 2, y: c.y - (w * PUFF_ASPECT) / 2, w, h: w * PUFF_ASPECT };
}

function overlapFraction(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / Math.min(a.w * a.h, b.w * b.h);
}

describe('world-anchored trail puffs', () => {
  it('separates along the road instead of stacking at the bumper', () => {
    const project = dimetric(422, 300);
    const pool = createPuffPool();
    const trail = createTrail();
    armTrail(trail);
    const short = 390;
    const speed = 15;
    const dt = 1 / 60;
    let z = 0;
    for (let t = 0; t < 0.6; t += dt) {
      z += speed * dt;
      pool.advance(dt);
      const due = advanceTrail(trail, dt);
      for (let i = 0; i < due; i++) {
        const p = pool.take();
        p.active = true;
        p.word = 'VRRROOM!';
        p.variant = 0;
        p.age = 0;
        p.life = 0.8;
        p.size = short * 0.12;
        p.rot = 0;
        p.spin = 0;
        // Small upward screen drift, as the overlay keeps for smoke.
        p.driftX = 0;
        p.driftY = -short * 0.07;
        anchorTrailPuff(p, 0, 0, z - 2, 0, 0);
      }
    }

    const live = pool.all.filter((p) => p.active && p.age < p.life);
    expect(live.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < live.length; i++) {
      const frac = overlapFraction(puffRect(live[i - 1]!, project), puffRect(live[i]!, project));
      expect(frac, `puffs ${i - 1}/${i}`).toBeLessThan(0.2);
    }
  });

  it('keeps captions in screen space and off the projector', () => {
    const p = createPuffPool().take();
    p.active = true;
    p.age = 0.5;
    p.life = 1;
    p.x = 100;
    p.y = 50;
    p.driftX = 4;
    p.driftY = -10;
    const out = { x: 0, y: 0 };
    puffCentre(p, () => {
      throw new Error('a caption was re-projected');
    }, out);
    expect(out).toEqual({ x: 102, y: 45 });
  });
});
