import { describe, expect, test } from 'vitest';
import { flatDist, v3, type V3 } from '../src/core/math';
import { NO_INPUT, TEACHES } from '../src/game/game';
import { LANTERN_HEIGHT, LANTERN_SPOTS, STUMP, roofOf } from '../src/game/sites';
import { RUNES, type Rune } from '../src/game/runes';
import { type TrialKind } from '../src/game/trials';
import { place, type PlaceId } from '../src/world/places';
import { aimAt, anew, bolt, face, g, land, magic, put, run, tap, walkTo } from './kit';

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

  for (const [how, slots] of [['push', ['push']], ['pull', ['pull']]] as [string, Rune[]][])
    test(`buried: ${how} the boulder off`, () => {
      const t = meet('buried');
      expect(t.open).toBe(false);
      for (let i = 0; i < 8 && !t.open; i++) { bolt(mid(t.bodies[0]), ...slots); run(1); }
      takes(t);
    });

  for (const [how, slots] of [['pull himself up', ['pull', 'self']], ['swap', ['swap', 'self']], ['grow', ['grow', 'self', 'grow']]] as [string, Rune[]][])
    test(`perch: ${how}`, () => {
      const t = meet('perch', how === 'grow' ? 3 : 8);
      const top = v3(t.chest.x, t.chest.y - 0.15, t.chest.z);
      for (let i = 0; i < 5 && g.pos.y < t.chest.y - 0.4; i++) {
        aimAt(top);
        magic(...slots);
        for (let k = 0; k < 150 && g.pos.y < t.chest.y - 0.4; k++) tap({ y: g.hook ? 0 : g.pos.y > t.chest.y ? 1 : 0 });
        if (g.pos.y < t.chest.y - 0.4 && how !== 'grow') put(t.at.x + 8, t.at.z);
      }
      expect(g.pos.y).toBeGreaterThan(t.chest.y - 0.5);
    });

  test('plate: a boulder rolled onto it', () => {
    const t = meet('plate');
    const plate = t.props.find((p) => p.kind === 'plate')!;
    const b = t.bodies[0];
    for (let i = 0; i < 40 && !t.open; i++) {
      // Stand on the far side of the boulder from the plate, and push gently.
      const dx = b.at.x - plate.at.x;
      const dz = b.at.z - plate.at.z;
      const l = Math.hypot(dx, dz) || 1;
      const pull = i % 2;
      put(pull ? plate.at.x - (dx / l) * 2 : b.at.x + (dx / l) * 4, pull ? plate.at.z - (dz / l) * 2 : b.at.z + (dz / l) * 4);
      bolt(mid(b), pull ? 'pull' : 'push');
      run(1.2);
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

  test('wisp: runs from him, but not from a pull', () => {
    const t = meet('wisp', 8);
    const was = { ...t.chest };
    run(0.8, { y: 1, run: true });
    expect(flatDist(t.chest, was)).toBeGreaterThan(1);
    for (let i = 0; i < 12 && !t.taken; i++) bolt(t.chest, 'pull');
    expect(t.taken).toBe(true);
  });

  for (const slots of [['heat'], ['push', 'push']] as Rune[][])
    test(`thorns: ${slots.join(' ')}`, () => {
      const t = meet('thorns');
      const p = t.props[0];
      bolt(v3(p.at.x, p.at.y + 1, p.at.z), ...slots);
      run(4);
      takes(t);
    });

  test('ice: heat', () => {
    const t = meet('ice');
    bolt(v3(t.at.x, t.at.y + 1, t.at.z), 'heat');
    run(0.2);
    takes(t);
  });

  test('braziers: one at a time, or all at once with a field round himself', () => {
    const t = meet('braziers');
    for (const p of t.props.filter((q) => q.kind === 'brazier')) { put(p.at.x + 2.5, p.at.z); bolt(v3(p.at.x, p.at.y + 1, p.at.z), 'heat'); }
    takes(t);
    anew();
    const u = meet('braziers', 3);
    magic('heat', 'self');
    for (const p of u.props.filter((q) => q.kind === 'brazier')) walkTo(p.at.x, p.at.z, 4, 1.2);
    expect(u.open).toBe(true);
  });

  test('twins: bound to each other', () => {
    const t = meet('twins', 3.5);
    for (const p of t.props.filter((q) => q.kind === 'glyph')) bolt(v3(p.at.x, p.at.y + 1.5, p.at.z), 'bind');
    takes(t);
  });

  test('sunken: pulled out of the water', () => {
    const t = g.trials.find((q) => q.kind === 'sunken')!;
    const b = t.bodies[0];
    let bank = v3();
    for (let d = 4; d < 30 && !bank.x; d++) for (let a = 0; a < 6.3 && !bank.x; a += 0.2) if (land.depthAt(t.at.x + Math.sin(a) * d, t.at.z + Math.cos(a) * d) < -0.2) bank = v3(t.at.x + Math.sin(a) * d, 0, t.at.z + Math.cos(a) * d);
    put(bank.x, bank.z);
    run(0.6);
    // The bolt stops at the surface above it, and a pull there draws up what is under it.
    for (let i = 0; i < 14 && !t.taken; i++) {
      bolt(v3(b.at.x, Math.max(b.at.y + 0.4, land.waterAt(b.at.x, b.at.z)), b.at.z), 'pull');
      run(1);
      face(b.at.x, b.at.z);
      if (flatDist(g.pos, b.at) < 2.3) tap({ use: true });
    }
    expect(t.taken).toBe(true);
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

describe('each rune can be won', () => {
  const got = (id: PlaceId) => g.found.has(id);

  test('hollow: walk in through the fog', () => {
    const p = place('hollow');
    put(p.x + 12, p.z);
    walkTo(p.x, p.z, 8, 0.8);
    expect(got('hollow')).toBe(true);
  });

  test('stump: up the side with the first runes', () => {
    const p = place('stump');
    const top = land.heightAt(p.x, p.z) + STUMP.height;
    put(p.x + 14, p.z);
    aimAt(v3(p.x + STUMP.r - 0.4, top - 0.2, p.z));
    magic('pull', 'self');
    run(2.5, {}, () => { if (g.pos.y > top - 0.1) tap({ y: 1 }); });
    walkTo(p.x, p.z, 4, 0.6);
    expect(got('stump')).toBe(true);
  });

  test('gorge: hooked across, or over a strand', () => {
    const p = place('gorge');
    put(p.x - 18, p.z);
    const top = land.heightAt(p.x, p.z);
    aimAt(v3(p.x, top + 0.3, p.z));
    magic('pull', 'self');
    run(3, {}, () => {});
    walkTo(p.x, p.z, 3, 0.6);
    expect(got('gorge'), 'hook').toBe(true);

    anew();
    put(p.x - 18, p.z);
    bolt(v3(p.x - 16.5, land.heightAt(p.x - 16.5, p.z), p.z), 'bind');
    bolt(v3(p.x, top + 0.4, p.z), 'bind');
    run(1);
    walkTo(p.x, p.z, 8, 0.6);
    expect(got('gorge'), 'strand').toBe(true);
    expect(g.pos.y).toBeGreaterThan(45);
  });

  test('bog: over the ice, or hooked across', () => {
    const p = place('bog');
    const shores = Array.from({ length: 48 }, (_, i) => (i / 48) * 6.283).map((a) => { for (let d = 18; d < 60; d++) { const q = v3(p.x + Math.sin(a) * d, 0, p.z + Math.cos(a) * d); if (land.depthAt(q.x, q.z) < 0) return q; } return null; }).filter((q) => q !== null).sort((a, b) => flatDist(a, p) - flatDist(b, p));
    console.log(`bog: nearest shore is ${flatDist(shores[0], p).toFixed(0)} m off`);
    put(shores[0].x, shores[0].z);
    face(p.x, p.z);
    magic('pull', 'self');
    aimAt(v3(p.x, land.heightAt(p.x, p.z) + 0.4, p.z));
    magic('pull', 'self');
    run(3);
    walkTo(p.x, p.z, 5, 0.8);
    expect(got('bog')).toBe(true);
  });

  test('barrow, ice, lanterns: heat', () => {
    const b = place('barrow');
    put(b.x + 10, b.z);
    walkTo(b.x, b.z, 3);
    expect(got('barrow')).toBe(false);
    put(b.x + 10, b.z);
    bolt(v3(b.x + 4, g.pos.y + 1, b.z), 'heat');
    run(3);
    walkTo(b.x, b.z, 5);
    expect(got('barrow')).toBe(true);

    const p = place('ice');
    put(p.x + 6, p.z);
    bolt(v3(p.x, land.heightAt(p.x, p.z) + 1.5, p.z), 'heat');
    walkTo(p.x, p.z, 4);
    expect(got('ice')).toBe(true);

    const l = place('lanterns');
    for (const s of LANTERN_SPOTS) { put(l.x + (s.x - l.x) * 0.3, l.z + (s.z - l.z) * 0.3); bolt(v3(s.x, land.heightAt(s.x, s.z) + LANTERN_HEIGHT, s.z), 'heat'); }
    walkTo(l.x, l.z, 4);
    expect(got('lanterns')).toBe(true);
  });

  test('font: chilled, then warmed', () => {
    const p = place('font');
    const at = v3(p.x, land.heightAt(p.x, p.z) + 1.1, p.z);
    put(p.x + 6, p.z);
    bolt(at, 'heat');
    expect(g.marks.font.state).toBe(0);
    bolt(at, 'chill');
    bolt(at, 'heat');
    walkTo(p.x, p.z, 4);
    expect(got('font')).toBe(true);
  });

  test('every place teaches a different one', () => {
    expect(new Set([...Object.values(TEACHES), 'push', 'pull', 'self']).size).toBe(RUNES.length);
  });
});
