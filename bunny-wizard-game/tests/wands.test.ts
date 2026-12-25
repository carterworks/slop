import { describe, expect, test } from 'vitest';
import { dist3, flatDist, v3, type V3 } from '../src/core/math';
import { makeBody, type Body } from '../src/game/bodies';
import { emptyBag } from '../src/game/craft';
import { within } from '../src/game/magic';
import { cut, seed, type Plant } from '../src/game/plants';
import { read, sum } from '../src/game/runes';
import { BOG } from '../src/world/places';
import { FLAT, aimAt, aimed, at, face, g, kinds, land, launch, magic, put, run, tap, walkTo } from './kit';

const UP = Math.PI / 2;
const mid = (b: Body): V3 => v3(b.at.x, b.at.y + b.h / 2, b.at.z);
const clear = () => {
  g.bodies = [];
  g.near = [];
  g.settleSolids();
  for (const p of g.plants) cut(g, p, 1);
  g.plants = [];
  for (const t of g.trials) if (flatDist(t.at, FLAT) < 30) for (const p of t.props) if (!p.gone) g.clearProp(p);
  put(FLAT.x, FLAT.z);
  g.yaw = 0;
};
const drop = (dx: number, dz: number, kind: Body['kind'] = 'boulder', r = 1) => {
  const x = FLAT.x + dx;
  const z = FLAT.z + dz;
  const b = makeBody(g.newId(), kind, v3(x, g.floorAt(x, z, 1000), z), r);
  g.bodies.push(b);
  run(0.5);
  return b;
};
/** Clears the yard and sets one loose thing down some way ahead of him. */
const alone = (kind: Body['kind'] = 'boulder', r = 1, ahead = 7) => { clear(); const b = drop(0, -ahead, kind, r); aimAt(mid(b)); return b; };
const sown = (ahead = 5): Plant => { clear(); const p = seed(g, FLAT.x, FLAT.z - ahead); g.plants.push(p); aimAt(p.nodes[0].at); return p; };
const tip = (p: Plant) => p.nodes[p.nodes.length - 1].at;

