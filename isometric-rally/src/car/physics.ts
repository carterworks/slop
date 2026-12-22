/**
 * Player ground handling: a slip-angle / two-force model at a fixed 120 Hz.
 * Forward is (sin θ, 0, cos θ) and right is cross(forward, +Y), matching the
 * track basis; a positive steer therefore *decreases* the heading.
 */

export const FIXED_DT = 1 / 120;
export const MAX_SUBSTEPS = 8;

const DEG = Math.PI / 180;

const clamp = (v: number, lo: number, hi: number) =>
  v < lo ? lo : v > hi ? hi : v;

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Fraction of a change that lands in one step, for a target ~95% in `seconds`. */
const ease = (seconds: number, dt: number) => 1 - Math.exp((-3 * dt) / seconds);

export type SurfaceKind = 'road' | 'shoulder' | 'deep';

export interface DriveInput {
  throttle: number;
  /** -1..1; +1 steers toward the car's right. */
  steer: number;
  brake: number;
}

export interface CarState {
  /** Ground-contact point in world metres; y/vy belong to the jump task. */
  x: number;
  z: number;
  y: number;
  vy: number;
  /** Nose direction; forward = (sin heading, 0, cos heading). */
  heading: number;
  vx: number;
  vz: number;
  /** Applied heading rate, rad/s. Negative while turning right. */
  yawRate: number;
  drifting: boolean;
  /** 0..1, eased; drives the assist fade and the grip mix. */
  driftBlend: number;
  /** Signed slip angle, radians: + means the velocity sits to the car's right. */
  slip: number;
  /** Banked drift charge, 0..1; a clean drift exit spends it on `boost`. */
  driftCharge: number;
  /** Drift-exit boost intensity, 0..1, for juice, audio and HUD. */
  boost: number;
  airborne: boolean;
  /** Seconds of post-landing grace left, during which no lip can launch the car. */
  landTimer: number;
  /** Seconds of half-grip left after a sloppy landing. */
  landGripTimer: number;
  /** Seconds of reduced grip left after a solid prop hit. */
  hitGripTimer: number;
  /** Seconds of reverse allowed after a solid prop hit; without it the forward clamp eats the bounce. */
  recoilTimer: number;
  /** Integration state owned by stepCar; callers must not write these. */
  flickBlend: number;
  flickTimer: number;
  /** Steer last seen: the flick gate reads its rise, not its level. */
  prevSteer: number;
  /** Seconds at near-full lock; a deliberate hold breaks traction. */
  flickLockTimer: number;
  liftTimer: number;
  prevThrottle: number;
  /** Boost intensity the burst is easing toward; owned by stepCar. */
  boostTarget: number;
  /** Set once a slide passes the spin threshold; a spun drift pays nothing. */
  driftPeaked: boolean;
}

