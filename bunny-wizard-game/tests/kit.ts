import { beforeEach } from 'vitest';
import { flatDist, v3, type V3 } from '../src/core/math';
import { EYE, Game, NO_INPUT, type Input } from '../src/game/game';
import { roofOf } from '../src/game/sites';
import type { Rune, Target } from '../src/game/runes';
import { Forest } from '../src/world/forest';
import { Land } from '../src/world/land';

export const land = new Land();
export const forest = new Forest(land);
/** The flattest clearing there is: north and south of it the ground stays level for a good way. */
export const FLAT = (() => {
  const rough = (p: { x: number; z: number }) => {
    let most = 0;
    const y = land.heightAt(p.x, p.z);
    for (let dx = -6; dx <= 6; dx += 3) for (let dz = -20; dz <= 6; dz += 2) most = Math.max(most, Math.abs(land.heightAt(p.x + dx, p.z + dz) - y), land.depthAt(p.x + dx, p.z + dz) > -0.2 ? 99 : 0);
    const wood = [...forest.trees, ...forest.rocks, ...forest.logs].filter((t) => Math.abs(t.x - p.x) < 8 && t.z - p.z < 8 && t.z - p.z > -20).length;
    return most + wood * 3;
  };
  return [...forest.spots.list].filter((p) => p.x * p.x + p.z * p.z > 3600).sort((a, b) => rough(a) - rough(b))[0];
})();
export let g: Game;

export const run = (seconds: number, input: Partial<Input> = {}, each?: () => void) => {
  for (let i = 0; i < seconds * 60; i++) {
    g.step(1 / 60, { ...NO_INPUT, ...input });
    each?.();
  }
};
export const tap = (input: Partial<Input>) => g.step(1 / 60, { ...NO_INPUT, ...input });
export const put = (x: number, z: number, y = g.floorAt(x, z, 1000)) => {
  g.pos = v3(x, y, z);
  g.vel = v3();
  g.mode = 'walk';
  g.grounded = true;
};
export const face = (x: number, z: number) => { g.yaw = Math.atan2(-(x - g.pos.x), -(z - g.pos.z)); };
export const aimAt = (p: { x: number; y: number; z: number }) => { face(p.x, p.z); g.pitch = Math.atan2(p.y - g.pos.y - EYE, flatDist(g.pos, p)); };
/** Makes the wand in his paw this spell and clicks once. A null waits for `click`. */
export const magic = (target: Target, ...slots: (Rune | null)[]) => {
  Object.assign(g.wand!, { target, slots, charge: 3, at: 0, grip: null });
  click();
};
export const click = () => tap({ cast: true });
export const bolt = (at: V3, ...slots: (Rune | null)[]) => { aimAt(at); magic('other', ...slots); run(0.5); };
export const kinds = () => g.events.map((e) => e.kind);
/** Walks to a point, turning toward it, and reports whether it got there. */
export const walkTo = (x: number, z: number, seconds = 30, near = 1.2) => {
  for (let i = 0; i < seconds * 60; i++) {
    if (flatDist(g.pos, { x, z }) < near) return true;
    face(x, z);
    g.step(1 / 60, { ...NO_INPUT, y: 1, run: true });
  }
  return false;
};
export const launch = () => {
  put(0, -4.5, roofOf(g.built) + 0.04);
  g.yaw = 0;
  g.pitch = 0;
  run(0.12, { y: 1, run: true });
  tap({ y: 1, run: true, jump: true });
  run(0.6, { y: 1, run: true });
  tap({ jump: true });
};


/** A new journey in the same valley. */
export const anew = () => { g = new Game(land, forest); };
beforeEach(anew);