describe('wands', () => {
  test('a rune twice is twice as strong, and opposites undo each other', () => {
    expect(read(['heat', 'heat', 'light'])).toEqual({ force: 0, tempo: 0, warmth: 2, weight: -1 });
    expect(sum(['cool', 'heat', 'cool'])).toEqual(['cool']);
    expect(sum(['cool', 'heat', null])).toEqual([]);
  });

  test('a spell costs one charge, and one that finds nothing to do costs none', () => {
    const b = alone();
    magic('other', 'push');
    expect(g.wand!.charge).toBeLessThan(2.1);
    expect(b.vel.z).toBeLessThan(-5);
    magic('other', 'heat', 'cool');
    expect(kinds()).toContain('fizzle');
    expect(g.wand!.charge).toBe(3);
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

describe('the arrow', () => {
  test('forward, up, back, left and right, whatever the thing', () => {
    const ways: [string, number, number, (v: V3) => number][] = [['away', 0, 0, (v) => -v.z], ['up', UP, 0, (v) => v.y], ['back', Math.PI, 0, (v) => v.z], ['left', 0, UP, (v) => -v.x], ['right', 0, -UP, (v) => v.x]];
    for (const [name, tilt, swing, along] of ways) {
      const b = alone('boulder', 0.8);
      expect(aimed('other', tilt, swing, 'push'), name).toBe(true);
      expect(along(b.vel) / Math.hypot(b.vel.x, b.vel.y, b.vel.z), name).toBeGreaterThan(0.9);
    }
  });

  test('a quick click never brings it out, and while it is out the valley slows and his head keeps still', () => {
    clear();
    g.press('self');
    run(0.1);
    expect(g.arrow).toBeNull();
    expect(g.steer(1, 1)).toBe(false);
    run(0.2);
    expect(g.steer(0.4, 0.2)).toBe(true);
    const { hour } = g;
    run(1);
    const slowed = g.hour - hour;
    g.release();
    const after = g.hour;
    run(1);
    expect(slowed).toBeLessThan((g.hour - after) * 0.3);
  });
});

describe('stone', () => {
  test('pull brings a small thing to him, and brings him to a big one', () => {
    const small = alone('crate', 0.6, 9);
    magic('other', 'pull');
    run(2);
    expect(flatDist(small.at, g.pos)).toBeLessThan(4);
    expect(flatDist(g.pos, FLAT)).toBeLessThan(2);
    alone('boulder', 1.8, 10);
    magic('other', 'pull');
    run(2);
    expect(flatDist(g.pos, FLAT)).toBeGreaterThan(5);
  });

  test('pull aimed sideways fetches what lies that way', () => {
    const a = alone('boulder', 1.2, 8);
    const b = drop(8, -8, 'crate', 0.6);
    aimAt(mid(a));
    const was = flatDist(a.at, b.at);
    aimed('other', 0, -UP, 'pull');
    run(2);
    expect(flatDist(a.at, b.at)).toBeLessThan(was * 0.5);
  });

  test('light floats up, and heavy falls whichever way it is told', () => {
    const b = alone();
    const { y } = b.at;
    magic('other', 'light', 'light');
    run(4);
    expect(b.at.y).toBeGreaterThan(y + 3);
    const c = alone();
    aimed('other', UP, 0, 'heavy');
    run(1);
    expect(c.at.y).toBeGreaterThan(y + 5);
  });

  test('slowed, it keeps its motion; pushed then, it goes on with both', () => {
    const b = alone();
    magic('other', 'push', 'push', 'slow', 'slow');
    const was = { ...b.at };
    run(0.5);
    expect(dist3(b.at, was)).toBeLessThan(1);
    const kept = Math.hypot(b.vel.x, b.vel.y, b.vel.z);
    aimAt(mid(b));
    aimed('other', UP, 0, 'push');
    expect(b.vel.y).toBeGreaterThan(kept + 8);
  });

  test('hot stone cooled comes apart, and very hot stone slumps', () => {
    const b = alone();
    magic('other', 'heat');
    expect(b.temp).toBe(1);
    magic('other', 'cool');
    expect(g.bodies.length).toBe(5);
    expect(g.bodies.reduce((m, o) => m + o.mass, 0)).toBeCloseTo(b.mass, 3);
    const c = alone();
    const { h, r } = c;
    magic('other', 'heat', 'heat');
    expect(c.h).toBeLessThan(h * 0.5);
    expect(c.r).toBeGreaterThan(r * 1.4);
  });

  test('a crate burns away, and sets fire to its neighbour', () => {
    const a = alone('crate', 0.7);
    drop(1.5, -7, 'crate', 0.7);
    aimAt(mid(a));
    magic('other', 'heat');
    run(12);
    expect(g.bodies.length).toBe(0);
  });
});

describe('plants', () => {
  test('speed grows one the way the arrow points, and again from its tip', () => {
    const p = sown();
    aimed('other', UP, 0, 'speed');
    run(1.5);
    const root = p.nodes[0].at;
    expect(tip(p).y - root.y).toBeGreaterThan(7);
    aimAt(tip(p));
    expect(aimed('other', 0, 0, 'speed')).toBe(true);
    run(1.5);
    expect(root.z - tip(p).z).toBeGreaterThan(7);
    expect(tip(p).y - root.y).toBeGreaterThan(7);
  });

  test('he can walk up one that leans, and climb one that stands', () => {
    for (const tilt of [0.6, UP]) {
      const p = sown();
      aimed('other', tilt, 0, 'speed', 'speed');
      run(2);
      const top = tip(p);
      for (let i = 0; i < 900 && g.pos.y < top.y - 0.4; i++) { const n = p.nodes.find((o) => o.at.y > g.pos.y + 0.1) ?? p.nodes[p.nodes.length - 1]; face(n.at.x, n.at.z - 0.01); tap({ y: 1 }); }
      expect(g.pos.y, `tilt ${tilt}`).toBeGreaterThan(top.y - 0.5);
    }
  });

  test('heavy makes it a great deal thicker', () => {
    const p = sown();
    aimed('other', UP, 0, 'speed', 'heavy', 'heavy');
    run(1.5);
    expect(tip(p).y - p.nodes[0].at.y).toBeGreaterThan(7);
    expect(p.nodes[5].r).toBeGreaterThan(0.9);
  });

  test('a trunk can be climbed even when he meets it off its middle', () => {
    const p = sown();
    aimed('other', UP, 0, 'speed', 'heavy', 'heavy');
    run(1.5);
    put(FLAT.x + 0.45, FLAT.z);
    g.yaw = 0;
    run(5, { y: 1 }, () => { if (g.grounded && g.pos.y > tip(p).y) g.yaw += 0.3; });
    expect(g.pos.y).toBeGreaterThan(tip(p).y);
  });

  test('heat burns it from where it was lit, back to the seed, and with speed in a moment', () => {
    const last = (...slots: ('heat' | 'speed')[]) => {
      const p = sown();
      aimed('other', UP, 0, 'speed');
      run(1.5);
      aimAt(p.nodes[3].at);
      magic('other', ...slots);
      let t = 0;
      while (p.nodes.length > 1 && t < 20) { run(0.1); t += 0.1; }
      expect(p.nodes.length).toBe(1);
      return t;
    };
    const slow = last('heat');
    const quick = last('heat', 'speed');
    console.log(`burns in ${slow.toFixed(1)} s, or ${quick.toFixed(1)} s with speed`);
    expect(quick).toBeLessThan(slow / 3);
  });

  test('cold makes it brittle, so a push snaps it', () => {
    const p = sown();
    aimed('other', UP, 0, 'speed');
    run(1.5);
    const n = p.nodes.length;
    aimAt(p.nodes[4].at);
    expect(magic('other', 'push')).toBeUndefined();
    expect(p.nodes.length).toBe(n);
    magic('other', 'cool');
    magic('other', 'push');
    expect(p.nodes.length).toBeLessThan(8);
  });
});

describe('water and fog', () => {
  /** On the bog's shore, looking over deep water. */
  const shore = () => {
    clear();
    let best = { a: 0, d: 0, deep: 0 };
    for (let i = 0; i < 64; i++) for (let d = BOG.r * 0.6; d < BOG.r * 1.3; d += 2) {
      const a = i / 10;
      const p = (k: number): [number, number] => [BOG.x + Math.sin(a) * (d - k), BOG.z + Math.cos(a) * (d - k)];
      if (land.depthAt(...p(0)) > 0 || land.depthAt(...p(0)) < -0.5) continue;
      const deep = Math.min(...[8, 10, 12, 14].map((k) => land.depthAt(...p(k))));
      if (deep > best.deep) best = { a, d, deep };
    }
    const spot = (k: number) => { const x = BOG.x + Math.sin(best.a) * (best.d - k); const z = BOG.z + Math.cos(best.a) * (best.d - k); return v3(x, BOG.level, z); };
    put(spot(0).x, spot(0).z);
    return spot;
  };

  test('cool makes a floe that carries him; heat makes steam that lifts him', () => {
    const spot = shore();
    at(spot(8), 'cool');
    expect(g.bodies.filter((b) => b.kind === 'ice').length).toBe(2);
    const b = g.bodies[0];
    put(b.at.x, b.at.z, b.at.y + b.h);
    run(1);
    expect(kinds()).not.toContain('splash');
    g.bodies = [];
    run(0.5);
    put(spot(0).x, spot(0).z);
    at(spot(9), 'heat', 'heat');
    const s = spot(9);
    g.pos = v3(s.x, s.y + 1, s.z);
    g.grounded = false;
    let top = 0;
    run(3, {}, () => { top = Math.max(top, g.pos.y - s.y); });
    console.log(`steam lifts him ${top.toFixed(1)} m`);
    expect(top).toBeGreaterThan(10);
  });

  test('heavy parts it, and he walks the bed', () => {
    clear();
    // Out from the shrine's island, where the bog is deepest.
    put(BOG.x + 6, BOG.z);
    face(BOG.x + 20, BOG.z);
    at(v3(BOG.x + 11, BOG.level, BOG.z), 'heavy', 'heavy');
    const e = g.effects.find((q) => q.kind === 'trench')!;
    expect(within(e, v3(BOG.x + 14, 0, BOG.z))).not.toBeNull();
    walkTo(BOG.x + 13, BOG.z, 6, 0.6);
    const low = BOG.level - g.pos.y;
    console.log(`he stands ${low.toFixed(1)} m below the water`);
    expect(low).toBeGreaterThan(1.8);
    expect(kinds()).not.toContain('splash');
  });

  test('speed makes a current that carries things along', () => {
    const spot = shore();
    at(spot(8), 'cool');
    const [b] = g.bodies;
    const was = { ...b.at };
    at(spot(5), 'speed');
    run(2);
    expect(flatDist(b.at, was)).toBeGreaterThan(3);
  });

  test('fog cooled is rain, which grows seeds; twice is ice, and light keeps it hanging', () => {
    const p = sown(7);
    g.pitch = 0.3;
    magic('other', 'cool');
    run(2);
    expect(p.nodes.length).toBeGreaterThan(3);
    clear();
    g.pitch = 0;
    magic('other', 'cool', 'cool', 'light');
    run(1);
    const [b] = g.bodies;
    const { y } = b.at;
    expect(y - land.heightAt(b.at.x, b.at.z)).toBeGreaterThan(0.4);
    run(5);
    expect(Math.abs(b.at.y - y)).toBeLessThan(0.3);
    // It holds him, and he can hop onto it from the ground.
    for (let i = 0; i < 300 && !(g.grounded && flatDist(g.pos, b.at) < b.r && g.pos.y > b.at.y); i++) { face(b.at.x, b.at.z); tap({ y: 1, jump: g.grounded && flatDist(g.pos, b.at) < b.r + 1 }); }
    expect(g.pos.y).toBeGreaterThan(b.at.y);
  });
});

describe('himself', () => {
  test('push goes where he looks, or where the arrow points', () => {
    clear();
    g.pitch = 0.5;
    magic('self', 'push');
    expect(g.vel.z).toBeLessThan(-8);
    clear();
    g.pitch = 0;
    aimed('self', UP, 0, 'push');
    expect(g.vel.y).toBeGreaterThan(10);
  });

  test('a fall, slowed, becomes a leap', () => {
    put(0, -30);
    g.pos.y += 30;
    g.grounded = false;
    g.yaw = 0;
    g.pitch = 0.5;
    run(1);
    const fall = -g.vel.y;
    magic('self', 'slow', 'slow');
    const { y } = g.pos;
    run(1);
    expect(y - g.pos.y).toBeLessThan(2);
    magic('self', 'push');
    const leap = Math.hypot(g.vel.x, g.vel.y, g.vel.z);
    console.log(`fell at ${fall.toFixed(1)} m/s, left at ${leap.toFixed(1)} m/s`);
    expect(leap).toBeGreaterThan(fall + 8);
    expect(g.vel.y).toBeGreaterThan(8);
  });

  test('light jumps higher, heavy can be told to fall sideways, speed runs faster', () => {
    const hop = () => { let top = 0; const { y } = g.pos; tap({ jump: true }); run(3, {}, () => { top = Math.max(top, g.pos.y - y); }); return top; };
    clear();
    const plain = hop();
    magic('self', 'light');
    expect(hop()).toBeGreaterThan(plain * 2);
    clear();
    g.calm();
    aimed('self', 0, 0, 'heavy');
    run(0.8);
    expect(FLAT.z - g.pos.z).toBeGreaterThan(4);
    const dash = (...slots: 'speed'[]) => { clear(); g.calm(); if (slots.length) magic('self', ...slots); run(1, { y: 1 }); return FLAT.z - g.pos.z; };
    const walk = dash();
    expect(dash('speed')).toBeGreaterThan(walk * 1.6);
  });

  test('steam, wind and lightness all lengthen a glide', () => {
    launch();
    run(1);
    const sink = () => { const { y } = g.pos; run(1); return y - g.pos.y; };
    const plain = sink();
    magic('self', 'light');
    expect(sink()).toBeLessThan(plain);
    g.calm();
    const { speed } = g;
    g.pitch = 0;
    magic('other', 'speed');
    run(1);
    expect(g.speed).toBeGreaterThan(speed + 4);
  });
});

test('a better pair of boots jumps higher', () => {
  const hop = () => { put(14, 16); let top = 0; const y = g.pos.y; tap({ jump: true }); run(2, {}, () => { top = Math.max(top, g.pos.y - y); }); return top; };
  const plain = hop();
  g.gear.boots = 3;
  expect(hop()).toBeGreaterThan(plain * 2.5);
});
