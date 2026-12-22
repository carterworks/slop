import type { HitResult } from '../car/collide';
import type { CarEffects } from '../car/effects';
import type { CarPose } from '../car/pose';
import { HANDLING } from '../car/physics';
import type { Audio } from './audio';
import type { CameraRig } from './cameraRig';
import type { HitWord, Overlay } from './overlay';
import type { PlayerEvents } from './player';

/** Car half-length plus half a puff, as a fraction of the short screen side. */
const HIT_CLEARANCE = 0.17;
/** A hit pinned against a trunk must not buzz the camera every substep. */
const IMPACT_COOLDOWN = 0.12;
/** Words are captions: two inside 0.24 s read as a stutter, not a hit. */
const WORD_COOLDOWN = 0.24;

const LAND_HARD_SHAKE = 2;
const LAND_HARD_SHAKE_SECONDS = 0.09;
const LAND_HARD_STOP_MS = 45;
const LAND_SOFT_SHAKE = 1;
const LAND_SOFT_SHAKE_SECONDS = 0.06;
const SOLID_SHAKE_SECONDS = 0.08;
/** Seconds of sustained slip before the SKREEE! caption. */
const SKID_WORD_SECONDS = 0.3;
/** Slip below this is a line, not a slide. */
const SKID_WORD_SLIP = 0.68;
/** A smash keeps its speed, so its thump reads lighter than a dead stop. */
const SMASH_THUMP = 0.6;
/** Debris is a handful of puffs, not a smoke screen. */
const SMASH_PUFFS_MIN = 4;
const SMASH_PUFFS_MAX = 6;
/** A clean exit worth lettering, in boostTarget units: below this is a nudge, not a burst. */
const BOOST_WORD_MIN = 0.25;
/** The burst is the reward: a firm kick, but it must not halve the road ahead. */
const BOOST_WORD_PUNCH = 0.25;

/**
 * Everything that reacts to an impact, in one place: camera shake, hit-stop and the
 * lettering puffs for landings, drifts and prop hits. Fed the player's events and the
 * pose each frame so `main.ts` only projects the points it fires at.
 */
export interface JuiceFrame {
  /** Wall-clock seconds this frame (juice timing is presentation, not simulation). */
  dt: number;
  pose: CarPose;
  /** The player's aggregated events, or null while the autopilot drives. */
  events: PlayerEvents | null;
  /** Whether the handling model considers the car to be drifting this frame. */
  drifting: boolean;
  /** Drift-exit boost intensity, 0..1. */
  boost: number;
  /** Boost target, 0..1: a clean exit jumps it by the burst. */
  boostTarget: number;
  /** Speed / road top speed. */
  speedFrac: number;
  /** Car centre in NDC. */
  carX: number;
  carY: number;
  /** Prop hit point in NDC; only read when `events.hit` is set. */
  hitX: number;
  hitY: number;
  /** Overlay CSS size, so a hit word clears the car by the same screen fraction. */
  cssW: number;
  cssH: number;
}

export interface Juice {
  update(frame: JuiceFrame): void;
  /** Drops the pending words and timers so nothing crosses a restart or a map switch. */
  reset(): void;
}

/** Solid hits shake up to 2 cels; `strength` is the speed into the prop, m/s. */
export function solidShake(strength: number): number {
  return Math.min(2, Math.max(0, strength) / 8);
}

/**
 * Hit-stop is a punctuation mark: 30 ms for a real solid hit, 20 ms for a smash (the car
 * keeps its speed through one), none for a graze or a slow nudge.
 */
export function impactHitStop(hit: HitResult): number {
  if (hit.kind === 'smash') return 20;
  return hit.strength > 8 ? 30 : 0;
}

export function hitWord(kind: HitResult['kind']): HitWord {
  return kind === 'smash' ? 'KRAK!' : 'THWACK!';
}

/**
 * Centre of a hit word, in NDC: pushed out from the car along car -> prop until it clears
 * the hero's silhouette. A head-on prop projects onto the car, so its raw point is never
 * used; dead-centre goes straight up.
 */
export function hitAnchor(
  carX: number,
  carY: number,
  propX: number,
  propY: number,
  cssW: number,
  cssH: number,
  out: { x: number; y: number },
): void {
  const halfW = cssW * 0.5;
  const halfH = cssH * 0.5;
  const dx = (propX - carX) * halfW;
  const dy = (propY - carY) * halfH;
  const len = Math.hypot(dx, dy);
  const min = Math.min(cssW, cssH) * HIT_CLEARANCE;
  if (len >= min) {
    out.x = propX;
    out.y = propY;
    return;
  }
  const ux = len > 1e-3 ? dx / len : 0;
  const uy = len > 1e-3 ? dy / len : 1;
  out.x = carX + (ux * min) / halfW;
  out.y = carY + (uy * min) / halfH;
}