export const HANDLING = {
  /** m/s, per surface. */
  topSpeed: { road: 28, shoulder: 24.5, deep: 17.5 },
  /** m/s² saturating: dvf/dt = accel · throttle · (1 − vf/vmax). */
  accel: 14,
  brake: 18,
  /** s⁻¹ exponential, throttle released. */
  coastDrag: 0.35,
  /** m/s² extra while coasting in deep dirt. */
  deepDrag: 3.5,
  /** s⁻¹ per m/s of sideways speed (§2's "tiny scrub"); §1's ×g form drags a drift to a crawl. */
  scrub: 0.12,
  /** rad/s at zero forward speed. */
  yawRate: 3.2,
  /** m/s added to vf in the yaw-rate denominator. */
  yawSpeed: 9,
  /** Yaw-rate multiplier while fully drifting. */
  driftYaw: 1.25,
  /** m/s² of lateral grip: a gripped car's yaw is capped at this / speed, so full lock
   *  at 28 m/s washes wide instead of holding 2 g. A committed drift is exempt. */
  maxLatAccel: 13,
  /** m/s the grip cap starts to bite, and the band over which it fades in fully. */
  gripCapSpeed: 12,
  gripCapRamp: 4,
  /** m/s below which steering authority fades, so a parked car cannot pirouette. */
  lowSpeedYaw: 1.6,
  grip: { road: 7, shoulder: 5, deep: 2.8 },
  /** §2's flick grip: at §1's 2.6 a full-lock drift settles at ~27°, past the 15–25° sweet spot. */
  driftGrip: 3.0,
  driftEnter: 8 * DEG,
  driftExit: 4 * DEG,
  driftEnterSpeed: 9,
  driftExitSpeed: 5,
  /** Seconds to ~95% of the change; the grip must never snap. */
  driftEaseIn: 0.3,
  driftEaseOut: 0.5,
  assistGain: 1.8,
  assistClamp: 0.4,
  flickSpeed: 10,
  /** A steer that rises this much within this long is a flick, not a steady bend. */
  flickDelta: 0.6,
  flickDeltaSeconds: 0.12,
  /** A deliberate near-full lock held this long also breaks traction. */
  flickLock: 0.9,
  flickLockHold: 0.15,
  flickGrip: 2.4,
  /** Seconds for the flick grip to reach flickGrip. */
  flickSnap: 0.15,
  /** Seconds the car stays unsettled after the wheel is released. */
  flickHold: 0.4,
  liftSteer: 0.4,
  liftSpeed: 12,
  liftGripDrop: 0.5,
  liftHold: 0.3,
  liftEase: 0.1,
  spinAngle: 45 * DEG,
  spinGripScale: 0.3,
  /** m/s below which the heading realigns to the velocity. */
  alignSpeed: 5,
  alignRate: 6,
  steerTauIn: 0.06,
  steerTauOut: 0.04,
  /** s⁻¹ of air grip: barely any, so an airborne car keeps its momentum. */
  airGrip: 0.15,
  /** Air yaw authority as a fraction of the ground authority (§4's slow twist). */
  airYaw: 0.3,
  /** Grip multiplier while `landGripTimer` runs, after a sloppy landing. */
  landGripScale: 0.5,
  /** Grip multiplier while `hitGripTimer` runs, after clipping a trunk or rock. */
  hitGripScale: 0.55,
  /** m/s of reverse a collision bounce may carry while `recoilTimer` runs. */
  recoilSpeed: 12,
  /** m/s below which a slide banks no drift charge. */
  driftChargeSpeed: 12,
  /** Slip angle that banks charge at the full rate. */
  driftChargeAngle: 20 * DEG,
  /** Seconds of full-rate drift for a full charge. */
  driftChargeSeconds: 1.5,
  /** m/s of burst at full charge, before the cap. */
  boostPerCharge: 6,
  /** m/s cap on the burst; the allowed overspeed at full intensity. */
  boostMax: 4.5,
  /** Seconds for the burst to reach ~95% of its target. */
  boostAttack: 0.15,
  /** Seconds for the burst intensity to decay to ~5%. */
  boostDecay: 0.8,
  /** Extra top speed at full boost intensity, as a fraction. */
  boostOverspeed: 0.14,
  /** s⁻¹ the burst's own overspeed bleeds away once the allowance falls back. */
  boostSettle: 6,
} as const;

export function createCarState(x: number, z: number, heading: number): CarState {
  return {
    x,
    z,
    y: 0,
    vy: 0,
    heading,
    vx: 0,
    vz: 0,
    yawRate: 0,
    drifting: false,
    driftBlend: 0,
    slip: 0,
    driftCharge: 0,
    boost: 0,
    airborne: false,
    landTimer: 0,
    landGripTimer: 0,
    hitGripTimer: 0,
    recoilTimer: 0,
    flickBlend: 0,
    flickTimer: 0,
    prevSteer: 0,
    flickLockTimer: 0,
    liftTimer: 0,
    prevThrottle: 0,
    boostTarget: 0,
    driftPeaked: false,
  };
}

