import { describe, expect, test } from 'vitest';
import { flatDist, v3, type V3 } from '../src/core/math';
import { NO_INPUT } from '../src/game/game';
import { LANTERN_HEIGHT, LANTERN_SPOTS, STUMP, roofOf } from '../src/game/sites';
import type { Rune } from '../src/game/runes';
import { type TrialKind } from '../src/game/trials';
import { place, type PlaceId } from '../src/world/places';
import { aimAt, aimed, at, face, g, kinds, land, magic, put, run, tap, walkTo } from './kit';

describe('every sort of thing to try can be done', () => {
  /** Stands him in front of one. */
  const meet = (kind: TrialKind, back = 6.5) => {
    const t = g.trials.filter((q) => q.kind === kind).sort((a, b) => land.slopeAt(a.at.x, a.at.z) - land.slopeAt(b.at.x, b.at.z))[0];
    const a = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => i * 0.785).find((q) => {
      const p = { x: t.at.x + Math.sin(q) * back, z: t.at.z + Math.cos(q) * back };
      return land.depthAt(p.x, p.z) < 0.4 && t.props.every((o) => flatDist(o.at, p) > o.r + 0.8) && t.bodies.every((b) => flatDist(b.at, p) > b.r + 1);
    }) ?? 0;
    put(t.at.x + Math.sin(a) * back, t.at.z + Math.cos(a) * back);
    face(t.at.x, t.at.z);
    run(0.6);
    return t;
  };
  const mid = (b: { at: V3; h: number }) => v3(b.at.x, b.at.y + b.h / 2, b.at.z);
  const takes = (t: ReturnType<typeof meet>) => {
    expect(t.open).toBe(true);
    put(t.chest.x + 1.6, t.chest.z, t.chest.y);
    face(t.chest.x, t.chest.z);
    run(0.02);
    expect(g.prompt?.do).toBe('open');
    const was = g.haul.amber;
    tap({ use: true });
    expect(g.haul.amber).toBeGreaterThan(was);
  };

  for (const rune of ['push', 'pull'] as Rune[])
    test(`buried: ${rune}`, () => {
      const t = meet('buried');
      expect(t.open).toBe(false);
      for (let i = 0; i < 8 && !t.open; i++) { at(mid(t.bodies[0]), rune); run(1); }
      takes(t);
    });

  test('perch: a seed beside it, grown straight up', () => {
    const t = meet('perch', 5);
    const p = [...g.plants].sort((a, b) => flatDist(a.nodes[0].at, t.at) - flatDist(b.nodes[0].at, t.at))[0];
    expect(flatDist(p.nodes[0].at, t.at)).toBeLessThan(5);
    const root = p.nodes[0].at;
    put(root.x + (root.x - t.at.x) * 0.9, root.z + (root.z - t.at.z) * 0.9);
    // Leaning a little toward the pillar, it ends against the top of it.
    aimAt(root);
    const lean = Math.atan2(t.chest.y + 1.2 - root.y, flatDist(root, t.at) - 1.6);
    face(t.at.x, t.at.z);
    aimAt(root);
    expect(aimed('other', lean, 0, 'speed', 'speed', 'heavy')).toBe(true);
    run(2);
    walkTo(t.at.x, t.at.z, 12, 0.6);
    expect(g.pos.y).toBeGreaterThan(t.chest.y - 0.5);
  });

  test('perch: light, he is thrown up onto it', () => {
    const t = meet('perch', 5);
    const from = { ...g.pos };
    const done = [0.8, 0.95, 1.1, 1.2, 1.3, 1.4].map((a) => {
      put(from.x, from.z, from.y);
      g.calm();
      face(t.at.x, t.at.z);
      g.pitch = a;
      magic('self', 'push', 'light');
      run(5, { y: 1 }, () => { face(t.at.x, t.at.z); if (flatDist(g.pos, t.at) < 0.8) { g.vel.x *= 0.7; g.vel.z *= 0.7; } });
      return g.pos.y > t.chest.y - 0.5;
    }).filter(Boolean).length;
    expect(done).toBeGreaterThan(0);
  });

  test('perch: the pillar pulls him to its top', () => {
    const t = meet('perch', 5);
    at(v3(t.at.x + (g.pos.x - t.at.x) * 0.24, t.chest.y - 0.3, t.at.z + (g.pos.z - t.at.z) * 0.24), 'pull');
    run(2.5);
    expect(g.pos.y).toBeGreaterThan(t.chest.y - 0.5);
  });

  test('plate: a boulder thrown or rolled onto it', () => {
    const t = meet('plate');
    const plate = t.props.find((p) => p.kind === 'plate')!;
    const b = t.bodies[0];
    for (let i = 0; i < 60 && !t.open; i++) {
      const dx = b.at.x - plate.at.x;
      const dz = b.at.z - plate.at.z;
      const l = Math.hypot(dx, dz) || 1;
      put(b.at.x + (dx / l) * 4, b.at.z + (dz / l) * 4);
      at(mid(b), 'push');
      for (let k = 0; k < 90 && !t.open; k++) { tap({}); if (flatDist(b.at, plate.at) < 0.8 && Math.hypot(b.vel.x, b.vel.z) > 1) { b.vel.x *= 0.1; b.vel.z *= 0.1; } }
    }
    takes(t);
  });

  test('plate: his own weight will not do, until he is heavy', () => {
    const t = meet('plate');
    const plate = t.props.find((p) => p.kind === 'plate')!;
    put(plate.at.x, plate.at.z);
    run(1);
    expect(t.open).toBe(false);
    magic('self', 'heavy');
    run(0.2);
    takes(t);
  });

  test('heap: no stone will do until it is heavy', () => {
    const t = meet('heap');
    const plate = t.props.find((p) => p.kind === 'plate')!;
    const [a] = t.bodies;
    Object.assign(a.at, { x: plate.at.x, z: plate.at.z, y: plate.at.y });
    a.asleep = false;
    run(1);
    expect(plate.state).toBe(0);
    put(plate.at.x + (plate.at.x - t.at.x) * 1.6, plate.at.z + (plate.at.z - t.at.z) * 1.6);
    at(mid(a), 'heavy');
    run(0.5);
    takes(t);
  });


  test('orbit: slow one stone and the ring slows', () => {
    const t = meet('orbit', 7);
    const [b] = t.bodies;
    const spin = () => { const was = { ...b.at }; run(0.5); return flatDist(was, b.at); };
    const before = spin();
    expect(before).toBeGreaterThan(1);
    const edge = () => v3(t.at.x + (g.pos.x - t.at.x) * 0.44, t.at.y + 0.8, t.at.z + (g.pos.z - t.at.z) * 0.44);
    for (let i = 0; i < 6 && b.tempo === 1; i++) at(edge(), 'slow', 'slow');
    expect(spin()).toBeLessThan(before * 0.1);
    takes(t);
  });

  test('wisp: runs from him, but not once it is slow', () => {
    const t = meet('wisp', 8);
    const was = { ...t.chest };
    run(0.8, { y: 1, run: true });
    expect(flatDist(t.chest, was)).toBeGreaterThan(1);
    for (let i = 0; i < 12 && t.still <= 0; i++) at(t.chest, 'slow');
    walkTo(t.chest.x, t.chest.z, 5, 0.6);
    expect(t.taken).toBe(true);
  });

  test('wisp: comes when pulled', () => {
    const t = meet('wisp', 12);
    for (let i = 0; i < 8 && !t.taken; i++) at(t.chest, 'pull');
    expect(t.taken).toBe(true);
  });

  for (const kind of ['thorns', 'ice'] as TrialKind[])
    test(`${kind}: heat`, () => {
      const t = meet(kind);
      at(v3(t.at.x, t.at.y + 1, t.at.z), 'heat');
      run(3.5);
      takes(t);
    });

  test('thorns: cooled they are brittle, and a push shatters them', () => {
    const t = meet('thorns');
    const to = v3(t.at.x, t.at.y + 1, t.at.z);
    at(to, 'push');
    expect(t.props[0].gone).toBe(false);
    at(to, 'cool');
    at(to, 'push');
    run(0.2);
    takes(t);
  });

  test('braziers: one at a time', () => {
    const t = meet('braziers');
    for (const p of t.props.filter((q) => q.kind === 'brazier')) { put(p.at.x + 2.5, p.at.z); at(v3(p.at.x, p.at.y + 1, p.at.z), 'heat'); }
    takes(t);
  });


  test('sunken: pulled up the bank to him', () => {
    const t = g.trials.find((q) => q.kind === 'sunken')!;
    const b = t.bodies[0];
    let bank = v3();
    for (let d = 4; d < 30 && !bank.x; d++) for (let a = 0; a < 6.3 && !bank.x; a += 0.2) if (land.depthAt(t.at.x + Math.sin(a) * d, t.at.z + Math.cos(a) * d) < -0.2) bank = v3(t.at.x + Math.sin(a) * d, 0, t.at.z + Math.cos(a) * d);
    put(bank.x, bank.z);
    run(0.6);
    for (let i = 0; i < 5 && flatDist(b.at, g.pos) > 2.2; i++) { at(v3(b.at.x, Math.max(b.at.y + 0.4, land.waterAt(b.at.x, b.at.z)), b.at.z), 'pull', 'light'); run(3); }
    expect(flatDist(b.at, g.pos)).toBeLessThan(2.4);
    takes(t);
  });

  test('rings: flown through from the roof', () => {
    const done = g.trials.filter((t) => t.kind === 'rings').map((t) => {
      const l = Math.hypot(t.hoops[0].x, t.hoops[0].z);
      put((t.hoops[0].x / l) * 5.5, (t.hoops[0].z / l) * 5.5, roofOf(0) + 0.6);
      g.mode = 'glide';
      g.speed = 13;
      g.yaw = Math.atan2(-t.hoops[0].x, -t.hoops[0].z);
      for (let i = 0; i < 60 * 30 && g.mode === 'glide' && !t.taken; i++) {
        const h = t.hoops[t.next];
        if (h) { face(h.x, h.z); g.pitch = Math.atan2(h.y - 0.5 - g.pos.y, flatDist(g.pos, h)) + 0.1; }
        g.step(1 / 60, NO_INPUT);
      }
      return t.taken;
    });
    console.log(`rings flown: ${done.filter(Boolean).length} of ${done.length}`);
    expect(done.filter(Boolean).length).toBeGreaterThan(3);
  });
});

