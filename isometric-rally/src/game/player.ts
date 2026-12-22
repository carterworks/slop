import * as THREE from 'three';
import {
  createCarState,
  FIXED_DT,
  HANDLING,
  MAX_SUBSTEPS,
  stepCar,
  type CarState,
  type DriveInput,
} from '../car/physics';
import { CAR_RADIUS, COLLIDE, resolveCollision, type HitResult } from '../car/collide';
import { createPose, type CarPose } from '../car/pose';
import {
  createSurfaceQuery,
  type SurfaceSample,
} from '../car/surface';
import {
  createVerticalEvents,
  stepVertical,
  type VerticalEvents,
} from '../car/vertical';
import type { TrackSample } from '../core/types';
import type { PropCollider } from '../world/colliders';
import type { World } from './world';

/**
 * Fixed-step vertical events plus the strongest prop impact of the frame. `hit` is a
 * reused object, valid until the next `update` — read it, don't keep it.
 */
export interface PlayerEvents extends VerticalEvents {
  hit: HitResult | null;
}

/**
 * Player-driven car: the same fixed-step handling and vertical model the autopilot
 * used, with a per-substep surface sample (the surface grade feeds the launch test, so
 * it cannot run once per frame), plus the CarPose the renderer and effects consume.
 */
export interface Player {
  readonly state: CarState;
  readonly pose: CarPose;
  /** Surface under the car at the last substep (or at the placement). Safe to read. */
  readonly sample: SurfaceSample;
  /** Vertical events aggregated over the whole frame, plus the strongest prop hit. */
  readonly events: PlayerEvents;
  update(frameDt: number, input: DriveInput, locked?: boolean): CarPose;
  /** Put the car on the centreline at arc length `s`, facing the tangent. */
  placeAt(s: number, speed: number): void;
}

const DEG = Math.PI / 180;
/** Slip angle that reads as fully sideways; the handling model's drift sweet spot tops out here. */
export const SLIP_REFERENCE = 25 * DEG;

const WHEEL_RADIUS = 0.33;
const TAU = Math.PI * 2;
/** Time constant of the head-on heading nudge: ~95% of it lands inside the recoil window. */
const DEFLECT_TAU = COLLIDE.solid.recoilTime / 3;

const BODY_ROLL_GAIN = 0.005;
const BODY_ROLL_LIMIT = 0.12;
const PITCH_ACCEL_GAIN = 0.004;
const PITCH_ACCEL_LIMIT = 0.05;
const PITCH_LIMIT = 0.35;
const AIR_PITCH_GAIN = 0.6;
const AIR_PITCH_LIMIT = 0.2;

const SUSPENSION_STIFFNESS = 90;
const SUSPENSION_DAMPING = 13;
const SUSPENSION_MIN = -0.1;
const SUSPENSION_MAX = 0.45;
const LANDING_SQUAT = 0.34;

const clamp = (v: number, lo: number, hi: number): number =>
  v < lo ? lo : v > hi ? hi : v;

const wrapAngle = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

const damp = (current: number, target: number, tau: number, dt: number): number =>
  current + (target - current) * (1 - Math.exp(-dt / tau));

/** 0..1 dust/skid intensity from the signed slip angle. */
export function slipIntensity(slip: number): number {
  return clamp(Math.abs(slip) / SLIP_REFERENCE, 0, 1);
}

/**
 * Body roll (CarPose space) from the lateral acceleration. buildCar applies it as
 * `rotation.z = -roll`, so a positive value tips the body to the car's left: a right
 * turn (negative yaw rate) leans the body out of the corner.
 */
export function bodyRoll(yawRate: number, speed: number): number {
  return clamp(-yawRate * speed * BODY_ROLL_GAIN, -BODY_ROLL_LIMIT, BODY_ROLL_LIMIT);
}

/**
 * Nose pitch (CarPose space, + = nose up) from the slope along the travel direction and
 * longitudinal acceleration; in the air it follows the vertical speed so a launch noses
 * up and a fall noses down.
 */
export function bodyPitch(
  verticalSpeed: number,
  speed: number,
  accel: number,
  airborne: boolean,
): number {
  if (airborne) {
    return clamp(
      Math.atan2(verticalSpeed, Math.max(speed, 8)) * AIR_PITCH_GAIN,
      -AIR_PITCH_LIMIT,
      AIR_PITCH_LIMIT,
    );
  }
  return clamp(
    Math.atan2(verticalSpeed, Math.max(speed, 1)) +
      clamp(accel * PITCH_ACCEL_GAIN, -PITCH_ACCEL_LIMIT, PITCH_ACCEL_LIMIT),
    -PITCH_LIMIT,
    PITCH_LIMIT,
  );
}

