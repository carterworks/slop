import { beforeEach, describe, expect, test } from 'vitest';
import { flatDist, v3 } from '../src/core/math';
import { Game, NO_INPUT, type Input } from '../src/game/game';
import { FLOOR, LANTERN_HEIGHT, LANTERN_SPOTS, STUMP, roofOf } from '../src/game/sites';
import { MATERIALS, SPELLS, brewOf, type SpellId } from '../src/game/spells';
import { Forest } from '../src/world/forest';
import { Land } from '../src/world/land';
import { PASS_TRAIL, PLACES, SNOW_TRAIL, place, type PlaceId } from '../src/world/places';

const land = new Land();
const forest = new Forest(land);
let g: Game;

const run = (seconds: number, input: Partial<Input> = {}, each?: () => void) => {
  for (let i = 0; i < seconds * 60; i++) {
    g.step(1 / 60, { ...NO_INPUT, ...input });
    each?.();
  }
};
const tap = (input: Partial<Input>) => g.step(1 / 60, { ...NO_INPUT, ...input });
const put = (x: number, z: number, y = g.floorAt(x, z, 1000)) => {
  g.pos = v3(x, y, z);
  g.vel = v3();
  g.mode = 'walk';
  g.grounded = true;
};
const face = (x: number, z: number) => { g.yaw = Math.atan2(-(x - g.pos.x), -(z - g.pos.z)); };
const give = (id: SpellId, n = 3) => { g.spells[id] = n; g.known.add(id); g.chosen = id; };
const kinds = () => g.events.map((e) => e.kind);
/** Walks to a point, turning toward it, and reports whether it got there. */
const walkTo = (x: number, z: number, seconds = 30, near = 1.2) => {
  for (let i = 0; i < seconds * 60; i++) {
    if (flatDist(g.pos, { x, z }) < near) return true;
    face(x, z);
    g.step(1 / 60, { ...NO_INPUT, y: 1, run: true });
  }
  return false;
};
const launch = () => {
  put(0, -4.5, roofOf(g.built) + 0.04);
  g.yaw = 0;
  g.pitch = 0;
  run(0.12, { y: 1, run: true });
  tap({ y: 1, run: true, jump: true });
  run(0.6, { y: 1, run: true });
  tap({ jump: true });
};

beforeEach(() => { g = new Game(land, forest); });

describe('spellcraft', () => {
  test('every pair of different materials makes its own spell', () => {
    const made = new Set<SpellId>();
    for (const a of MATERIALS) for (const b of MATERIALS) if (a !== b) made.add(brewOf(a, b)!.id);
    expect(made.size).toBe(10);
    expect(SPELLS.length).toBe(10);
  });

  test('brewing spends both and gives three casts', () => {
    expect(g.brew('moss', 'feather')).toEqual({ spell: 'cap', fresh: true });
    expect(g.bag).toMatchObject({ moss: 1, feather: 1 });
    expect(g.spells.cap).toBe(3);
    expect(g.brew('dew', 'dew')).toBeNull();
  });

  test('a spell that cannot work here is not spent', () => {
    give('roots');
    launch();
    expect(g.cast('roots')).toBe(false);
    expect(g.spells.roots).toBe(3);
  });
});

