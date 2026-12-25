import { describe, expect, test } from 'vitest';
import { CARVE, GEAR, GEARS, MATERIALS, WANDS, emptyBag } from '../src/game/craft';
import { flatDist } from '../src/core/math';
import { Game, LATEST, NO_INPUT } from '../src/game/game';
import { FLOOR } from '../src/game/sites';
import { PASS_TRAIL, PLACES, SNOW_TRAIL, place } from '../src/world/places';
import { anew, face, forest, g, kinds, land, launch, put, run, tap, walkTo } from './kit';

describe('gliding', () => {
  test('left to itself it only ever comes down, and carries well past the crag', () => {
    launch();
    expect(g.mode).toBe('glide');
    const start = { ...g.pos };
    let y = g.pos.y;
    let rose = false;
    for (let i = 0; i < 60 * 60 && g.mode === 'glide'; i++) {
      g.pitch = Math.sin(i / 40) * 0.8;
      g.step(1 / 60, NO_INPUT);
      if (g.mode === 'glide' && g.pos.y > y) rose = true;
      y = g.pos.y;
    }
    expect(rose).toBe(false);
    expect(flatDist(start, g.pos)).toBeGreaterThan(80);
  });

  test('a nervous second press does not fold the glider, and a later one does', () => {
    launch();
    tap({ jump: true });
    expect(g.mode).toBe('glide');
    run(1);
    tap({ jump: true });
    expect(g.mode).toBe('walk');
  });

  test('a better sail and a taller tower go farther', () => {
    const fly = () => {
      const from = { x: 0, z: 0 };
      launch();
      g.pitch = 0.1;
      let far = 0;
      for (let i = 0; i < 60 * 90 && g.mode === 'glide'; i++) { g.step(1 / 60, NO_INPUT); far = flatDist(from, g.pos); }
      return far;
    };
    const first = fly();
    anew();
    for (const p of PLACES) g.found.add(p.id);
    g.gear.sail = 3;
    g.sleep();
    const last = fly();
    console.log(`glide: ${first.toFixed(0)} m at first, ${last.toFixed(0)} m with everything`);
    expect(last).toBeGreaterThan(first + 80);
  });
});

describe('the tower', () => {
  test('he can walk out of the door and back in', () => {
    put(0, 1.5, FLOOR);
    expect(walkTo(0, 9, 6)).toBe(true);
    expect(walkTo(0, 1, 6)).toBe(true);
    expect(g.pos.y).toBeCloseTo(FLOOR, 1);
  });

  test('its walls hold everywhere but the door', () => {
    for (const a of [0.6, 1.5, 2.5, 3.6, 4.7, 5.6]) {
      put(0, 0.4, FLOOR);
      walkTo(Math.sin(a) * 9, Math.cos(a) * 9, 3);
      expect(flatDist(g.pos, { x: 0, z: 0 })).toBeLessThan(3.3);
    }
  });

  test('sleep brings morning, new things to gather and a taller tower', () => {
    const before = g.items.map((i) => i.at.x).join();
    g.found.add('bog');
    g.sleep();
    expect(g.day).toBe(2);
    expect(g.built).toBe(1);
    expect(g.items.map((i) => i.at.x).join()).not.toBe(before);
  });
});

describe('the valley', () => {
  test('each common material grows somewhere a short hike from home', () => {
    for (const m of ['moss', 'ember', 'dew', 'feather', 'slate']) {
      const near = g.items.filter((i) => i.kind === m && flatDist(i.at, { x: 0, z: 0 }) < 320);
      expect(near.length, m).toBeGreaterThan(8);
    }
  });

  test('both trails can be walked end to end', () => {
    for (const trail of [SNOW_TRAIL, PASS_TRAIL]) {
      put(trail[0][0], trail[0][1]);
      for (const [x, z] of trail) expect(walkTo(x, z, 40, 3), `${x},${z}`).toBe(true);
    }
  });

  test('no walk from a place back to the crag gets stuck for good', () => {
    for (const p of PLACES.filter((q) => !['bog', 'gorge', 'ice', 'font'].includes(q.id))) {
      put(p.x + 9, p.z + 9);
      let stuck = 0;
      for (let i = 0; i < 400 && flatDist(g.pos, { x: 0, z: 0 }) > 20; i++) {
        const was = flatDist(g.pos, { x: 0, z: 0 });
        face(0, 0);
        run(0.5, { y: 1, run: true });
        if (was - flatDist(g.pos, { x: 0, z: 0 }) < 0.5) {
          // Do as a player does: go round it.
          g.yaw += (stuck++ % 4 < 2 ? 1 : -1) * 1.3;
          run(0.9, { y: 1, run: true });
        }
      }
      expect(flatDist(g.pos, { x: 0, z: 0 }), p.id).toBeLessThan(21);
    }
  });

  test('he never ends up in deep water', () => {
    put(-300 + 30, 330);
    face(-300, 330);
    run(8, { y: 1, run: true });
    expect(land.waterAt(g.pos.x, g.pos.z) - g.pos.y).toBeLessThan(0.8);
    expect(flatDist(g.pos, place('bog'))).toBeGreaterThan(12);
  });
});