/**
 * `effects` is a getter because a map switch rebuilds the car effects while the juice
 * object outlives the session; it may return null until the first session exists.
 */
export type JuiceEffects = () => Pick<CarEffects, 'burst'> | null;

export function createJuice(
  cameraRig: CameraRig,
  overlay: Overlay,
  audio?: Pick<Audio, 'thump'>,
  effects?: JuiceEffects,
): Juice {
  let wasDrifting = false;
  let wasAirborne = false;
  let wasBoostTarget = 0;
  let airTime = 0;
  let slipTime = 0;
  let impactWait = 0;
  let wordWait = 0;
  const anchor = { x: 0, y: 0 };

  function update(f: JuiceFrame): void {
    const { pose, events, dt } = f;
    impactWait = Math.max(0, impactWait - dt);
    wordWait = Math.max(0, wordWait - dt);

    // Launch and touchdown words come from the pose, so the autopilot prototype keeps
    // its exhaust puffs even though it has no player events.
    if (pose.airborne && !wasAirborne) {
      overlay.fire('VRRROOM!', Math.max(0.5, f.speedFrac), f.carX, f.carY + 0.2);
    }
    if (pose.justLanded) {
      overlay.fire('WHAM!', Math.min(1.25, 0.4 + airTime * 0.9), f.carX, f.carY + 0.1);
      audio?.thump(pose.impact);
      airTime = 0;
    } else if (pose.airborne) {
      airTime += dt;
    }
    wasAirborne = pose.airborne;

    slipTime = !pose.airborne && pose.slip > SKID_WORD_SLIP ? slipTime + dt : 0;
    if (slipTime > SKID_WORD_SECONDS) {
      overlay.fire('SKREEE!', pose.slip, f.carX, f.carY + 0.24);
      slipTime = 0;
    }

    // The boost target jumps only on a clean drift exit; comparing it, not `boost`, keeps
    // the attack curve from firing more than once per burst.
    const jump = f.boostTarget - wasBoostTarget;
    wasBoostTarget = f.boostTarget;
    if (jump >= BOOST_WORD_MIN && f.boost > 0) {
      overlay.fire('VRRROOM!', jump * HANDLING.boostMax, f.carX, f.carY);
      cameraRig.punch(BOOST_WORD_PUNCH);
    }

    if (!events) {
      wasDrifting = false;
      return;
    }

    if (f.drifting && !wasDrifting) cameraRig.punch();
    wasDrifting = f.drifting;

    if (events.landed) {
      if (events.hard) {
        cameraRig.shake(LAND_HARD_SHAKE, LAND_HARD_SHAKE_SECONDS);
        cameraRig.hitStop(LAND_HARD_STOP_MS);
      } else {
        cameraRig.shake(LAND_SOFT_SHAKE, LAND_SOFT_SHAKE_SECONDS);
      }
    }

    const hit = events.hit;
    if (!hit || impactWait > 0) return;
    impactWait = IMPACT_COOLDOWN;

    const stop = impactHitStop(hit);
    if (stop > 0) cameraRig.hitStop(stop);
    if (hit.kind === 'solid') cameraRig.shake(solidShake(hit.strength), SOLID_SHAKE_SECONDS);
    audio?.thump(hit.kind === 'smash' ? hit.strength * SMASH_THUMP : hit.strength);

    if (hit.kind === 'smash') {
      // Debris belongs to the impact, not the caption: a pinned word must not hide it.
      const puffs = Math.round(
        SMASH_PUFFS_MIN +
          (SMASH_PUFFS_MAX - SMASH_PUFFS_MIN) *
            Math.min(1, Math.max(0, hit.strength / 12)),
      );
      effects?.()?.burst(hit.x, hit.z, puffs, hit.strength);
    }

    if (wordWait > 0) return;
    wordWait = WORD_COOLDOWN;
    hitAnchor(f.carX, f.carY, f.hitX, f.hitY, f.cssW, f.cssH, anchor);
    const strength = hit.kind === 'smash' ? 0.7 : Math.min(1.2, 0.35 + hit.strength / 20);
    overlay.puff(hitWord(hit.kind), strength, anchor.x, anchor.y);
  }

  function reset(): void {
    wasDrifting = false;
    wasAirborne = false;
    airTime = 0;
    slipTime = 0;
    impactWait = 0;
    wordWait = 0;
  }

  return { update, reset };
}