export function stepCar(
  s: CarState,
  input: DriveInput,
  surface: SurfaceKind,
  dt: number,
): void {
  if (!(dt > 0)) return;
  if (dt > 0.1) dt = 0.1;

  const throttle = clamp(input.throttle, 0, 1);
  const brake = clamp(input.brake, 0, 1);
  const steer = clamp(input.steer, -1, 1);

  const sinH = Math.sin(s.heading);
  const cosH = Math.cos(s.heading);
  const fx = sinH;
  const fz = cosH;
  const rx = -cosH;
  const rz = sinH;

  const vf = s.vx * fx + s.vz * fz;
  const vl = s.vx * rx + s.vz * rz;
  const alpha = Math.atan2(vl, Math.max(vf, 4));
  const absAlpha = Math.abs(alpha);
  const speed = Math.hypot(s.vx, s.vz);
  const steerAbs = Math.abs(steer);

  const wasDrifting = s.drifting;
  if (!s.drifting) {
    if (absAlpha > HANDLING.driftEnter && vf > HANDLING.driftEnterSpeed) {
      s.drifting = true;
    }
  } else if (absAlpha < HANDLING.driftExit || vf < HANDLING.driftExitSpeed) {
    s.drifting = false;
  }
  s.driftBlend +=
    ((s.drifting ? 1 : 0) - s.driftBlend) *
    ease(s.drifting ? HANDLING.driftEaseIn : HANDLING.driftEaseOut, dt);

  // A committed slide banks charge; a clean, spin-free exit spends it on a burst.
  // A sloppy landing, a hit or deep dirt forfeits whatever was banked.
  if (s.drifting) {
    if (absAlpha > HANDLING.spinAngle) {
      s.driftPeaked = true;
      s.driftCharge = 0;
    } else if (!s.airborne && vf > HANDLING.driftChargeSpeed) {
      s.driftCharge = Math.min(
        1,
        s.driftCharge +
          clamp(absAlpha / HANDLING.driftChargeAngle, 0, 1) *
            (dt / HANDLING.driftChargeSeconds),
      );
    }
  }
  if (
    surface === 'deep' ||
    s.landGripTimer > 0 ||
    s.hitGripTimer > 0 ||
    s.recoilTimer > 0
  ) {
    s.driftCharge = 0;
  }
  if (wasDrifting && !s.drifting) {
    const clean =
      s.driftCharge > 0 &&
      !s.driftPeaked &&
      absAlpha <= HANDLING.driftExit &&
      vf > HANDLING.driftChargeSpeed;
    if (clean) {
      const burst = Math.min(
        s.driftCharge * HANDLING.boostPerCharge,
        HANDLING.boostMax,
      );
      s.boostTarget = Math.max(s.boostTarget, burst / HANDLING.boostMax);
    }
    s.driftCharge = 0;
    s.driftPeaked = false;
  } else if (!s.drifting) {
    // A respawn clears `drifting` without an exit, so a stale bank must not linger.
    s.driftCharge = Math.max(0, s.driftCharge - dt / 0.5);
  }

  let boostGain = 0;
  if (s.boostTarget > 0 || s.boost > 0) {
    s.boostTarget *= Math.exp((-3 * dt) / HANDLING.boostDecay);
    // Snap the last 0.5% so the tail settles exactly back onto the top speed.
    if (s.boostTarget < 5e-3) s.boostTarget = 0;
    const boostBefore = s.boost;
    s.boost += (s.boostTarget - s.boost) * ease(HANDLING.boostAttack, dt);
    s.boost = clamp(s.boost, 0, 1);
    // Only the rise adds speed: the decay is a shrinking top-speed allowance, not a brake.
    boostGain = Math.max(0, (s.boost - boostBefore) * HANDLING.boostMax);
  }

  const steerStep = steer - s.prevSteer;
  s.prevSteer = steer;
  // Only a rise in the direction the wheel is being turned is a flick; a fast return
  // to centre is how a drift is exited, not entered.
  const rise = steerStep * steer > 0 ? Math.abs(steerStep) : 0;
  if (steerAbs >= HANDLING.flickLock) s.flickLockTimer += dt;
  else s.flickLockTimer = 0;
  const flicking =
    rise > HANDLING.flickDelta * (dt / HANDLING.flickDeltaSeconds) ||
    s.flickLockTimer >= HANDLING.flickLockHold;
  if (flicking && vf > HANDLING.flickSpeed) {
    s.flickTimer = HANDLING.flickHold;
  } else if (s.flickTimer > 0) {
    s.flickTimer = Math.max(0, s.flickTimer - dt);
  }
  s.flickBlend +=
    ((s.flickTimer > 0 ? 1 : 0) - s.flickBlend) *
    ease(HANDLING.flickSnap, dt);

  if (
    s.prevThrottle > 0.1 &&
    throttle <= 0.1 &&
    steerAbs > HANDLING.liftSteer &&
    vf > HANDLING.liftSpeed
  ) {
    s.liftTimer = HANDLING.liftHold;
  } else if (s.liftTimer > 0) {
    s.liftTimer = Math.max(0, s.liftTimer - dt);
  }
  s.prevThrottle = throttle;

  const baseGrip = HANDLING.grip[surface];
  let grip = baseGrip + (HANDLING.driftGrip - baseGrip) * s.driftBlend;
  if (s.flickBlend > 0) {
    grip += (HANDLING.flickGrip - grip) * s.flickBlend;
  }
  if (s.liftTimer > 0) {
    const ramp = Math.min(
      1,
      (HANDLING.liftHold - s.liftTimer) / HANDLING.liftEase,
      s.liftTimer / HANDLING.liftEase,
    );
    grip *= 1 - HANDLING.liftGripDrop * Math.max(0, ramp);
  }
  if (absAlpha > HANDLING.spinAngle) grip *= HANDLING.spinGripScale;
  if (s.airborne) grip = HANDLING.airGrip;
  if (s.landGripTimer > 0) {
    grip *= HANDLING.landGripScale;
    s.landGripTimer = Math.max(0, s.landGripTimer - dt);
  }
  if (s.hitGripTimer > 0) {
    grip *= HANDLING.hitGripScale;
    s.hitGripTimer = Math.max(0, s.hitGripTimer - dt);
  }
  if (s.recoilTimer > 0) s.recoilTimer = Math.max(0, s.recoilTimer - dt);

  const assist = clamp(
    -HANDLING.assistGain * alpha,
    -HANDLING.assistClamp,
    HANDLING.assistClamp,
  );
  const steerEff = clamp(steer + assist * s.driftBlend, -1, 1);

  const authority = clamp(speed / HANDLING.lowSpeedYaw, 0, 1);
  const yawMul =
    (1 + (HANDLING.driftYaw - 1) * s.driftBlend) *
    (s.airborne ? HANDLING.airYaw : 1);
  let yawRate =
    -steerEff *
    HANDLING.yawRate *
    (1 / (1 + Math.max(vf, 0) / HANDLING.yawSpeed)) *
    yawMul *
    authority;

  // A tyre can only pull maxLatAccel sideways, so a gripped car's yaw is capped at
  // maxLatAccel / speed and full lock at top speed understeers wide. The cap fades in
  // with speed and out with driftBlend: a committed slide keeps the uncapped driftYaw,
  // which is the only way to carry speed through a bend.
  const capYaw = HANDLING.maxLatAccel / Math.max(speed, 1);
  const capWeight =
    (1 - s.driftBlend) *
    clamp((speed - HANDLING.gripCapSpeed) / HANDLING.gripCapRamp, 0, 1);
  const gripScale = clamp(Math.abs(yawRate), 0, capYaw) / Math.max(Math.abs(yawRate), 1e-6);
  yawRate *= 1 - capWeight * (1 - gripScale);

  // Grip turns the velocity toward the nose rather than deleting the sideways
  // component: the friction force is reapplied along the velocity (§2), so a
  // drift costs speed through the scrub below, not through the slide itself.
  const nextVl = vl * Math.exp(-grip * dt);
  const speed2 = vf * vf + vl * vl;

  let nextVf =
    vf > 0 ? Math.sqrt(Math.max(0, speed2 - nextVl * nextVl)) : vf;
  // A solid hit may bounce the car backwards; the no-reverse clamp below would eat it
  // in one substep, so collisions open a short window with a reverse floor.
  const floor = s.recoilTimer > 0 ? -HANDLING.recoilSpeed : 0;
  // The burst's overspeed is a top-speed allowance, not just a one-off impulse: the
  // throttle has to chase it, or the base soft limiter eats the surge in a few steps.
  const topSpeed =
    HANDLING.topSpeed[surface] * (1 + HANDLING.boostOverspeed * s.boost);
  if (!s.airborne) {
    if (brake > 0) {
      const brakeStep = HANDLING.brake * brake * dt;
      nextVf =
        nextVf > 0 ? Math.max(0, nextVf - brakeStep) : Math.min(0, nextVf + brakeStep);
    } else if (throttle > 0) {
      nextVf += throttle * HANDLING.accel * (1 - nextVf / topSpeed) * dt;
    } else {
      nextVf *= Math.exp(-HANDLING.coastDrag * dt);
      if (surface === 'deep') nextVf = Math.max(floor, nextVf - HANDLING.deepDrag * dt);
    }
  }
  // Tyres cannot scrub in the air: an airborne car keeps its momentum (and its slide).
  if (!s.airborne) {
    nextVf = Math.max(nextVf - HANDLING.scrub * Math.abs(nextVl) * dt, floor);
    nextVf += boostGain;
    // Only the burst's own overspeed is pulled back: a clean landing's 8% bonus is
    // left to the throttle's soft top-speed limit, as before.
    const ceiling = topSpeed;
    if (s.boost > 0 && nextVf > ceiling) {
      nextVf = ceiling + (nextVf - ceiling) * Math.exp(-HANDLING.boostSettle * dt);
    }
  }

  s.vx = fx * nextVf + rx * nextVl;
  s.vz = fz * nextVf + rz * nextVl;
  s.x += s.vx * dt;
  s.z += s.vz * dt;

  let turn = yawRate * dt;
  if (!s.airborne) {
    const align = clamp(1 - nextVf / HANDLING.alignSpeed, 0, 1);
    // Never chase the velocity with a negative forward speed: that is a recoil, and
    // realigning to it would spin the car around on a head-on hit.
    if (align > 0 && nextVf > 0 && speed > 0.05) {
      const delta = wrapAngle(Math.atan2(s.vx, s.vz) - (s.heading + turn));
      turn += delta * (1 - Math.exp(-HANDLING.alignRate * align * dt));
    }
  }
  s.heading = wrapAngle(s.heading + turn);
  s.yawRate = turn === 0 ? 0 : turn / dt;

  const sinN = Math.sin(s.heading);
  const cosN = Math.cos(s.heading);
  const nvf = s.vx * sinN + s.vz * cosN;
  const nvl = s.vx * -cosN + s.vz * sinN;
  s.slip = Math.atan2(nvl, Math.max(nvf, 4));
}

export interface Stepper {
  /** Runs the fixed-rate substeps for a frame; returns how many ran. */
  advance(
    s: CarState,
    input: DriveInput,
    surface: SurfaceKind,
    frameDt: number,
  ): number;
}

export function createStepper(): Stepper {
  let acc = 0;
  let steer = 0;
  const smoothed: DriveInput = { throttle: 0, steer: 0, brake: 0 };

  return {
    advance(s, input, surface, frameDt) {
      acc += Math.min(Math.max(frameDt, 0), MAX_SUBSTEPS * FIXED_DT);
      let n = 0;
      while (acc >= FIXED_DT - 1e-9 && n < MAX_SUBSTEPS) {
        const target = clamp(input.steer, -1, 1);
        const tau =
          Math.abs(target) < Math.abs(steer)
            ? HANDLING.steerTauOut
            : HANDLING.steerTauIn;
        steer += (target - steer) * (1 - Math.exp(-FIXED_DT / tau));
        smoothed.throttle = input.throttle;
        smoothed.brake = input.brake;
        smoothed.steer = steer;
        stepCar(s, smoothed, surface, FIXED_DT);
        acc -= FIXED_DT;
        n++;
      }
      if (acc < 0) acc = 0;
      return n;
    },
  };
}