describe('each great place can be reached', () => {
  const got = (id: PlaceId) => g.found.has(id);

  test('hollow: walk in through the fog', () => {
    const p = place('hollow');
    put(p.x + 12, p.z);
    walkTo(p.x, p.z, 8, 0.8);
    expect(got('hollow')).toBe(true);
  });

  test('stump: pulled to its top', () => {
    const p = place('stump');
    put(p.x + 9, p.z);
    at(v3(p.x + 4.4, land.heightAt(p.x, p.z) + STUMP.height - 0.4, p.z), 'pull');
    run(2.5);
    walkTo(p.x, p.z, 8, 0.6);
    expect(got('stump')).toBe(true);
    expect(g.pos.y).toBeGreaterThan(land.heightAt(p.x, p.z) + STUMP.height - 0.2);
  });

  test('gorge: a seed at the edge, grown across', () => {
    const p = place('gorge');
    const s = [...g.plants].sort((a, b) => flatDist(a.nodes[0].at, p) - flatDist(b.nodes[0].at, p))[0].nodes[0].at;
    put(s.x + (s.x - p.x) * 0.2, s.z + (s.z - p.z) * 0.2);
    face(p.x, p.z);
    aimAt(s);
    const rise = Math.atan2(land.heightAt(p.x, p.z) + 0.6 - s.y, flatDist(s, p));
    expect(aimed('other', rise, 0, 'speed', 'speed', 'speed')).toBe(true);
    run(3);
    walkTo(p.x, p.z, 12, 0.6);
    expect(got('gorge')).toBe(true);
    expect(g.pos.y).toBeGreaterThan(45);
  });

  test('gorge: the far side pulls him over', () => {
    const p = place('gorge');
    put(p.x - 18, p.z);
    at(v3(p.x, land.heightAt(p.x, p.z) + 0.4, p.z), 'pull');
    run(3);
    walkTo(p.x, p.z, 4, 0.6);
    expect(got('gorge')).toBe(true);
  });

  test('bog: over floes', () => {
    const p = place('bog');
    const shores = Array.from({ length: 48 }, (_, i) => (i / 48) * 6.283).map((a) => { for (let d = 18; d < 60; d++) { const q = v3(p.x + Math.sin(a) * d, 0, p.z + Math.cos(a) * d); if (land.depthAt(q.x, q.z) < 0) return q; } return null; }).filter((q) => q !== null).sort((a, b) => flatDist(a, p) - flatDist(b, p));
    const [from] = shores;
    const l = flatDist(from, p);
    put(from.x, from.z);
    let floes = 0;
    for (let d = l - 2; d > 0; d -= 3.4) {
      const to = v3(p.x + ((from.x - p.x) / l) * d, 0, p.z + ((from.z - p.z) / l) * d);
      const water = land.waterAt(to.x, to.z);
      if (land.depthAt(to.x, to.z) > 0.3) { at(v3(to.x, water, to.z), 'cool'); floes++; }
      walkTo(to.x, to.z, 3, 0.5);
    }
    // The last floe stops a hop short of the shrine.
    for (let k = 0; k < 400 && flatDist(g.pos, p) > 0.8; k++) { face(p.x, p.z); tap({ y: 1, run: true, jump: k % 40 === 0 && g.grounded }); }
    console.log(`bog: ${l.toFixed(0)} m over ${floes} floes`);
    expect(kinds()).not.toContain('splash');
    expect(got('bog')).toBe(true);
  });

  test('bog: cold paws walk on it, and heavy ones along the bottom', () => {
    const p = place('bog');
    for (const rune of ['cool', 'heavy'] as Rune[]) {
      g.calm();
      put(p.x + 30, p.z);
      const spot = [...Array(48).keys()].map((i) => v3(p.x + Math.sin(i / 7.64) * 30, 0, p.z + Math.cos(i / 7.64) * 30)).sort((a, b) => land.depthAt(b.x, b.z) - land.depthAt(a.x, a.z))[0];
      expect(land.depthAt(spot.x, spot.z)).toBeGreaterThan(0.8);
      magic('self', rune);
      put(spot.x, spot.z, rune === 'cool' ? land.waterAt(spot.x, spot.z) : undefined);
      face(p.x, p.z);
      g.events = [];
      run(1, { y: 1 });
      const depth = land.waterAt(g.pos.x, g.pos.z) - g.pos.y;
      expect(kinds(), rune).not.toContain('splash');
      if (rune === 'cool') expect(Math.abs(depth)).toBeLessThan(0.1);
      else expect(depth).toBeGreaterThan(0.6);
    }
  });

  test('barrow, ice, lanterns: heat', () => {
    const b = place('barrow');
    put(b.x + 10, b.z);
    walkTo(b.x, b.z, 3);
    expect(got('barrow')).toBe(false);
    put(b.x + 10, b.z);
    at(v3(b.x + 4, g.pos.y + 1, b.z), 'heat');
    run(3);
    walkTo(b.x, b.z, 5);
    expect(got('barrow')).toBe(true);

    const p = place('ice');
    put(p.x + 6, p.z);
    at(v3(p.x, land.heightAt(p.x, p.z) + 1.5, p.z), 'heat');
    walkTo(p.x, p.z, 4);
    expect(got('ice')).toBe(true);

    const l = place('lanterns');
    for (const s of LANTERN_SPOTS) { put(l.x + (s.x - l.x) * 0.3, l.z + (s.z - l.z) * 0.3); at(v3(s.x, land.heightAt(s.x, s.z) + LANTERN_HEIGHT, s.z), 'heat'); }
    walkTo(l.x, l.z, 4);
    expect(got('lanterns')).toBe(true);
  });

  test('font: frozen, then thawed', () => {
    const p = place('font');
    const bowl = v3(p.x, land.heightAt(p.x, p.z) + 1.1, p.z);
    put(p.x + 6, p.z);
    at(bowl, 'heat');
    expect(g.marks.font.state).toBe(0);
    at(bowl, 'cool');
    at(bowl, 'heat');
    walkTo(p.x, p.z, 4);
    expect(got('font')).toBe(true);
  });
});
