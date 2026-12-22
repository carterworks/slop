import { describe, expect, it } from 'vitest';
import { biomes } from '../world/biomes';
import { buildWorld } from './world';

describe('World.surfaceHeightAt', () => {
  const world = buildWorld(biomes.forest);

  it('follows the road deck on the carriageway', () => {
    for (let i = 0; i < 8; i++) {
      const p = world.track.sample((i / 8) * world.track.length);
      expect(world.surfaceHeightAt(p.pos.x, p.pos.z)).toBeCloseTo(p.pos.y + 0.02, 3);
    }
  });

  it('uses the drawn terrain off the road, not the analytic carve', () => {
    let checked = 0;
    let worstDrift = 0;
    for (let s = 0; s < world.track.length && checked < 4; s += 11) {
      const p = world.track.sample(s);
      for (const sign of [1, -1]) {
        const x = p.pos.x + p.right.x * sign * 30;
        const z = p.pos.z + p.right.z * sign * 30;
        const q = world.track.nearest(x, z);
        if (q.dist - q.width / 2 < 6) continue;
        const drawn = world.terrainHeightAt(x, z);
        // The point has to be one where the tile interpolation actually leaves the
        // analytic field, or this assertion would hold for the wrong implementation.
        worstDrift = Math.max(worstDrift, Math.abs(drawn - world.ground.heightAt(x, z)));
        expect(world.surfaceHeightAt(x, z)).toBe(drawn);
        checked++;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(4);
    expect(worstDrift).toBeGreaterThan(1e-3);
  });
});
