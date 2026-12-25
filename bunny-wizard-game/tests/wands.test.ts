import { describe, expect, test } from 'vitest';
import { flatDist, v3, type V3 } from '../src/core/math';
import { makeBody, type Body } from '../src/game/bodies';
import { emptyBag } from '../src/game/craft';
import { read } from '../src/game/runes';
import { FLAT, aimAt, bolt, click, face, g, launch, magic, put, run, tap } from './kit';

const mid = (b: Body): V3 => v3(b.at.x, b.at.y + b.h / 2, b.at.z);
/** Clears the yard and sets one loose thing down some way ahead of him. */
const alone = (kind: Body['kind'] = 'boulder', r = 1, ahead = 7) => {
  g.bodies = [];
  for (const t of g.trials) if (flatDist(t.at, FLAT) < 30) for (const p of t.props) if (!p.gone) g.clearProp(p);
  put(FLAT.x, FLAT.z);
  return drop(0, -ahead, kind, r);
};
const drop = (dx: number, dz: number, kind: Body['kind'] = 'boulder', r = 1) => {
  const x = FLAT.x + dx;
  const z = FLAT.z + dz;
  const b = makeBody(g.newId(), kind, v3(x, g.floorAt(x, z, 1000), z), r);
  g.bodies.push(b);
  run(0.5);
  return b;
};

describe('wands', () => {
  test('touching runes work together, and a gap waits for the next click', () => {
    expect(read(['one', 'change', null])).toEqual([[['one', 1], ['change', 1]]]);
    expect(read(['one', null, 'change'])).toEqual([[['one', 1]], [['change', 1]]]);
    expect(read([null, 'rest', 'rest', null, null, 'many'])).toEqual([[['rest', 2]], [['many', 1]]]);
  });

  test('a spell is paid for once, however many clicks it takes', () => {
    put(12, 12);
    magic('self', 'rest', null, 'change');
    expect(g.wand!.charge).toBe(2);
    click();
    expect(g.wand!.charge).toBeLessThan(2.1);
    expect(g.wand!.at).toBe(0);
  });

  test('a spell that takes hold of nothing begins again', () => {
    g.bodies = [];
    put(12, 12);
    g.pitch = 1.3;
    magic('other', 'rest', null, 'change');
    expect(g.wand!.at).toBe(1);
    run(2);
    expect(g.wand!.at).toBe(0);
  });

  test('two on the belt at first, three with a better belt, the rest on the rack', () => {
    g.store = { ...emptyBag(), slate: 9, feather: 9, moss: 9, dew: 9 };
    expect(g.craftWand(0)).toBe(true);
    expect(g.held.length).toBe(2);
    expect(g.craftGear('belt')).toBe(true);
    g.stow(g.wands[2]);
    expect(g.held.length).toBe(3);
  });
});

describe('rest keeps motion, and change gives it back', () => {
  test('a stone stopped in the air goes on when the rest ends', () => {
    const b = alone();
    bolt(mid(b), 'change', null, 'rest');
    click();
    const at = { ...b.at };
    run(3);
    expect(b.at).toEqual(at);
    expect(Math.hypot(b.saved.x, b.saved.z)).toBeGreaterThan(3);
    b.held = 0.01;
    run(0.5);
    expect(flatDist(at, b.at)).toBeGreaterThan(1);
  });

  test('what was saved is added to the throw, whichever way he now points', () => {
    const b = alone('boulder', 1);
    bolt(mid(b), 'rest', null, 'change');
    g.pitch = 0.6;
    g.yaw = Math.PI / 2;
    const plain = (() => { click(); return Math.hypot(b.vel.x, b.vel.y, b.vel.z); })();
    expect(b.vel.x).toBeLessThan(-5);
    const c = alone('boulder', 1);
    bolt(mid(c), 'rest', null, 'change');
    c.saved = v3(0, -12, 0);
    click();
    const more = Math.hypot(c.vel.x, c.vel.y, c.vel.z);
    console.log(`thrown at ${plain.toFixed(1)} m/s from rest, ${more.toFixed(1)} m/s with a fall saved up`);
    expect(more).toBeGreaterThan(plain + 10);
  });

  test('his own fall becomes a leap', () => {
    put(0, -30);
    g.pos.y += 30;
    g.grounded = false;
    g.pitch = 0.5;
    g.yaw = 0;
    run(1);
    const fall = -g.vel.y;
    magic('self', 'rest', null, 'change');
    const at = { ...g.pos };
    run(1.5);
    expect(g.pos).toEqual(at);
    click();
    const leap = Math.hypot(g.vel.x, g.vel.y, g.vel.z);
    console.log(`fell at ${fall.toFixed(1)} m/s, left at ${leap.toFixed(1)} m/s`);
    expect(leap).toBeGreaterThan(fall + 8);
    expect(g.vel.y).toBeGreaterThan(8);
  });

  test('it works from the glider too, and jumping lets go early', () => {
    launch();
    run(1.5);
    magic('self', 'rest');
    const { y } = g.pos;
    run(1);
    expect(g.pos.y).toBe(y);
    tap({ jump: true });
    run(0.1);
    expect(Math.hypot(g.vel.x, g.vel.z)).toBeGreaterThan(6);
  });
});

