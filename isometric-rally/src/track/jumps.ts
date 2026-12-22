import type { Track, TrackControlPoint, TrackDef } from '../core/types';

export type JumpKind = 'crest' | 'kicker';

/** A jump is authored as a control-point index plus what launches the car off it. */
export interface JumpSpec {
  /** Index into `TrackDef.controlPoints` where the road crests. */
  point: number;
  kind: JumpKind;
}

export interface JumpSite extends JumpSpec {
  /** Arc length of the crest. */
  s: number;
  /** Crest height above the lowest point of the next 45 m of road. */
  drop: number;
}

/** Metres of road after the crest that count as the landing. */
const LANDING_WINDOW = 45;

export function resolveJumps(
  track: Track,
  specs: JumpSpec[],
  points: TrackControlPoint[],
): JumpSite[] {
  return specs.map((spec) => {
    const point = points[spec.point];
    if (!point) throw new Error(`jump point ${spec.point} is outside the track`);
    const s = track.nearest(point.x, point.z).s;
    const crest = track.sample(s).pos.y;
    let low = crest;
    for (let d = 4; d <= LANDING_WINDOW; d += 1) {
      low = Math.min(low, track.sample(s + d).pos.y);
    }
    return { ...spec, s, drop: crest - low };
  });
}

/** Built lip height in metres, by jump kind. A crest needs only a token lip; a kicker is built. */
export const JUMP_LIP: Record<JumpKind, number> = { crest: 0.8, kicker: 1.25 };

const registered = new WeakMap<TrackDef, Map<number, JumpKind>>();

/**
 * Records where a stage's jumps are, so `createTrack` can build a lip of the right height
 * without `TrackControlPoint.jump` having to carry the kind.
 */
export function registerJumps(def: TrackDef, specs: JumpSpec[]): void {
  const byPoint = new Map<number, JumpKind>();
  for (const spec of specs) byPoint.set(spec.point, spec.kind);
  registered.set(def, byPoint);
}

/** Lip height in metres for a control point, or 0 when it is not a jump. */
export function jumpLip(def: TrackDef, point: number): number {
  const kind = registered.get(def)?.get(point);
  if (kind) return JUMP_LIP[kind];
  return def.controlPoints[point]?.jump ? JUMP_LIP.kicker : 0;
}
