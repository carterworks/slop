import { describe, expect, test } from 'vitest';
import { flatDist, v3 } from '../src/core/math';
import { Game } from '../src/game/game';
import { type Body } from '../src/game/bodies';
import type { Rune } from '../src/game/runes';
import { HIDDEN, PRIZE, makeTreasure } from '../src/game/treasures';
import { BOG, HOME_TRAIL } from '../src/world/places';
import { FLAT, aimAt, aimed, at, face, forest, g, kinds, land, launch, magic, put, run, walkTo } from './kit';

const HOME = { x: 0, z: 0 };
const mid = (b: Body) => v3(b.at.x, b.at.y + b.h / 2, b.at.z);
const held = (rune: Rune) => g.treasures.find((b) => b.treasure!.gives === rune);
/** A stone of the asked nature, alone on level ground some way ahead of him. */
const lone = (natures: Rune[], x = FLAT.x, z = FLAT.z - 7) => {
  g.bodies = [];
  g.treasures = [];
  g.near = [];
  for (const t of g.trials) for (const p of t.props) if (!p.gone && flatDist(t.at, { x, z }) < 40) g.clearProp(p);
  const b = makeTreasure(g, natures, null, v3(x, g.floorAt(x, z, 1000), z));
  g.treasures.push(b);
  g.bodies.push(b);
  put(FLAT.x, FLAT.z);
  g.yaw = 0;
  return b;
};

/** Walks somewhere and, as anybody would, goes round what stops him. */
const reach = (to: { x: number; z: number }, near: number, seconds = 40) => {
  for (let i = 0; i < seconds * 4 && flatDist(g.pos, to) > near; i++) {
    const was = flatDist(g.pos, to);
    face(to.x, to.z);
    run(0.25, { y: 1, run: true });
    if (was - flatDist(g.pos, to) > 0.4) continue;
    g.yaw += (i % 16 < 8 ? 1 : -1) * 1.5;
    run(0.8, { y: 1, run: true, jump: true });
  }
};

/** Plays as somebody would who knows two runes: walks to the stone, throws it on toward the path, and walks after it. */
const haul = (b: Body, minutes: number, undo?: Rune) => {
  const wand = g.wands[0];
  g.holding = 0;
  let casts = 0;
  const began = g.time;
  put(b.at.x + 3, b.at.z + 3);
  while (g.treasures.includes(b) && g.time - began < minutes * 60) {
    const away = (p: readonly number[]) => Math.hypot(p[0] - b.at.x, p[1] - b.at.z);
    const step = HOME_TRAIL.reduce((best, p, i) => (away(p) < away(HOME_TRAIL[best]) ? i : best), 0);
    const onto = HOME_TRAIL[away(HOME_TRAIL[step]) > 14 ? step : Math.max(0, step - 2)];
    // Every few throws from the same place, he tries another way.
    const way = Math.atan2(-(onto[0] - b.at.x), -(onto[1] - b.at.z)) + (casts % 5 === 4 ? 1 : 0);
    reach(b.at, 5);
    for (let i = 0; i < 60 * 8 && (wand.charge < 1 || Math.hypot(b.vel.x, b.vel.z) * b.tempo > 1.5); i++) run(1 / 60);
    const far = away(onto) > 32;
    wand.slots = far ? ['push', 'push', null] : ['push', null, null];
    if (undo && b.tempLeft < 5 && b.weighLeft < 5) { g.holding = 1; at(mid(b), undo); g.holding = 0; }
    aimAt(mid(b));
    g.press('other');
    if (g.aiming?.hit?.body !== b) { g.aiming = null; g.yaw += 2; run(0.7, { y: 1, run: true }); reach(b.at, 2.2, 6); continue; }
    run(0.25);
    g.steer(Math.atan2(Math.sin(way - g.yaw), Math.cos(way - g.yaw)), far ? 0.75 : 0.45);
    if (g.release()) casts++;
    run(1.2);
  }
  return { home: !g.treasures.includes(b), casts, seconds: Math.round(g.time - began), left: Math.round(flatDist(b.at, HOME)) };
};

