import { describe, expect, it } from 'vitest';
import { createColliderSink, buildColliderGrid, COLLIDER_EDGE_LIMIT, type ColliderSpec } from './colliders';
import { resolveCollision, CAR_RADIUS, type HitResult } from '../car/collide';
import { biomes } from './biomes';
import { propContext, colliderSink } from './propContext';
import { createTrack } from '../track/track';
import { createGround } from '../track/ground';

const spec = (
  x: number,
  z: number,
  r = 0.5,
  kind: ColliderSpec['kind'] = 'solid',
  keep?: number,
): ColliderSpec => ({
  x,
  z,
  r,
  kind,
  y: 0,
  height: kind === 'solid' ? 3 : 1,
  ...(keep === undefined ? {} : { keep }),
});

function collect(grid: ReturnType<typeof buildColliderGrid>, x: number, z: number, radius: number) {
  const found: { x: number; z: number }[] = [];
  grid.forEachNear(x, z, radius, (c) => found.push({ x: c.x, z: c.z }));
  return found;
}

describe('collider grid', () => {
  it('finds exactly the colliders whose circles reach the query', () => {
    const sink = createColliderSink();
    const a = sink.add(spec(0, 0));
    sink.add(spec(6, 0));
    sink.add(spec(0, 20));
    sink.add(spec(3, 3, 1.5));
    const grid = buildColliderGrid(sink.list);

    const near = collect(grid, 0.5, 0.5, 1);
    expect(near).toHaveLength(1);
    expect(near[0]).toEqual({ x: a.x, z: a.z });

    const wide = collect(grid, 0.5, 0.5, 3);
    expect(wide).toHaveLength(2);
    expect(wide.some((c) => c.x === 3)).toBe(true);
  });

  it('counts solids and smashables', () => {
    const sink = createColliderSink();
    sink.add(spec(0, 0));
    sink.add(spec(0, 1));
    sink.add(spec(0, 2, 0.4, 'smash'));
    const grid = buildColliderGrid(sink.list);
    expect(grid.solids).toBe(2);
    expect(grid.smashables).toBe(1);
  });

  it('removes a smashed collider from queries and restores it on reset', () => {
    const sink = createColliderSink();
    const hidden = sink.add(spec(0, 0, 0.5, 'smash'));
    sink.add(spec(5, 5));
    let hides = 0;
    let shows = 0;
    hidden.hide = () => hides++;
    hidden.show = () => shows++;
    const grid = buildColliderGrid(sink.list);

    expect(grid.smash(hidden)).toBe(true);
    expect(grid.smash(hidden)).toBe(false);
    expect(hides).toBe(1);
    expect(collect(grid, 0, 0, CAR_RADIUS)).toHaveLength(0);

    grid.reset();
    expect(shows).toBe(1);
    expect(collect(grid, 0, 0, CAR_RADIUS)).toHaveLength(1);
  });

  it('finds a collider whose own radius reaches from a neighbouring cell', () => {
    const sink = createColliderSink();
    sink.add(spec(0, 0, 6));
    const grid = buildColliderGrid(sink.list);
    expect(collect(grid, 5, 0, 1)).toHaveLength(1);
  });

  it('is deterministic: same order for the same list', () => {
    const build = () => {
      const sink = createColliderSink();
      sink.add(spec(0, 0));
      sink.add(spec(0, 0.4));
      sink.add(spec(9, 9));
      return buildColliderGrid(sink.list);
    };
    expect(collect(build(), 0, 0, 2)).toEqual(collect(build(), 0, 0, 2));
  });

  it('carries a per-prop keep through the sink', () => {
    const sink = createColliderSink();
    const bank = sink.add(spec(0, 0, 0.7, 'smash', 0.75));
    expect(bank.keep).toBe(0.75);
    expect(sink.add(spec(0, 4, 0.7, 'smash')).keep).toBeUndefined();
  });

  it('lets the resolver drive a smash out of the grid', () => {
    const sink = createColliderSink();
    const post = sink.add(spec(0.5, 1.1, 0.2, 'smash'));
    post.y = 0;
    const grid = buildColliderGrid(sink.list);
    const body = { x: 0, z: 0, y: 0, vx: 0, vz: 20 };
    const hit: HitResult = { kind: 'solid', strength: 0, x: 0, z: 0 };
    grid.forEachNear(body.x, body.z, CAR_RADIUS, (c) => {
      if (resolveCollision(body, c, hit) && c.kind === 'smash') grid.smash(c);
    });
    expect(hit.kind).toBe('smash');
    expect(collect(grid, 0.5, 1.1, 2)).toHaveLength(0);
  });
});