describe('gliding', () => {
  test('from the roof it only ever comes down, and carries well past the crag', () => {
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

  test('a better glider and a taller tower go farther', () => {
    const fly = () => {
      const from = { x: 0, z: 0 };
      launch();
      g.pitch = 0.1;
      let far = 0;
      for (let i = 0; i < 60 * 90 && g.mode === 'glide'; i++) { g.step(1 / 60, NO_INPUT); far = flatDist(from, g.pos); }
      return far;
    };
    const first = fly();
    g = new Game(land, forest);
    for (const p of PLACES) g.shards.add(p.id);
    g.sleep('bed');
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
    g.shards.add('bog');
    g.sleep('bed');
    expect(g.day).toBe(2);
    expect(g.built).toBe(1);
    expect(g.items.map((i) => i.at.x).join()).not.toBe(before);
  });
});

describe('the valley', () => {
  test('each material grows somewhere a short hike from home', () => {
    for (const m of MATERIALS) {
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

describe('each moonstone can be won with its spell, and not by walking up to it', () => {
  const got = (id: PlaceId) => g.shards.has(id);

  test('gorge: roots across to the pillar', () => {
    const p = place('gorge');
    put(p.x - 18, p.z);
    face(p.x, p.z);
    g.pitch = 0;
    give('roots');
    expect(g.cast()).toBe(true);
    run(2.5);
    walkTo(p.x, p.z, 8, 0.6);
    expect(got('gorge')).toBe(true);
    expect(g.pos.y).toBeGreaterThan(45);
  });

  test('bog: stones out to the island', () => {
    const p = place('bog');
    for (let i = 0; i < 32 && !got('bog'); i++) {
      const a = (i / 32) * Math.PI * 2;
      const x = p.x + Math.sin(a) * 36;
      const z = p.z + Math.cos(a) * 36;
      if (land.depthAt(x, z) > 0.3) continue;
      put(x, z);
      face(p.x, p.z);
      give('stones');
      g.cast();
      run(3);
      walkTo(p.x, p.z, 10, 0.9);
    }
    expect(got('bog')).toBe(true);
    expect(kinds()).not.toContain('splash');
  });

  test('stump: bouncing up, or a ramp of roots', () => {
    const p = place('stump');
    const beside = () => { put(p.x + STUMP.r + 3.2, p.z); face(p.x, p.z); };
    beside();
    give('cap');
    g.cast();
    run(1);
    const cap = g.effects[0].at;
    put(cap.x, cap.z, cap.y + 0.42);
    tap({ jump: true });
    for (let i = 0; i < 60 * 14 && !got('stump'); i++) {
      const high = g.pos.y > land.heightAt(p.x, p.z) + STUMP.height - 0.1;
      if (high) face(p.x, p.z);
      g.step(1 / 60, { ...NO_INPUT, y: high ? 1 : 0 });
    }
    expect(got('stump')).toBe(true);

    g = new Game(land, forest);
    put(p.x + 22, p.z);
    face(p.x, p.z);
    g.pitch = 0.5;
    give('roots');
    g.cast();
    run(3);
    walkTo(p.x, p.z, 10, 0.8);
    expect(got('stump')).toBe(true);
  });

  test('lanterns: a spark for each', () => {
    const p = place('lanterns');
    put(p.x, p.z + 2);
    walkTo(p.x, p.z, 1);
    expect(got('lanterns')).toBe(false);
    give('kindle', 9);
    for (const l of LANTERN_SPOTS) {
      put(p.x + (l.x - p.x) * 0.3, p.z + (l.z - p.z) * 0.3);
      face(l.x, l.z);
      g.pitch = Math.atan2(land.heightAt(l.x, l.z) + LANTERN_HEIGHT - g.pos.y - 0.9, flatDist(g.pos, l));
      g.cast();
      run(1);
    }
    expect(g.lit).toEqual([true, true, true]);
    put(p.x + 1.2, p.z);
    run(0.1);
    expect(got('lanterns')).toBe(true);
  });

  test('hollow: lift the veil', () => {
    const p = place('hollow');
    put(p.x + 1.2, p.z);
    run(0.2);
    expect(got('hollow')).toBe(false);
    give('fog');
    g.cast();
    run(1.5);
    expect(got('hollow')).toBe(true);
  });

  test('barrow: thorns part when asked', () => {
    const p = place('barrow');
    put(p.x + 9, p.z);
    walkTo(p.x, p.z, 4);
    expect(got('barrow')).toBe(false);
    give('part');
    g.cast();
    walkTo(p.x, p.z, 4);
    expect(got('barrow')).toBe(true);
  });

  test('ice: a spark or a hearth', () => {
    const p = place('ice');
    for (const id of ['kindle', 'hearth'] as const) {
      g = new Game(land, forest);
      put(p.x + 4, p.z);
      face(p.x, p.z);
      give(id);
      g.cast();
      run(4);
      walkTo(p.x, p.z, 4);
      expect(got('ice'), id).toBe(true);
    }
  });

  test('font: rain over the desert', () => {
    const p = place('font');
    put(p.x + 6, p.z);
    walkTo(p.x, p.z, 3);
    expect(got('font')).toBe(false);
    give('rain');
    g.cast();
    walkTo(p.x, p.z, 3);
    expect(got('font')).toBe(true);
  });
});

test('with the moon whole, the last leap goes up', () => {
  for (const p of PLACES) g.shards.add(p.id);
  g.sleep('bed');
  g.waitForMoon();
  launch();
  expect(g.mode).toBe('ascend');
  run(36);
  expect(g.pos.y).toBeGreaterThan(400);
  expect(kinds()).toContain('end');
});

test('a saved game comes back the same', () => {
  g.brew('moss', 'ember');
  g.shards.add('ice');
  const other = new Game(land, forest);
  other.load(JSON.parse(JSON.stringify(g.save())));
  expect(other.save()).toEqual(g.save());
});