describe('treasures', () => {
  test('three wait each morning, apart from one another, and he starts with two runes', () => {
    expect([...g.runes]).toEqual(['push', 'pull']);
    expect(g.treasures.map((b) => b.treasure!.gives)).toEqual(HIDDEN.slice(0, 3));
    for (const b of g.treasures) {
      expect(flatDist(b.at, HOME)).toBeGreaterThan(120);
      expect(flatDist(b.at, HOME)).toBeLessThan(205);
      for (const o of g.treasures) if (o !== b) expect(flatDist(o.at, b.at)).toBeGreaterThan(90);
    }
  });

  test('a rune he has not found will not go in a wand', () => {
    const w = g.wands[0];
    g.setRune(w, 1, 'heat');
    expect(w.slots[1]).toBe(null);
    g.setRune(w, 1, 'pull');
    expect(w.slots[1]).toBe('pull');
  });

  test('in the yard it gives up its rune, and another takes its place by morning', () => {
    const b = held('light')!;
    b.at = v3(5, land.heightAt(5, 6) + 1, 6);
    run(0.2);
    expect(g.runes.has('light')).toBe(true);
    expect(kinds()).toContain('home');
    expect(g.bodies).not.toContain(b);
    expect(g.treasures.length).toBe(2);
    g.sleep();
    expect(g.treasures.map((q) => q.treasure!.gives)).toContain('cool');
  });

  test('left out overnight it stays where it was, and one that sank is washed up', () => {
    const [a, b] = g.treasures;
    a.at = v3(FLAT.x, land.heightAt(FLAT.x, FLAT.z), FLAT.z);
    b.at = v3(BOG.x + 32, BOG.level - 2, BOG.z);
    g.sleep();
    expect(flatDist(a.at, FLAT)).toBeLessThan(0.1);
    expect(land.depthAt(b.at.x, b.at.z)).toBeLessThan(0.3);
    const other = new Game(land, forest);
    other.load(JSON.parse(JSON.stringify(g.save())));
    expect(other.save()).toEqual(g.save());
  });

  test('once every rune is known they hold rarer things, and are under two spells', () => {
    for (const r of HIDDEN) g.runes.add(r);
    g.treasures = [];
    g.sleep();
    expect(g.treasures.length).toBe(3);
    const [b] = g.treasures;
    expect(b.treasure!.natures.length).toBe(2);
    b.at = v3(5, land.heightAt(5, 6) + 1, 6);
    run(0.2);
    expect(g.store.amber).toBe(PRIZE.amber);
  });
});

describe('each is under its own spell', () => {
  test('light drifts at a height, and a push carries it far', () => {
    const b = lone(['light']);
    run(4);
    expect(b.at.y - land.heightAt(b.at.x, b.at.z)).toBeGreaterThan(0.6);
    aimAt(mid(b));
    const was = { ...b.at };
    magic('other', 'push');
    run(3);
    expect(flatDist(b.at, was)).toBeGreaterThan(14);
  });

  test('hot sets things alight and skips over water', () => {
    const b = lone(['heat'], BOG.x + 26, BOG.z);
    b.at.y = BOG.level + 1;
    b.vel = v3(6, 0, 0);
    put(BOG.x + 60, BOG.z);
    let high = 0;
    run(0.1);
    run(1.6, {}, () => { high = Math.max(high, b.at.y); });
    expect(high).toBeGreaterThan(BOG.level + 1.2);
    expect(kinds()).toContain('steam');
  });

  test('cool freezes the water it comes to, and goes over', () => {
    const b = lone(['cool'], BOG.x + 30, BOG.z);
    b.at.y = BOG.level + 0.5;
    b.vel = v3(-6, 0, 0);
    put(BOG.x + 60, BOG.z);
    run(1.5);
    expect(b.at.y).toBeGreaterThan(BOG.level - 0.2);
    expect(g.bodies.some((o) => o.kind === 'ice')).toBe(true);
  });

  test('slow keeps its motion, so pushes add up, and he can ride it', () => {
    const b = lone(['slow']);
    aimAt(mid(b));
    magic('other', 'push');
    const one = Math.hypot(b.vel.x, b.vel.z);
    run(0.5);
    aimAt(mid(b));
    magic('other', 'push');
    expect(Math.hypot(b.vel.x, b.vel.z)).toBeGreaterThan(one * 1.6);
    expect(b.tempo).toBeCloseTo(0.2);
    put(b.at.x, b.at.z, b.at.y + b.h);
    run(1);
    expect(flatDist(g.pos, b.at)).toBeLessThan(b.r + 0.4);
  });

  test('speed will not keep still, and heavy hardly moves until it is made light', () => {
    const b = lone(['speed']);
    const was = { ...b.at };
    run(6);
    expect(flatDist(b.at, was)).toBeGreaterThan(1);
    const far = (natures: Rune[], ...spell: Rune[]) => {
      const q = lone(natures);
      if (spell.length) { aimAt(mid(q)); magic('other', ...spell); }
      aimAt(mid(q));
      magic('other', 'push');
      const from = { ...q.at };
      run(1.2);
      return flatDist(from, q.at);
    };
    expect(far(['heavy'])).toBeLessThan(far([]));
    expect(far(['heavy'], 'light')).toBeGreaterThan(far(['heavy']) * 1.2);
  });

  test('its nature comes back when a spell on it wears off', () => {
    const b = lone(['heat']);
    at(mid(b), 'cool');
    expect(b.temp).toBe(0);
    run(17);
    expect(b.temp).toBe(1);
  });
});