/** The stepper's steer smoothing, exposed for the substep loop that also samples the surface. */
export function smoothSteer(current: number, target: number, dt: number): number {
  const tau =
    Math.abs(target) < Math.abs(current) ? HANDLING.steerTauOut : HANDLING.steerTauIn;
  return current + (target - current) * (1 - Math.exp(-dt / tau));
}

const emptySurface = (): SurfaceSample => ({
  kind: 'road',
  height: 0,
  normalX: 0,
  normalY: 1,
  normalZ: 0,
  s: 0,
  lateral: 0,
  tangentX: 0,
  tangentZ: 1,
  roadSlope: 0,
  roadCurvatureY: 0,
});

const emptyTrackSample = (): TrackSample => ({
  s: 0,
  pos: new THREE.Vector3(),
  tangent: new THREE.Vector3(),
  right: new THREE.Vector3(),
  width: 0,
  curvature: 0,
});

/**
 * Drop the drift economy a respawn must not carry across: the banked charge, the burst
 * it would have spent, and the peaked flag that would mute the next clean exit.
 */
export function resetDynamics(s: CarState): void {
  s.driftCharge = 0;
  s.boost = 0;
  s.boostTarget = 0;
  s.driftPeaked = false;
}

function resetEvents(ev: VerticalEvents): void {
  ev.launched = false;
  ev.landed = false;
  ev.landing = null;
  ev.impact = 0;
  ev.hard = false;
}