/** Clear ground beyond the road edge: the road mesh's shoulder ribbon. */
const SHOULDER = 1.5;
/** Props farther than this beyond the road edge cannot be reached and get no collider. */
const MAX_EDGE = COLLIDER_EDGE_LIMIT;

function buildBiomeColliders(id: 'forest' | 'desert' | 'alpine') {
  const biome = biomes[id];
  const track = createTrack(biome.track);
  const ground = createGround(biome.terrain, track);
  const ctx = propContext(biome, track, ground);
  biome.buildProps(ctx);
  const sink = colliderSink(ctx);
  if (!sink) throw new Error(`${id} prop context emitted no collider sink`);
  return { track, list: sink.list, grid: buildColliderGrid(sink.list) };
}

describe('biome colliders', () => {
  for (const id of ['forest', 'desert', 'alpine'] as const) {
    const { track, list, grid } = buildBiomeColliders(id);

    it(`${id}: emits solid and smash colliders`, () => {
      console.log(
        `${id}: ${list.length} colliders (${grid.solids} solid, ${grid.smashables} smash)`,
      );
      expect(grid.solids).toBeGreaterThan(100);
      expect(grid.smashables).toBeGreaterThan(0);
      for (const collider of list) {
        expect(Number.isFinite(collider.y), `${collider.x},${collider.z}`).toBe(true);
        expect(collider.r).toBeGreaterThan(0);
      }
    });

    it(`${id}: no solid collider reaches the road + ${SHOULDER} m shoulder`, () => {
      let worst = { clearance: Infinity, x: 0, z: 0, r: 0 };
      for (const collider of list) {
        if (collider.kind !== 'solid') continue;
        const q = track.nearest(collider.x, collider.z);
        const clearance = q.dist - q.width / 2 - collider.r - SHOULDER;
        if (clearance < worst.clearance) worst = { ...collider, clearance };
      }
      expect(
        worst.clearance,
        `solid at (${worst.x.toFixed(1)}, ${worst.z.toFixed(1)}), r ${worst.r.toFixed(2)}`,
      ).toBeGreaterThanOrEqual(-1e-2);
    });

    it(`${id}: only props near the road become obstacles`, () => {
      let farthest = 0;
      for (const collider of list) {
        const q = track.nearest(collider.x, collider.z);
        farthest = Math.max(farthest, q.dist - q.width / 2);
      }
      expect(farthest).toBeLessThanOrEqual(MAX_EDGE);
    });

    it(`${id}: is deterministic for a seed`, () => {
      const again = buildBiomeColliders(id);
      expect(again.list.length).toBe(list.length);
      expect(again.list[0]).toMatchObject({ x: list[0]!.x, z: list[0]!.z, r: list[0]!.r });
      const last = list.at(-1)!;
      expect(again.list.at(-1)).toMatchObject({ x: last.x, z: last.z, r: last.r });
    });
  }

  it('alpine snowbanks keep 0.75 of the speed, poles and boards keep the default', () => {
    const alpine = buildBiomeColliders('alpine').list.filter((c) => c.kind === 'smash');
    const banks = alpine.filter((c) => c.keep !== undefined);
    expect(banks.length).toBeGreaterThan(50);
    for (const bank of banks) {
      expect(bank.keep).toBe(0.75);
      expect(bank.r).toBeGreaterThan(0.5);
      expect(bank.r).toBeLessThan(0.75);
    }
    for (const pole of alpine.filter((c) => c.r < 0.2)) expect(pole.keep).toBeUndefined();
    for (const board of alpine.filter((c) => c.r > 0.8)) expect(board.keep).toBeUndefined();

    for (const id of ['forest', 'desert'] as const) {
      for (const prop of buildBiomeColliders(id).list) expect(prop.keep).toBeUndefined();
    }
  });

  it('restores a smashed biome prop into the grid', () => {
    const { list, grid } = buildBiomeColliders('forest');
    const target = list.find((c) => c.kind === 'smash');
    expect(target).toBeDefined();
    const find = () => {
      const found: typeof list = [];
      grid.forEachNear(target!.x, target!.z, 0.1, (c) => found.push(c));
      return found;
    };
    expect(find()).toContain(target);
    grid.smash(target!);
    expect(find()).not.toContain(target);
    grid.reset();
    expect(find()).toContain(target);
  });
});