describe('the way home', () => {
  test('a round stone left anywhere on the path stays there', () => {
    for (const [x, z] of HOME_TRAIL.slice(2, -1)) {
      const b = lone([], x, z);
      put(x + 4, z + 4);
      run(2);
      expect(flatDist(b.at, { x, z }), `${Math.round(Math.hypot(x, z))} m out`).toBeLessThan(1.5);
    }
  });

  test('he can walk up it', () => {
    const [x, z] = HOME_TRAIL[24];
    put(x, z);
    for (const [px, pz] of [...HOME_TRAIL].reverse()) expect(walkTo(px, pz, 20, 2.5)).toBe(true);
  });

  // The later ones ask for a rune that an earlier one gave.
  const UNDO: Partial<Record<Rune, Rune>> = { cool: 'heat', heavy: 'light' };
  // Hot and restless stones want more wit than this player has.
  for (const rune of ['light', 'slow', 'cool', 'heavy'] as Rune[])
    test(`${rune}: hauled home within a day by push and ${UNDO[rune] ?? 'nothing else'}`, () => {
      const b = held(rune) ?? makeTreasure(g, [rune], rune, g.treasures[0].at);
      if (!g.treasures.includes(b)) { g.treasures.push(b); g.bodies.push(b); }
      const r = haul(b, 14, UNDO[rune]);
      console.log(rune, JSON.stringify(r));
      expect(r.home).toBe(true);
      expect(g.runes.has(rune)).toBe(true);
    }, 60000);
});

describe('no flying home', () => {
  test('one throw for each landing, whether by push or by falling upward', () => {
    launch();
    expect(g.mode).toBe('glide');
    g.pitch = 0.6;
    magic('self', 'push');
    expect(kinds()).not.toContain('fizzle');
    run(0.5);
    magic('self', 'push');
    expect(kinds()).toContain('fizzle');
    expect(aimed('self', Math.PI / 2, 0, 'heavy')).toBe(false);
    put(20, 20);
    run(0.2);
    expect((magic('self', 'push'), g.grounded)).toBe(false);
  });

  test('warm air gives out above the trees', () => {
    launch();
    g.pos.y = land.heightAt(g.pos.x, g.pos.z) + 60;
    const from = g.pos.y;
    magic('other', 'heat', 'heat');
    run(2);
    expect(g.pos.y).toBeLessThan(from);
  });

  test('a chest behind bars opens to whoever gets in beside it', () => {
    const t = g.trials.find((q) => q.kind === 'plate')!;
    put(t.at.x + 0.3, t.at.z, t.at.y);
    run(0.1);
    expect(t.open).toBe(true);
  });
});