export function createPlayer(world: World): Player {
  const track = world.track;
  const surface = createSurfaceQuery(track, world.ground, world.terrainHeightAt);
  const state = createCarState(0, 0, 0);
  const pose = createPose();
  const sample = emptySurface();
  const events: PlayerEvents = { ...createVerticalEvents(), hit: null };
  const stepEvents = createVerticalEvents();
  const trackSample = emptyTrackSample();
  const drive: DriveInput = { throttle: 0, steer: 0, brake: 0 };
  const colliders = world.colliders;

  let acc = 0;
  let steer = 0;
  let hint: number | undefined;
  let wheelSpin = 0;
  let suspension = 0;
  let suspensionVel = 0;
  let pitch = 0;
  let roll = 0;

  const frameHit: HitResult = { kind: 'solid', strength: 0, x: 0, z: 0, deflect: 0 };
  const stepHit: HitResult = { kind: 'solid', strength: 0, x: 0, z: 0, deflect: 0 };
  let hitStrength = 0;
  /** Signed radians of head-on nudge still to feed into the nose, over the recoil window. */
  let deflectRemaining = 0;
  const onCollider = (collider: PropCollider): void => {
    if (!resolveCollision(state, collider, stepHit)) return;
    if (collider.kind === 'smash') {
      colliders.smash(collider);
    } else if (stepHit.strength >= COLLIDE.minStrength) {
      state.hitGripTimer = COLLIDE.solid.gripFlash;
      state.recoilTimer = COLLIDE.solid.recoilTime;
      const cap = COLLIDE.solid.deflectYaw;
      const target = stepHit.deflect;
      if (target) {
        const delta = wrapAngle(target - state.heading);
        deflectRemaining = delta < -cap ? -cap : delta > cap ? cap : delta;
      }
    }
    if (stepHit.strength > hitStrength) {
      hitStrength = stepHit.strength;
      frameHit.kind = stepHit.kind;
      frameHit.strength = stepHit.strength;
      frameHit.x = stepHit.x;
      frameHit.z = stepHit.z;
    }
  };

  const wrapS = (s: number): number => {
    const l = track.length;
    return ((s % l) + l) % l;
  };

  function syncPose(
    speed: number,
    accel: number,
    landed: boolean,
    impact: number,
    dt: number,
  ): CarPose {
    if (landed) suspensionVel += Math.min(6, impact * LANDING_SQUAT);
    suspension += suspensionVel * dt;
    suspensionVel +=
      (-SUSPENSION_STIFFNESS * suspension - SUSPENSION_DAMPING * suspensionVel) * dt;
    suspension = clamp(suspension, SUSPENSION_MIN, SUSPENSION_MAX);

    pitch = damp(
      pitch,
      bodyPitch(state.vy, speed, accel, state.airborne),
      state.airborne ? 0.35 : 0.12,
      dt,
    );
    roll = damp(roll, bodyRoll(state.yawRate, speed), 0.15, dt);
    wheelSpin = (wheelSpin + (speed / WHEEL_RADIUS) * dt) % TAU;

    // pose.heading is the direction the car is actually travelling; bodyYaw is the nose,
    // which leads the velocity by the slip angle in a drift.
    const velYaw = speed > 0.25 ? Math.atan2(state.vx, state.vz) : state.heading;

    pose.position.set(state.x, state.y, state.z);
    pose.heading = velYaw;
    pose.bodyYaw = state.heading;
    pose.pitch = pitch;
    pose.roll = roll;
    // CarPose steer is + = wheels left; the handling model's +steer turns right.
    pose.steer = -steer;
    pose.speed = speed;
    pose.airborne = state.airborne;
    pose.suspension = suspension;
    pose.slip = slipIntensity(state.slip);
    pose.wheelSpin = wheelSpin;
    pose.justLanded = landed;
    pose.impact = landed ? impact : 0;
    return pose;
  }

  function update(frameDt: number, input: DriveInput, locked = false): CarPose {
    const dt = clamp(frameDt, 0, MAX_SUBSTEPS * FIXED_DT);
    resetEvents(events);
    events.hit = null;
    hitStrength = 0;
    pose.justLanded = false;
    pose.impact = 0;

    const steerTarget = clamp(input.steer, -1, 1);
    const speedBefore = Math.hypot(state.vx, state.vz);
    let landed = false;
    let impact = 0;
    let landing: VerticalEvents['landing'] = null;
    let hard = false;
    let launched = false;

    if (locked) {
      // Countdown: the car is held on the line, but the wheels answer the stick so the
      // start reads as a rev rather than a dead frame. Drop the accumulator so a banked
      // frame cannot fire on GO.
      acc = 0;
      state.vx = 0;
      state.vz = 0;
      state.slip = 0;
      state.yawRate = 0;
      steer = smoothSteer(steer, steerTarget, dt);
    } else {
      acc += dt;
      let n = 0;
      while (acc >= FIXED_DT - 1e-9 && n < MAX_SUBSTEPS) {
        steer = smoothSteer(steer, steerTarget, FIXED_DT);
        drive.throttle = clamp(input.throttle, 0, 1);
        drive.brake = clamp(input.brake, 0, 1);
        drive.steer = steer;
        stepCar(state, drive, sample.kind, FIXED_DT);
        colliders.forEachNear(state.x, state.z, CAR_RADIUS, onCollider);
        if (deflectRemaining !== 0) {
          const step = deflectRemaining * (1 - Math.exp(-FIXED_DT / DEFLECT_TAU));
          state.heading += step;
          deflectRemaining -= step;
          if (Math.abs(deflectRemaining) < 1e-4) deflectRemaining = 0;
        }
        surface.sampleInto(state.x, state.z, sample, hint);
        stepVertical(state, sample, FIXED_DT, stepEvents);
        hint = sample.s;

        if (stepEvents.launched) launched = true;
        if (stepEvents.landed) {
          landed = true;
          impact = Math.max(impact, stepEvents.impact);
          landing = stepEvents.landing;
          hard = hard || stepEvents.hard;
        }
        acc -= FIXED_DT;
        n++;
      }
      if (acc < 0) acc = 0;
    }

    const speed = Math.hypot(state.vx, state.vz);
    const accel = dt > 1e-6 ? (speed - speedBefore) / dt : 0;

    events.launched = launched;
    events.landed = landed;
    events.landing = landing;
    events.impact = impact;
    events.hard = hard;
    events.hit = hitStrength > 0 ? frameHit : null;

    return syncPose(speed, accel, landed, impact, dt);
  }

  function placeAt(s: number, speed: number): void {
    const smp = track.sampleInto(wrapS(s), trackSample);
    const heading = Math.atan2(smp.tangent.x, smp.tangent.z);

    state.x = smp.pos.x;
    state.z = smp.pos.z;
    state.heading = heading;
    state.vx = Math.sin(heading) * speed;
    state.vz = Math.cos(heading) * speed;
    state.yawRate = 0;
    state.drifting = false;
    state.driftBlend = 0;
    state.slip = 0;
    resetDynamics(state);
    state.airborne = false;
    state.landTimer = 0;
    state.landGripTimer = 0;
    state.hitGripTimer = 0;
    state.recoilTimer = 0;
    state.flickBlend = 0;
    state.flickTimer = 0;
    state.liftTimer = 0;
    state.prevThrottle = 0;

    surface.sampleInto(state.x, state.z, sample, undefined);
    state.y = sample.height;
    state.vy = 0;
    hint = sample.s;

    acc = 0;
    steer = 0;
    wheelSpin = 0;
    suspension = 0;
    suspensionVel = 0;
    pitch = 0;
    roll = 0;
    deflectRemaining = 0;
    resetEvents(events);
    resetEvents(stepEvents);
    events.hit = null;
    pose.position.set(state.x, state.y, state.z);
    pose.heading = heading;
    pose.bodyYaw = heading;
    pose.pitch = 0;
    pose.roll = 0;
    pose.steer = 0;
    pose.speed = speed;
    pose.airborne = false;
    pose.suspension = 0;
    pose.slip = 0;
    pose.wheelSpin = 0;
    pose.justLanded = false;
    pose.impact = 0;
  }

  return { state, pose, sample, events, update, placeAt };
}