describe('one joins, and many shares out', () => {
  test('what happens to one happens to the other', () => {
    const a = alone('boulder', 0.7);
    const b = drop(3, -7, 'boulder', 0.7);
    bolt(mid(a), 'one');
    expect(a.bond).toBeGreaterThan(0);
    expect(b.bond).toBe(a.bond);
    const apart = v3(b.at.x - a.at.x, 0, b.at.z - a.at.z);
    const from = { ...b.at };
    bolt(mid(a), 'change');
    run(1);
    expect(flatDist(from, b.at)).toBeGreaterThan(2);
    expect(Math.hypot(b.at.x - a.at.x - apart.x, b.at.z - a.at.z - apart.z)).toBeLessThan(0.7);
  });

  test('one thing at rest holds up the other', () => {
    const a = alone('boulder', 0.7);
    const b = drop(3, -7, 'boulder', 0.7);
    bolt(mid(a), 'one', 'rest');
    expect(b.held).toBeGreaterThan(5);
  });

  test('pieces weigh what the whole did, and come together again', () => {
    const a = alone('boulder', 1);
    bolt(mid(a), 'many');
    expect(g.bodies.length).toBe(5);
    expect(g.bodies.reduce((m, b) => m + b.mass, 0)).toBeCloseTo(a.mass, 3);
    run(0.5);
    bolt(mid(g.bodies[4]), 'one');
    expect(g.bodies.length).toBe(1);
    expect(g.bodies[0].r).toBeCloseTo(1, 3);
  });

  test('a thrown stone, divided and stopped, is a stair', () => {
    const a = alone('boulder', 1, 6);
    aimAt(mid(a));
    magic('other', 'rest', null, 'change', null, 'many', 'rest');
    run(0.4);
    g.pitch = 0.75;
    click();
    run(0.62);
    click();
    const steps = [...g.bodies].sort((p, q) => flatDist(p.at, g.pos) - flatDist(q.at, g.pos));
    expect(steps.length).toBe(5);
    expect(steps.every((b) => b.held > 5)).toBe(true);
    const tops = steps.map((b) => b.at.y + b.h - g.pos.y);
    console.log(`stair: steps at ${tops.map((y) => y.toFixed(1)).join(', ')} m`);
    expect(Math.max(...tops)).toBeGreaterThan(2);
    // He can hop from the ground to the first, and from each to the next.
    for (const [i, y] of tops.entries()) expect(y - (tops[i - 1] ?? 0)).toBeLessThan(1.4);
    for (const b of steps) {
      const on = () => g.grounded && flatDist(g.pos, b.at) < b.r && g.pos.y > b.at.y + b.h - 0.1;
      for (let i = 0; i < 400 && !on(); i++) {
        face(b.at.x, b.at.z);
        tap({ y: 1, jump: g.grounded && flatDist(g.pos, b.at) < b.r + 0.9 });
      }
      expect(on(), `step ${steps.indexOf(b) + 1}`).toBe(true);
    }
  });

  test('shared out, he is lighter, and his others cast as he does', () => {
    const top = (light: boolean) => {
      put(0, -30);
      g.spread = 0;
      if (light) magic('self', 'many');
      const { y } = g.pos;
      let most = 0;
      tap({ jump: true });
      run(3, {}, () => { most = Math.max(most, g.pos.y - y); });
      return most;
    };
    const plain = top(false);
    const light = top(true);
    console.log(`jump: ${plain.toFixed(1)} m whole, ${light.toFixed(1)} m shared out`);
    expect(light).toBeGreaterThan(plain * 1.8);
    expect(g.echoes.length).toBe(2);
    g.effects = [];
    magic('other', 'change');
    expect(g.effects.filter((e) => e.kind === 'bolt').length).toBe(3);
  });

  test('a thing that is one with him goes where he goes', () => {
    const a = alone('crate', 0.7, 4);
    aimAt(mid(a));
    magic('self', 'one');
    expect(g.tie?.to).toBe(a);
    const from = { ...a.at };
    run(1.5, { y: -1 });
    expect(flatDist(from, a.at)).toBeGreaterThan(3);
    magic('self', 'one');
    expect(g.tie).toBeNull();
  });
});

test('an area takes in everything round where it lands, himself too', () => {
  const a = alone('boulder', 0.6, 4);
  const b = drop(1.5, -3, 'crate', 0.6);
  const from = [a, b].map((o) => ({ ...o.at }));
  aimAt(v3(FLAT.x, g.pos.y, FLAT.z - 2.5));
  magic('area', 'change');
  run(0.15);
  expect(g.grounded).toBe(false);
  run(0.6);
  for (const [i, o] of [a, b].entries()) expect(flatDist(o.at, from[i])).toBeGreaterThan(2);
});

test('a better pair of boots jumps higher', () => {
  const hop = () => { put(14, 16); let top = 0; const y = g.pos.y; tap({ jump: true }); run(2, {}, () => { top = Math.max(top, g.pos.y - y); }); return top; };
  const plain = hop();
  g.gear.boots = 3;
  expect(hop()).toBeGreaterThan(plain * 2.5);
});
