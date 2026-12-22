/**
 * Prop collisions, pure and fixed-step. The car is one forgiving circle: at 4 m long
 * a single 1.1 m radius lets a corner clip a trunk without stopping the car dead.
 */

export type ColliderKind = 'solid' | 'smash';

/** The collider contract shared by the world grid and this resolver. */
export interface CollideCircle {
  readonly x: number;
  readonly z: number;
  readonly r: number;
  readonly kind: ColliderKind;
  /** World Y of the prop's base. */
  readonly y: number;
  /** Metres above the base at which the car flies clear. */
  readonly height: number;
  /**
   * Smash only: fraction of the car's speed kept on impact, overriding
   * `COLLIDE.smash.speedKeep`. Deep snow scrubs more than a marker pole.
   */
  readonly keep?: number;
}

/** The mutable part of a car a hit touches. */
export interface HitBody {
  x: number;
  z: number;
  y: number;
  vx: number;
  vz: number;
}

export interface HitResult {
  kind: ColliderKind;
  /** Speed into the prop along the contact normal, m/s. */
  strength: number;
  x: number;
  z: number;
  /** Signed heading change a head-on hit asks for, radians; 0 or absent otherwise. */
  deflect?: number;
}

/** Radius of the car's collision circle, metres. */
export const CAR_RADIUS = 1.1;

/**
 * The research's §5 constants (80% of normal killed, 60% tangential kept) produce a
 * 20% / 60% *outcome*, which is a near-stop head-on and a 40% loss on a graze — the
 * opposite of its own "head-on about half, glancing nothing". These are tuned to the
 * stated outcomes instead.
 */
export const COLLIDE = {
  solid: {
    normalKeep: 0.45,
    tangentKeep: 0.94,
    /** cos of the angle from head-on inside which a hit deflects instead of reversing. */
    headOnCos: Math.cos((35 * Math.PI) / 180),
    /** Most a head-on hit may turn the nose toward the escape tangent, radians. */
    deflectYaw: (30 * Math.PI) / 180,
    /** Seconds of reduced grip after a real hit. */
    gripFlash: 0.3,
    /** Seconds the handling model lets the bounce run backwards (it has no reverse gear). */
    recoilTime: 0.5,
  },
  smash: {
    speedKeep: 0.9,
  },
  /** Impacts slower than this still push out, but raise no event. */
  minStrength: 0.5,
} as const;

/**
 * Resolves one car circle against one prop circle: pushes the car out of the prop and
 * rewrites its velocity. Returns whether the car overlapped the prop at all; `out` is
 * only meaningful for a real impact (strength above `COLLIDE.minStrength`).
 */
export function resolveCollision(body: HitBody, prop: CollideCircle, out: HitResult): boolean {
  if (body.y > prop.y + prop.height) return false;

  const dx = body.x - prop.x;
  const dz = body.z - prop.z;
  const reach = CAR_RADIUS + prop.r;
  const d2 = dx * dx + dz * dz;
  if (d2 >= reach * reach) return false;

  const d = Math.sqrt(d2);
  let nx: number;
  let nz: number;
  if (d > 1e-4) {
    nx = dx / d;
    nz = dz / d;
  } else {
    // Dead centre: push back the way the car came, never through the prop.
    const speed = Math.hypot(body.vx, body.vz);
    nx = speed > 1e-4 ? -body.vx / speed : 0;
    nz = speed > 1e-4 ? -body.vz / speed : 1;
  }

  body.x = prop.x + nx * reach;
  body.z = prop.z + nz * reach;

  const vn = body.vx * nx + body.vz * nz;
  const into = vn < 0 ? -vn : 0;
  let deflect = 0;

  if (prop.kind === 'solid') {
    if (into > 0) {
      const speed = Math.hypot(body.vx, body.vz);
      if (speed > 1e-4 && into >= speed * COLLIDE.solid.headOnCos) {
        // Head-on: a bounce straight back just drives the car into the same trunk again.
        // Send the kept speed along the trunk instead, on the side the car is already
        // sliding to, and ask for the nose to follow so the throttle can pick the car up.
        const vtx = body.vx - vn * nx;
        const vtz = body.vz - vn * nz;
        const kept = Math.hypot(
          Math.hypot(vtx, vtz) * COLLIDE.solid.tangentKeep,
          into * COLLIDE.solid.normalKeep,
        );
        let tx = -nz;
        let tz = nx;
        if (body.vx * tx + body.vz * tz < 0) {
          tx = -tx;
          tz = -tz;
        }
        body.vx = tx * kept;
        body.vz = tz * kept;
        // The caller owns the heading, so it turns the car over the recoil window.
        deflect = Math.atan2(tx, tz);
      } else {
        const tx = body.vx - vn * nx;
        const tz = body.vz - vn * nz;
        body.vx = tx * COLLIDE.solid.tangentKeep + nx * into * COLLIDE.solid.normalKeep;
        body.vz = tz * COLLIDE.solid.tangentKeep + nz * into * COLLIDE.solid.normalKeep;
      }
    }
  } else {
    const keep = prop.keep ?? COLLIDE.smash.speedKeep;
    body.vx *= keep;
    body.vz *= keep;
  }

  out.kind = prop.kind;
  out.strength = into;
  out.x = prop.x;
  out.z = prop.z;
  out.deflect = deflect;
  return true;
}
