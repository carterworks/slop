import type { TrackControlPoint } from '../core/types';

/**
 * Distance from (x, z) to the control-point polyline. Cheaper than a `Track` query and
 * good enough for the "am I near the road?" fade that keeps hills off the carriageway,
 * which also has to hold *between* two legs of a hairpin.
 */
export function createRoadDistance(
  controlPoints: TrackControlPoint[],
): (x: number, z: number) => number {
  const count = controlPoints.length;
  return (x, z) => {
    let best = Infinity;
    for (let i = 0; i < count; i++) {
      const a = controlPoints[i]!;
      const b = controlPoints[(i + 1) % count]!;
      const ex = b.x - a.x;
      const ez = b.z - a.z;
      const wx = x - a.x;
      const wz = z - a.z;
      const len2 = ex * ex + ez * ez;
      const t = len2 > 0 ? Math.max(0, Math.min(1, (wx * ex + wz * ez) / len2)) : 0;
      const dx = wx - ex * t;
      const dz = wz - ez * t;
      const d2 = dx * dx + dz * dz;
      if (d2 < best) best = d2;
    }
    return Math.sqrt(best);
  };
}
