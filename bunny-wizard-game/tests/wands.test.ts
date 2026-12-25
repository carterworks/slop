import { describe, expect, test } from 'vitest';
import { emptyBag } from '../src/game/craft';
import { v3 } from '../src/core/math';
import { RUNES, read, type Rune } from '../src/game/runes';
import { place } from '../src/world/places';
import { face, g, kinds, land, launch, magic, put, run, tap } from './kit';

describe('wands', () => {
  test('runes read as forces and shapes, and the same one twice is stronger', () => {
    expect(read(['push', 'self', 'push'])).toEqual({ self: true, field: false, echo: 0, forces: [['push', 2]] });
    expect(read([null, 'echo', 'field'])).toMatchObject({ self: false, field: true, echo: 1, forces: [] });
  });

  test('a wand runs dry and fills again', () => {
    const w = g.wand!;
    put(12, 12);
    for (let i = 0; i < 3; i++) { expect(g.cast()).toBe(true); }
    expect(g.cast()).toBe(false);
    run(3.5);
    expect(g.cast()).toBe(true);
    expect(w.charge).toBeLessThan(1);
  });

  test('two on the belt at first, three with a better belt, the rest on the rack', () => {
    g.store = { ...emptyBag(), slate: 9, feather: 9, moss: 9, dew: 9 };
    expect(g.craftWand(0)).toBe(true);
    expect(g.wands.length).toBe(3);
    expect(g.held.length).toBe(2);
    expect(g.craftGear('belt')).toBe(true);
    g.stow(g.wands[2]);
    expect(g.held.length).toBe(3);
  });

  test('a rune must be found and carved before it can be set', () => {
    g.store = { ...emptyBag(), feather: 9, amber: 9 };
    expect(g.carve('lift')).toBe(false);
    g.found.add('stump');
    g.setRune(g.wands[0], 1, 'lift');
    expect(g.wands[0].slots[1]).toBeNull();
    expect(g.carve('lift')).toBe(true);
    g.setRune(g.wands[0], 1, 'lift');
    expect(g.wands[0].slots[1]).toBe('lift');
  });

  test('no mixture of three runes breaks anything, on foot or in the air', () => {
    const three = RUNES.flatMap((a, i) => RUNES.slice(i).flatMap((b, j) => RUNES.slice(i + j).map((c) => [a, b, c] as Rune[])));
    for (const slots of three) {
      g.effects = [];
      put(12, 14);
      g.yaw = Math.PI * 0.6;
      g.pitch = -0.25;
      magic(...slots);
      run(1.4, { y: 1 });
      const { x, y, z } = g.pos;
      for (const v of [x, y, z, ...g.bodies.flatMap((b) => [b.at.x, b.at.y, b.at.z])]) expect(Number.isFinite(v), slots.join()).toBe(true);
      expect(y, slots.join()).toBeGreaterThan(land.heightAt(x, z) - 0.5);
    }
    console.log(`${three.length} mixtures cast`);
  });
});

describe('forces on himself', () => {
  const peak = (...slots: Rune[]) => {
    put(14, 16);
    g.yaw = Math.PI * 0.75;
    g.pitch = 1.2;
    const from = g.pos.y;
    let top = from;
    magic(...slots);
    run(3, {}, () => { top = Math.max(top, g.pos.y); });
    return top - from;
  };

  test('each way up is worth its slots', () => {
    const got = { push: peak('push', 'self'), twice: peak('push', 'push', 'self'), grow: peak('grow', 'self'), lift: peak('lift', 'self') };
    console.log('height gained:', Object.entries(got).map(([k, v]) => `${k} ${v.toFixed(1)} m`).join(', '));
    expect(got.push).toBeGreaterThan(3);
    expect(got.twice).toBeGreaterThan(got.push + 2);
    expect(got.grow).toBeGreaterThan(4);
    expect(got.lift).toBeGreaterThan(2);
  });

  test('boots jump higher', () => {
    const hop = () => { put(14, 16); let top = 0; const y = g.pos.y; tap({ jump: true }); run(2, {}, () => { top = Math.max(top, g.pos.y - y); }); return top; };
    const plain = hop();
    g.gear.boots = 3;
    expect(hop()).toBeGreaterThan(plain * 2.5);
  });

  test('pushing the glider makes it faster, and lifting it takes it up', () => {
    launch();
    run(1);
    const v = g.speed;
    magic('push', 'self');
    expect(g.speed).toBeGreaterThan(v + 6);
    g.pitch = 0;
    run(3);
    const y = g.pos.y;
    magic('lift', 'self');
    run(3);
    expect(g.pos.y).toBeGreaterThan(y);
  });

  test('chill himself and he walks on the bog', () => {
    const p = place('bog');
    let shore = v3();
    for (let i = 0; i < 64 && !shore.x; i++) {
      const [x, z] = [p.x + Math.sin(i / 10) * 60, p.z + Math.cos(i / 10) * 60];
      const [ax, az] = [p.x + Math.sin(i / 10) * 50, p.z + Math.cos(i / 10) * 50];
      if (land.depthAt(x, z) < 0 && land.depthAt(ax, az) > 0.8) shore = v3(x, 0, z);
    }
    put(shore.x, shore.z);
    face(p.x, p.z);
    magic('chill', 'self');
    let deepest = 0;
    run(3, { y: 1, run: true }, () => { deepest = Math.max(deepest, land.depthAt(g.pos.x, g.pos.z)); });
    expect(deepest).toBeGreaterThan(0.8);
    expect(kinds()).not.toContain('splash');
  });
});
