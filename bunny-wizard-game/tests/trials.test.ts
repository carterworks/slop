import { describe, expect, test } from 'vitest';
import { flatDist, v3, type V3 } from '../src/core/math';
import { NO_INPUT } from '../src/game/game';
import { LANTERN_HEIGHT, LANTERN_SPOTS, STUMP, roofOf } from '../src/game/sites';
import type { Rune } from '../src/game/runes';
import { type TrialKind } from '../src/game/trials';
import { place, type PlaceId } from '../src/world/places';
import { aimAt, bolt, click, face, g, kinds, land, magic, put, run, tap, walkTo } from './kit';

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

  for (const rune of ['change', 'many'] as Rune[])
    test(`buried: ${rune}`, () => {
      const t = meet('buried');
      expect(t.open).toBe(false);
      for (let i = 0; i < 8 && !t.open; i++) { bolt(mid(t.bodies[0]), rune); run(1); }
      takes(t);
    });

  test('perch: one with the rock, he climbs it', () => {
    const t = meet('perch', 5);
    aimAt(v3(t.at.x, t.at.y + 1.5, t.at.z));
    magic('self', 'one', 'one');
    expect(g.cling).toBeGreaterThan(5);
    walkTo(t.at.x, t.at.z, 10, 0.6);
    expect(g.pos.y).toBeGreaterThan(t.chest.y - 0.5);
  });

  test('perch: thrown up, stopped, and thrown again', () => {
    const t = meet('perch', 5);
    const from = { ...g.pos };
    const done = [0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.3].flatMap((a) => [0.3, 0.45, 0.6].map((up) => {
      put(from.x, from.z, from.y);
      face(t.at.x, t.at.z);
      g.pitch = 1.45;
      magic('self', 'change', null, 'rest', null, 'change');
      run(up);
      click();
      face(t.at.x, t.at.z);
      g.pitch = a;
      click();
      run(4, {}, () => { if (!g.grounded && flatDist(g.pos, t.at) < 1) { g.vel.x *= 0.7; g.vel.z *= 0.7; } });
      return g.pos.y > t.chest.y - 0.5;
    })).filter(Boolean).length;
    expect(done).toBeGreaterThan(0);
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
      bolt(mid(b), 'change');
      // Stopped above the plate, it drops when it has forgotten where it was going.
      for (let k = 0; k < 90 && !t.open; k++) { tap({}); if (flatDist(b.at, plate.at) < 0.8 && Math.hypot(b.vel.x, b.vel.z) > 1) { b.vel.x *= 0.1; b.vel.z *= 0.1; } }
    }
    takes(t);
  });

  test('plate: his own weight will not do', () => {
    const t = meet('plate');
    const plate = t.props.find((p) => p.kind === 'plate')!;
    put(plate.at.x, plate.at.z);
    run(1);
    expect(plate.state).toBe(1);
    expect(t.open).toBe(false);
  });

  test('heap: no stone is heavy enough until three are one', () => {
    const t = meet('heap');
    const plate = t.props.find((p) => p.kind === 'plate')!;
    const [a] = t.bodies;
    Object.assign(a.at, { x: plate.at.x, z: plate.at.z, y: plate.at.y });
    a.asleep = false;
    run(1);
    expect(plate.state).toBe(0);
    put(plate.at.x + (plate.at.x - t.at.x) * 1.6, plate.at.z + (plate.at.z - t.at.z) * 1.6);
    bolt(mid(a), 'one', 'one');
    run(0.5);
    takes(t);
  });

  test('trio: three plates want three of him', () => {
    const t = meet('trio');
    const p = t.props.filter((q) => q.kind === 'plate')[1];
    put(p.at.x, p.at.z);
    face(t.at.x, t.at.z);
    run(0.5);
    expect(t.open).toBe(false);
    magic('self', 'many');
    run(0.3);
    takes(t);
  });

  test('orbit: the ring stops when one stone rests', () => {
    const t = meet('orbit', 7);
    const [b] = t.bodies;
    const was = { ...b.at };
    run(0.5);
    expect(flatDist(was, b.at)).toBeGreaterThan(1);
    for (let i = 0; i < 6 && b.orbit!.still <= 0; i++) bolt(v3(t.at.x + (g.pos.x - t.at.x) * 0.44, t.at.y + 0.8, t.at.z + (g.pos.z - t.at.z) * 0.44), 'rest');
    const now = t.bodies.map((o) => ({ ...o.at }));
    run(2);
    expect(Math.max(...t.bodies.map((o, i) => flatDist(o.at, now[i])))).toBeLessThan(0.3);
    takes(t);
  });

  test('wisp: runs from him, but not once it rests', () => {
    const t = meet('wisp', 8);
    const was = { ...t.chest };
    run(0.8, { y: 1, run: true });
    expect(flatDist(t.chest, was)).toBeGreaterThan(1);
    for (let i = 0; i < 12 && t.still <= 0; i++) bolt(t.chest, 'rest');
    walkTo(t.chest.x, t.chest.z, 5, 0.6);
    expect(t.taken).toBe(true);
  });

  for (const kind of ['thorns', 'ice'] as TrialKind[])
    test(`${kind}: change`, () => {
      const t = meet(kind);
      bolt(v3(t.at.x, t.at.y + 1, t.at.z), 'change');
      run(3.5);
      takes(t);
    });

  test('braziers: one at a time', () => {
    const t = meet('braziers');
    for (const p of t.props.filter((q) => q.kind === 'brazier')) { put(p.at.x + 2.5, p.at.z); bolt(v3(p.at.x, p.at.y + 1, p.at.z), 'change'); }
    takes(t);
  });

  test('twins: made one', () => {
    const t = meet('twins', 3.5);
    for (const p of t.props.filter((q) => q.kind === 'glyph')) bolt(v3(p.at.x, p.at.y + 1.5, p.at.z), 'one');
    takes(t);
  });

  test('sunken: gripped, then thrown up the bank', () => {
    const t = g.trials.find((q) => q.kind === 'sunken')!;
    const b = t.bodies[0];
    let bank = v3();
    for (let d = 4; d < 30 && !bank.x; d++) for (let a = 0; a < 6.3 && !bank.x; a += 0.2) if (land.depthAt(t.at.x + Math.sin(a) * d, t.at.z + Math.cos(a) * d) < -0.2) bank = v3(t.at.x + Math.sin(a) * d, 0, t.at.z + Math.cos(a) * d);
    const home = { ...b.at };
    put(bank.x, bank.z);
    run(0.6);
    aimAt(v3(b.at.x, Math.max(b.at.y + 0.4, land.waterAt(b.at.x, b.at.z)), b.at.z));
    magic('other', 'rest', null, 'change');
    run(0.5);
    expect(b.held).toBeGreaterThan(5);
    // Turned to face away from the water, he sends it over his own head.
    face(g.pos.x * 2 - home.x, g.pos.z * 2 - home.z);
    g.pitch = 0.9;
    click();
    run(4);
    expect(land.depthAt(b.at.x, b.at.z)).toBeLessThan(0.3);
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

  test('stump: one with it, and up the side', () => {
    const p = place('stump');
    put(p.x + 9, p.z);
    aimAt(v3(p.x, g.pos.y + 2, p.z));
    magic('self', 'one');
    walkTo(p.x, p.z, 8, 0.6);
    expect(got('stump')).toBe(true);
    expect(g.pos.y).toBeGreaterThan(land.heightAt(p.x, p.z) + STUMP.height - 0.2);
  });

  test('gorge: two banks made one', () => {
    const p = place('gorge');
    const top = land.heightAt(p.x, p.z);
    put(p.x - 18, p.z);
    bolt(v3(p.x - 16.5, land.heightAt(p.x - 16.5, p.z), p.z), 'one');
    bolt(v3(p.x, top + 0.4, p.z), 'one');
    run(1);
    walkTo(p.x, p.z, 8, 0.6);
    expect(got('gorge')).toBe(true);
    expect(g.pos.y).toBeGreaterThan(45);
  });

  test('bog: over water at rest', () => {
    const p = place('bog');
    const shores = Array.from({ length: 48 }, (_, i) => (i / 48) * 6.283).map((a) => { for (let d = 18; d < 60; d++) { const q = v3(p.x + Math.sin(a) * d, 0, p.z + Math.cos(a) * d); if (land.depthAt(q.x, q.z) < 0) return q; } return null; }).filter((q) => q !== null).sort((a, b) => flatDist(a, p) - flatDist(b, p));
    const [from] = shores;
    const l = flatDist(from, p);
    put(from.x, from.z);
    let floes = 0;
    for (let d = l - 2; d > 0; d -= 3.4) {
      const at = v3(p.x + ((from.x - p.x) / l) * d, 0, p.z + ((from.z - p.z) / l) * d);
      const water = land.waterAt(at.x, at.z);
      if (land.depthAt(at.x, at.z) > 0.3) { bolt(v3(at.x, water, at.z), 'rest'); floes++; }
      walkTo(at.x, at.z, 3, 0.5);
    }
    walkTo(p.x, p.z, 5, 0.8);
    console.log(`bog: ${l.toFixed(0)} m over ${floes} floes`);
    expect(kinds()).not.toContain('splash');
    expect(got('bog')).toBe(true);
  });

  test('barrow, ice, lanterns: change', () => {
    const b = place('barrow');
    put(b.x + 10, b.z);
    walkTo(b.x, b.z, 3);
    expect(got('barrow')).toBe(false);
    put(b.x + 10, b.z);
    bolt(v3(b.x + 4, g.pos.y + 1, b.z), 'change');
    run(3);
    walkTo(b.x, b.z, 5);
    expect(got('barrow')).toBe(true);

    const p = place('ice');
    put(p.x + 6, p.z);
    bolt(v3(p.x, land.heightAt(p.x, p.z) + 1.5, p.z), 'change');
    walkTo(p.x, p.z, 4);
    expect(got('ice')).toBe(true);

    const l = place('lanterns');
    for (const s of LANTERN_SPOTS) { put(l.x + (s.x - l.x) * 0.3, l.z + (s.z - l.z) * 0.3); bolt(v3(s.x, land.heightAt(s.x, s.z) + LANTERN_HEIGHT, s.z), 'change'); }
    walkTo(l.x, l.z, 4);
    expect(got('lanterns')).toBe(true);
  });

  test('font: stilled, then stirred', () => {
    const p = place('font');
    const at = v3(p.x, land.heightAt(p.x, p.z) + 1.1, p.z);
    put(p.x + 6, p.z);
    bolt(at, 'change');
    expect(g.marks.font.state).toBe(0);
    bolt(at, 'rest');
    bolt(at, 'change');
    walkTo(p.x, p.z, 4);
    expect(got('font')).toBe(true);
  });
});
