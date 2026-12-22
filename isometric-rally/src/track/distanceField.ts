import type { Track, TrackQuery } from '../core/types';

const CELL = 8;
/** Distance from a lattice node to any point in its cell, plus a metre of margin. */
const CELL_REACH = CELL * 0.75 + 1;
const PAD = 200;

const fields = new WeakMap<Track, (x: number, z: number) => number>();

/**
 * Conservative lower bound on the true distance from (x, z) to the centreline, sampled
 * on an 8 m lattice. It is only used to skip the expensive nearest query for points
 * that are certainly far from the road; anywhere outside the field reports 0, so a
 * caller can never wrongly classify a near point as far.
 */
export function trackDistanceLowerBound(track: Track): (x: number, z: number) => number {
  const existing = fields.get(track);
  if (existing) return existing;

  const bounds = track.bounds(PAD);
  const nx = Math.ceil((bounds.maxX - bounds.minX) / CELL) + 1;
  const nz = Math.ceil((bounds.maxZ - bounds.minZ) / CELL) + 1;
  const data = new Float32Array(nx * nz);
  const query: TrackQuery = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      data[j * nx + i] = track.nearestInto(bounds.minX + i * CELL, bounds.minZ + j * CELL, query).dist;
    }
  }

  const field = (x: number, z: number): number => {
    const i = Math.round((x - bounds.minX) / CELL);
    const j = Math.round((z - bounds.minZ) / CELL);
    if (i < 0 || j < 0 || i >= nx || j >= nz) return 0;
    return Math.max(0, data[j * nx + i]! - CELL_REACH);
  };
  fields.set(track, field);
  return field;
}
