import type { Forest } from '../world/forest';
import { TREE_SIZE } from '../world/forest';
import { CRAG_TOP, type Land } from '../world/land';
import { HOME_TRAIL, PLACES, TOWER, place, type PlaceId } from '../world/places';
import type { V3 } from '../core/math';
import { Solids, type Solid } from './solids';

export const FLOOR = CRAG_TOP + 0.12;
export const DOOR_YAW = Math.PI;
/** Which way the launching plank points: north, at the mountains. */
export const PLANK = { x: 0, z: -1 };

export const roofOf = (built: number) => FLOOR + 5.6 + built * 2.4;

export const STUMP = { r: 4.4, height: 9.5 };
export const LANTERN_SPOTS = [0, 1, 2].map((i) => {
  const a = (i / 3) * Math.PI * 2 + 0.4;
  const p = place('lanterns');
  return { x: p.x + Math.sin(a) * 9, z: p.z + Math.cos(a) * 9 };
});
/** Small lamps on the bank of the sunken lane, near enough that one is always in sight of the next. */
export const LANE_LAMPS = [3, 7, 11, 15, 19, 23].map((i) => {
  const [ax, az] = HOME_TRAIL[i - 1];
  const [bx, bz] = HOME_TRAIL[i + 1];
  const l = Math.hypot(bx - ax, bz - az);
  return { x: HOME_TRAIL[i][0] + ((bz - az) / l) * 5.6, z: HOME_TRAIL[i][1] - ((bx - ax) / l) * 5.6 };
});
export const LANE_LAMP_HEIGHT = 1.5;

export const LANTERN_HEIGHT = 3.6;
export const BARROW_DOOR = { x: place('barrow').x + 4.6, z: place('barrow').z };

/** Places inside the tower, relative to its middle. */
export const ROOM = {
  cauldron: { x: -1.15, z: -1.35 },
  bed: { x: 1.65, z: -1.15 },
  ladder: { x: -2.25, z: 0.75 },
  hatch: { x: -1.7, z: 0.9 },
};

/** Where each gift waits. */
export function placeSpots(land: Land): Record<PlaceId, V3> {
  const out = {} as Record<PlaceId, V3>;
  for (const p of PLACES) out[p.id] = { x: p.x, y: land.heightAt(p.x, p.z) + 1.35, z: p.z };
  out.stump.y += STUMP.height - 0.1;
  out.ice.y += 0.3;
  out.font.y += 0.7;
  return out;
}

const ring = (n: number, r: number, visit: (x: number, z: number, a: number) => void) => {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    visit(Math.sin(a) * r, Math.cos(a) * r, a);
  }
};

/** Everything that never moves: trees, rocks, logs and the built things at each place. */
export function stillSolids(land: Land, forest: Forest): Solids {
  const s = new Solids();
  for (const t of forest.trees) {
    const size = TREE_SIZE[t.kind];
    s.add({ x: t.x, z: t.z, r: size.trunk * t.scale * 1.12, y0: t.y - 3, y1: t.y + size.height * t.scale * 0.9 });
  }
  for (const r of forest.rocks) s.add({ x: r.x, z: r.z, r: r.r * 0.92, y0: r.y - r.r, y1: r.y + r.r * r.squash * 0.86 });
  for (const l of forest.logs) {
    const n = Math.ceil(l.half / 0.55);
    for (let i = -n; i <= n; i++) {
      const d = (i / n) * l.half;
      const y = l.y + Math.tan(l.tilt) * d;
      s.add({ x: l.x + Math.cos(l.yaw) * d, z: l.z - Math.sin(l.yaw) * d, r: l.r * 0.95, y0: y - l.r, y1: y + l.r * 0.95 });
    }
  }
  const ground = (id: PlaceId) => land.heightAt(place(id).x, place(id).z);
  const plinth = (id: PlaceId, r: number, h: number) => s.add({ x: place(id).x, z: place(id).z, r, y0: ground(id) - 1, y1: ground(id) + h });
  plinth('stump', STUMP.r, STUMP.height);
  plinth('lanterns', 0.55, 0.75);
  plinth('bog', 0.55, 0.75);
  plinth('gorge', 0.5, 0.75);
  plinth('hollow', 0.5, 0.75);
  plinth('ice', 0.6, 0.4);
  plinth('font', 1.7, 1.15);
  for (const l of LANTERN_SPOTS) s.add({ ...l, r: 0.5, y0: land.heightAt(l.x, l.z) - 1, y1: land.heightAt(l.x, l.z) + LANTERN_HEIGHT + 0.6 });
  const b = place('barrow');
  ring(18, 3.5, (x, z, a) => {
    if (Math.abs(a - Math.PI / 2) < 0.4) return;
    s.add({ x: b.x + x, z: b.z + z, r: 1.15, y0: ground('barrow') - 1, y1: ground('barrow') + 2.7 });
  });
  s.add({ x: b.x, z: b.z, r: 3.9, y0: ground('barrow') + 2.3, y1: ground('barrow') + 3.1 });
  return s;
}

/** The tower, which changes as it grows. */
export function towerSolids(built: number): Solid[] {
  const roof = roofOf(built);
  const out: Solid[] = [{ x: TOWER.x, z: TOWER.z, r: 2.95, y0: CRAG_TOP - 1, y1: FLOOR }];
  ring(40, 3.28, (x, z, a) => {
    if (Math.min(a, Math.PI * 2 - a) > 0.24) out.push({ x, z, r: 0.33, y0: CRAG_TOP - 1, y1: roof - 0.05 });
    else out.push({ x, z, r: 0.33, y0: FLOOR + 1.9, y1: roof - 0.05 });
  });
  out.push({ x: 0, z: 0, r: 3.72, y0: roof - 0.35, y1: roof });
  ring(34, 3.5, (x, z) => {
    if (x * PLANK.x + z * PLANK.z > 3.3) return;
    out.push({ x, z, r: 0.27, y0: roof - 0.3, y1: roof + 0.55 });
  });
  for (let i = 0; i < 7; i++) out.push({ x: PLANK.x * (3.6 + i * 0.36), z: PLANK.z * (3.6 + i * 0.36), r: 0.42, y0: roof - 0.12, y1: roof + 0.04 });
  out.push({ x: ROOM.cauldron.x, z: ROOM.cauldron.z, r: 0.5, y0: FLOOR, y1: FLOOR + 0.62 });
  out.push({ x: ROOM.bed.x, z: ROOM.bed.z, r: 0.62, y0: FLOOR, y1: FLOOR + 0.4 }, { x: ROOM.bed.x, z: ROOM.bed.z + 0.7, r: 0.55, y0: FLOOR, y1: FLOOR + 0.4 });
  return out;
}