describe('a day out', () => {
  test('what he carries counts only once he is home', () => {
    put(40, 40);
    g.haul.moss = 4;
    const had = g.store.moss;
    run(0.1);
    expect(g.store.moss).toBe(had);
    put(0, 1, FLOOR);
    run(0.1);
    expect(g.store.moss).toBe(had + 4);
    expect(g.haul.moss).toBe(0);
  });

  test('caught out at midnight he loses it, and wakes at home', () => {
    put(140, 40);
    g.haul.amber = 7;
    g.hour = LATEST - 0.01;
    run(1);
    expect(kinds()).toContain('lost');
    expect(g.haul.amber + g.store.amber).toBe(0);
    expect(g.day).toBe(2);
    expect(flatDist(g.pos, { x: 0, z: 0 })).toBeLessThan(3);
  });

  test('tomorrow has other things to try in the same clearings, and solids do not pile up', () => {
    const was = g.trials.map((t) => t.kind).join();
    const count = () => { let n = 0; for (const t of g.trials) g.solids.near(t.at.x, t.at.z, () => n++); return n; };
    const before = count();
    for (let i = 0; i < 6; i++) g.sleep();
    expect(g.trials.map((t) => t.kind).join()).not.toBe(was);
    expect(Math.abs(count() - before)).toBeLessThan(before * 0.35);
  });

  test('everything can be made from what the valley gives', () => {
    const need = emptyBag();
    for (const c of [...WANDS.map((w) => w.cost), ...GEARS.flatMap((k) => GEAR[k] as readonly object[]), ...Object.values(CARVE)]) for (const m of MATERIALS) need[m] += (c as Record<string, number>)[m] ?? 0;
    const give = emptyBag();
    for (const i of g.items) give[i.kind]++;
    for (const t of g.trials) for (const m of MATERIALS) give[m] += t.loot[m] ?? 0;
    console.log('needed for everything:', JSON.stringify(need), '\nin the valley each day:', JSON.stringify(give));
    for (const m of MATERIALS) expect(give[m], m).toBeGreaterThan(need[m] * 0.5);
  });
});

test('from almost anywhere in the wood, three things to try are near', () => {
  const counts: number[] = [];
  for (let i = 0; i < 4000 && counts.length < 600; i++) {
    const a = i * 2.39996;
    const d = 40 + 460 * Math.sqrt((i % 997) / 997);
    const p = { x: Math.sin(a) * d, z: Math.cos(a) * d };
    if (land.slopeAt(p.x, p.z) > 0.6 || land.depthAt(p.x, p.z) > 0) continue;
    counts.push(g.trials.filter((t) => t.kind !== 'rings' && flatDist(t.at, p) < 90).length + PLACES.filter((q) => flatDist(q, p) < 160).length);
  }
  counts.sort((a, b) => a - b);
  const share = counts.filter((n) => n >= 3).length / counts.length;
  console.log(`${g.trials.length} trials; within a short walk: median ${counts[counts.length >> 1]}, worst tenth ${counts[Math.floor(counts.length / 10)]}, three or more from ${(share * 100).toFixed(0)}% of the valley`);
  expect(share).toBeGreaterThan(0.85);
});

test('a saved game comes back the same', () => {
  g.store.amber = 3;
  g.found.add('ice');
  g.gear.boots = 1;
  const other = new Game(land, forest);
  other.load(JSON.parse(JSON.stringify(g.save())));
  expect(other.save()).toEqual(g.save());
});
