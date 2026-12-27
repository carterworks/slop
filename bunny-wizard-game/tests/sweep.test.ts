import { expect, test } from 'vitest';
import { RUNES, type Who } from '../src/game/runes';
import { aimAt, aimed, g, land, magic, put, run } from './kit';
import { v3 } from '../src/core/math';
import { BOG } from '../src/world/places';

/** What the spell is turned on, given that he stands by the tower door or at the bog. */
const ONTO = {
  stone: () => { put(12, 8); aimAt({ ...g.bodies.at(-4)!.at }); },
  plant: () => { put(5, 13); aimAt(g.plants[0].nodes.at(-1)!.at); },
  water: () => { put(BOG.x + 40, BOG.z, land.waterAt(BOG.x + 40, BOG.z) + 1); aimAt(v3(BOG.x + 34, BOG.level, BOG.z)); },
  fog: () => { put(12, 14); g.pitch = 1.2; },
  self: () => put(12, 14),
};

for (const [onto, ready] of Object.entries(ONTO)) for (const air of [false, true])
  test(`no three runes break anything: ${onto}, ${air ? 'from the glider' : 'on foot'}`, () => {
    const who: Who = onto === 'self' ? 'self' : 'other';
    const slots = [...RUNES, null];
    let answered = 0;
    let n = 0;
    // The order of the runes makes no difference, so each handful is tried once.
    for (let a = 0; a < 8; a++) for (let b = a; b < 9; b++) for (let c = b; c < 9; c++) {
      const spell = [slots[a], slots[b], slots[c]];
      const name = spell.join(' ');
      g.effects = [];
      g.calm();
      ready();
      if (air) { g.pos.y += 25; g.mode = 'glide'; g.speed = 13; if (onto !== 'fog') g.pitch = -1.2; }
      n++;
      g.events = [];
      if (c % 2) magic(who, ...spell);
      else aimed(who, (n % 7) * 0.7 - 1.5, (n % 5) - 2, ...spell);
      if (g.events.some((e) => e.kind === 'cast')) answered++;
      run(0.7, { y: 1 });
      const { x, y, z } = g.pos;
      for (const v of [x, y, z, g.vel.x, g.vel.y, g.vel.z, ...g.bodies.flatMap((o) => [o.at.x, o.at.y, o.at.z, o.vel.x, o.vel.y, o.vel.z])]) if (!Number.isFinite(v)) expect.fail(name);
      expect(y, name).toBeGreaterThan(land.heightAt(x, z) - 0.5);
    }
    console.log(`${onto}: ${answered} of ${n} do something`);
    expect(g.bodies.length).toBeLessThan(1500);
  }, 30000);
