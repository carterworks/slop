import type { CarState } from './physics';
import type { SurfaceSample } from './surface';

export const GRAVITY = 13;

const DEG = Math.PI / 180;

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

export const LANDING = {
  /** Slip below this is a clean landing. */
  cleanSlip: 10 * DEG,
  /**
   * Slip above this is sloppy; between the two is neutral. Sits near the top of the
   * drift's 15–25° sweet spot, so a slide held off a lip lands sloppy.
   */
  sloppySlip: 20 * DEG,
  cleanSpeed: 1.08,
  sloppySpeed: 0.8,
  sloppyGripTime: 0.4,
  /**
   * |vy| at touchdown that counts as a hard landing (hit-stop / thump). Above
   * every authored landing in the lapSim runs at the 28 m/s road top speed
   * (crest 10.3, kicker 9.8 m/s), so only a real drop reads as hard.
   */
  hardImpact: 11,
  /** Seconds after touchdown in which the ground cannot launch the car again. */
  grace: 0.2,
} as const;

/** How far off the centreline the landing assist still reads the road tangent. */
const ALIGN_RANGE = 6;
/** Fraction of the remaining angle the assist aims to remove over one tau. */
const ALIGN_BLEND = 0.3;
const ALIGN_TAU = 0.4;
/** Larger nose-vs-road errors belong to the driver: a slide carried off a lip must survive. */
const ALIGN_MAX_ANGLE = 15 * DEG;

export interface VerticalEvents {
  launched: boolean;
  landed: boolean;
  landing: 'clean' | 'neutral' | 'sloppy' | null;
  /** |vy| at touchdown, m/s. */
  impact: number;
  /** |vy| at touchdown above `LANDING.hardImpact`. */
  hard: boolean;
}

export function createVerticalEvents(): VerticalEvents {
  return { launched: false, landed: false, landing: null, impact: 0, hard: false };
}

function resetEvents(ev: VerticalEvents): void {
  ev.launched = false;
  ev.landed = false;
  ev.landing = null;
  ev.impact = 0;
  ev.hard = false;
}

/**
 * Ground height change along the velocity, from the surface normal:
 * normal ∝ (−∂h/∂x, 1, −∂h/∂z), so dh/dt = −(nx·vx + nz·vz) / ny.
 */
function groundVerticalSpeed(s: CarState, surf: SurfaceSample): number {
  const ny = surf.normalY || 1;
  return -(surf.normalX * s.vx + surf.normalZ * s.vz) / ny || 0;
}

/** Vertical curvature of the path the car is actually taking, not just the centreline. */
function curvatureAlong(s: CarState, surf: SurfaceSample, speed: number): number {
  if (speed < 1e-6) return 0;
  const along = (s.vx * surf.tangentX + s.vz * surf.tangentZ) / speed;
  return surf.roadCurvatureY * along * along;
}

/** Landing assist: ease the nose toward the road while the car is close to it. */
function alignToRoad(s: CarState, surf: SurfaceSample, dt: number): void {
  if (Math.abs(surf.lateral) > ALIGN_RANGE) return;
  const tangent = Math.atan2(surf.tangentX, surf.tangentZ);
  const delta = wrapAngle(tangent - s.heading);
  if (Math.abs(delta) > ALIGN_MAX_ANGLE) return;
  const ease = ALIGN_BLEND * (1 - Math.exp(-dt / ALIGN_TAU));
  s.heading = wrapAngle(s.heading + delta * ease);
}

function land(s: CarState, surf: SurfaceSample, ev: VerticalEvents): void {
  const impact = Math.abs(s.vy);
  s.y = surf.height;
  s.vy = groundVerticalSpeed(s, surf);
  s.airborne = false;
  s.landTimer = LANDING.grace;
  ev.landed = true;
  ev.impact = impact;
  ev.hard = impact > LANDING.hardImpact;

  const slip = Math.abs(s.slip);
  if (slip < LANDING.cleanSlip) {
    ev.landing = 'clean';
    s.vx *= LANDING.cleanSpeed;
    s.vz *= LANDING.cleanSpeed;
  } else if (slip > LANDING.sloppySlip) {
    ev.landing = 'sloppy';
    s.vx *= LANDING.sloppySpeed;
    s.vz *= LANDING.sloppySpeed;
    s.landGripTimer = LANDING.sloppyGripTime;
  } else {
    ev.landing = 'neutral';
  }
}

/**
 * One fixed substep of vertical motion, after `stepCar` and the surface query.
 * `s.y` still holds the previous substep's ground height, so the launch step can
 * start from the lip rather than the ground that has already fallen away below it.
 */
export function stepVertical(
  s: CarState,
  surf: SurfaceSample,
  dt: number,
  ev: VerticalEvents,
): void {
  resetEvents(ev);
  if (!(dt > 0)) return;
  if (dt > 0.1) dt = 0.1;

  if (s.landTimer > 0) s.landTimer = Math.max(0, s.landTimer - dt);

  const speed = Math.hypot(s.vx, s.vz);
  const groundVy = groundVerticalSpeed(s, surf);

  if (s.airborne) {
    s.vy -= GRAVITY * dt;
    s.y += s.vy * dt;
    if (s.y <= surf.height) {
      land(s, surf, ev);
    } else {
      alignToRoad(s, surf, dt);
    }
    return;
  }

  // Follow the ground until it bends away faster than gravity can pull the car
  // down. The required downward acceleration is v²·y″, and the ground must
  // already be below the car: a crest still ahead is not a launch, it is a climb.
  const falling = surf.height < s.y - 1e-6;
  const curvature = curvatureAlong(s, surf, speed);
  if (s.landTimer <= 0 && falling && curvature * speed * speed < -GRAVITY) {
    // Launch is detected a step past the apex, where the slope already points
    // down the drop face; carry the fastest ground speed still plausible after
    // one step of gravity (the autopilot's "last couple of metres").
    const launchVy = Math.max(s.vy, groundVy);
    s.airborne = true;
    s.vy = launchVy;
    s.y += launchVy * dt - 0.5 * GRAVITY * dt * dt;
    s.landGripTimer = 0;
    ev.launched = true;
    return;
  }

  s.y = surf.height;
  // The envelope remembers a ramp lip for ~0.2 s without ever inventing speed
  // on a flat: it decays at exactly the rate gravity would take it away.
  s.vy = Math.max(groundVy, s.vy - GRAVITY * dt) + 0;
}
