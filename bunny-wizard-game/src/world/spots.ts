import { flatDist, hash2 } from '../core/math';
import { pathDistance, type Land } from './land';
import { PLACES } from './places';

export interface Spot {
  id: number;
  x: number;
  z: number;
  clear: number;
}

const GAP = 54;
const CELL = 64;
const key = (x: number, z: number) => `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`;

/**
 * Where something can be found. They stand close enough that a few are always in reach, and the wood is
 * thinned between neighbours, so that arriving at one shows the next.
 */
export class Spots {
  readonly list: Spot[] = [];
  readonly lanes: [Spot, Spot][] = [];
  private readonly spotGrid = new Map<string, Spot[]>();
  private readonly laneGrid = new Map<string, [Spot, Spot][]>();

  constructor(land: Land) {
    for (let i = 0; i < 16000; i++) {
      // The later throws are for the snow and the sand, out past the wood.
      const far = i > 9000;
      const a = hash2(i, 1, 303) * Math.PI * 2;
      const d = far ? 480 + 620 * hash2(i, 2, 303) : 34 + 640 * hash2(i, 2, 303) ** 0.6;
      const x = Math.sin(a) * d;
      const z = Math.cos(a) * d;
      if (far && Math.max(land.coverAt(x, z, 0), land.coverAt(x, z, 1)) < 0.5) continue;
      if (land.slopeAt(x, z) > (far ? 0.6 : 0.42) || land.depthAt(x, z) > -0.4 || land.riverDistance(x, z) < 9) continue;
      if (PLACES.some((p) => flatDist(p, { x, z }) < p.clear + 24)) continue;
      if (pathDistance(x, z) < 18) continue;
      if (this.list.some((s) => flatDist(s, { x, z }) < GAP)) continue;
      const s = { id: this.list.length, x, z, clear: 8 + hash2(i, 3, 303) * 5 };
      this.list.push(s);
      this.eachCell(x, z, x, z, 20, (k) => this.put(this.spotGrid, k, s));
    }
    for (const s of this.list) {
      const near = this.list.filter((o) => o !== s).sort((a, b) => flatDist(a, s) - flatDist(b, s)).slice(0, 3);
      for (const o of near) {
        if (this.lanes.some(([a, b]) => (a === o && b === s) || (a === s && b === o))) continue;
        this.lanes.push([s, o]);
        this.eachCell(s.x, s.z, o.x, o.z, 6, (k) => this.put(this.laneGrid, k, [s, o]));
      }
    }
  }

  private put<T>(grid: Map<string, T[]>, k: string, v: T) {
    const l = grid.get(k);
    if (l) l.push(v);
    else grid.set(k, [v]);
  }

  private eachCell(ax: number, az: number, bx: number, bz: number, pad: number, visit: (k: string) => void) {
    for (let j = Math.floor((Math.min(az, bz) - pad) / CELL); j <= Math.floor((Math.max(az, bz) + pad) / CELL); j++)
      for (let i = Math.floor((Math.min(ax, bx) - pad) / CELL); i <= Math.floor((Math.max(ax, bx) + pad) / CELL); i++) visit(`${i},${j}`);
  }

  /** 0 where trees must keep out, 1 where they may do as they like. */
  room(x: number, z: number): number {
    const k = key(x, z);
    for (const s of this.spotGrid.get(k) ?? []) if (Math.hypot(s.x - x, s.z - z) < s.clear) return 0;
    for (const [a, b] of this.laneGrid.get(k) ?? []) {
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz)));
      if (Math.hypot(x - a.x - dx * t, z - a.z - dz * t) < 4.5) return 0;
    }
    return 1;
  }
}
