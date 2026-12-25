import { expect, test } from 'vitest';
import { RUNES, TARGETS } from '../src/game/runes';
import { click, face, g, land, magic, put, run } from './kit';

for (const target of TARGETS) for (const air of [false, true])
  test(`no three slots break anything: ${target}, ${air ? 'in the air' : 'on foot'}`, () => {
    const slots = [...RUNES, null];
    for (const a of RUNES) for (const b of slots) for (const c of slots) {
      g.effects = [];
      g.still = g.tie = null;
      put(12, 14);
      if (air) { g.pos.y += 25; g.mode = 'glide'; g.speed = 13; }
      face(9.5, 3.5);
      g.pitch = air ? -0.9 : -0.1;
      const name = [a, b, c].join(' ');
      magic(target, a, b, c);
      for (let i = 0; i < 3; i++) { run(0.4, { y: 1 }); click(); }
      const { x, y, z } = g.pos;
      for (const v of [x, y, z, ...g.bodies.flatMap((o) => [o.at.x, o.at.y, o.at.z, o.vel.x, o.vel.y, o.vel.z])]) if (!Number.isFinite(v)) expect.fail(name);
      expect(y, name).toBeGreaterThan(land.heightAt(x, z) - 0.5);
    }
    expect(g.bodies.length).toBeLessThan(900);
  });
