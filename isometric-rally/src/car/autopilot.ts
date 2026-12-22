import * as THREE from 'three';
import type { Track, TrackSample } from '../core/types';
import { createPose, type CarPose } from './pose';

export interface Autopilot {
  readonly pose: CarPose;
  update(dt: number): CarPose;
  reset(s: number): void;
}

const GRAVITY = 13;
const MAX_SPEED = 31;
const ACCEL = 7;
const BRAKE = 14;
const MAX_DRIFT = 0.55;
const WHEEL_RADIUS = 0.32;
const TAU = Math.PI * 2;
/** Horizontal metres used to measure the road's vertical curvature for the launch test. */
const LAUNCH_PROBE = 1;

const clamp = (v: number, lo: number, hi: number) =>
  v < lo ? lo : v > hi ? hi : v;

const damp = (current: number, target: number, tau: number, dt: number) =>
  current + (target - current) * (1 - Math.exp(-dt / tau));

const emptySample = (): TrackSample => ({
  s: 0,
  pos: new THREE.Vector3(),
  tangent: new THREE.Vector3(),
  right: new THREE.Vector3(),
  width: 0,
  curvature: 0,
});

export function createAutopilot(
  track: Track,
  heightAt: (x: number, z: number) => number,
): Autopilot {
  const pose = createPose();
  const sampleInto = track.sampleInto.bind(track);
  const smpA = emptySample();
  const smpB = emptySample();
  const smpC = emptySample();
  const smpD = emptySample();
  const smpE = emptySample();

  let s = 0;
  let lateral = 0;
  let lateralVel = 0;
  let speed = 8;
  let drift = 0;
  let vy = 0;
  /** Vertical speed the car actually carried while following the road. */
  let groundVy = 0;
  let pitch = 0;
  let roll = 0;
  let steer = 0;
  let suspension = 0;
  let suspensionVel = 0;
  let wheelSpin = 0;

  const wrapS = (v: number) => {
    const l = track.length;
    return ((v % l) + l) % l;
  };

  const yawOf = (x: number, z: number) => Math.atan2(x, z);

  function reset(s0: number): void {
    s = wrapS(s0);
    lateral = 0;
    lateralVel = 0;
    speed = 8;
    drift = 0;
    vy = 0;
    pitch = 0;
    roll = 0;
    steer = 0;
    suspension = 0;
    suspensionVel = 0;
    wheelSpin = 0;

    const smp = sampleInto(s, smpA);
    const y = heightAt(smp.pos.x, smp.pos.z);
    pose.position.set(smp.pos.x, y, smp.pos.z);
    pose.heading = yawOf(smp.tangent.x, smp.tangent.z);
    pose.bodyYaw = pose.heading;
    pose.pitch = 0;
    pose.roll = 0;
    pose.steer = 0;
    pose.speed = speed;
    pose.airborne = false;
    pose.suspension = 0;
    pose.slip = 0;
    pose.wheelSpin = 0;
    pose.justLanded = false;
    groundVy = smp.tangent.y * speed;
    vy = groundVy;
  }

  function update(dt: number): CarPose {
    dt = clamp(dt, 0, 0.1);
    pose.justLanded = false;
    pose.impact = 0;

    const cur = sampleInto(s, smpB);
    const width = cur.width;

    const lineDist = 15 + 15 * (speed / MAX_SPEED);
    const kLine = sampleInto(s + lineDist, smpC).curvature;
    const lineMag = 0.32 * width * clamp(Math.abs(kLine) * 90, 0, 1);
    const latTarget = -Math.sign(kLine) * lineMag;
    const desiredLatVel = clamp(
      (latTarget - lateral) * 2.4 - lateralVel * 1.1,
      -speed * 0.35,
      speed * 0.35,
    );
    lateralVel = damp(lateralVel, desiredLatVel, 0.08, dt);
    lateral = clamp(
      lateral + lateralVel * dt,
      -0.42 * width,
      0.42 * width,
    );

    const prevSpeed = speed;
    if (!pose.airborne) {
      let targetSpeed = MAX_SPEED;
      for (let d = 10; d <= 40; d += 5) {
        const k = Math.abs(sampleInto(s + d, smpC).curvature);
        if (k > 1e-4) {
          targetSpeed = Math.min(targetSpeed, Math.sqrt(13 / k));
        }
      }
      targetSpeed = Math.min(targetSpeed, MAX_SPEED);
      speed =
        targetSpeed > speed
          ? Math.min(targetSpeed, speed + ACCEL * dt)
          : Math.max(targetSpeed, speed - BRAKE * dt);
    }
    const accel = dt > 1e-6 ? (speed - prevSpeed) / dt : 0;

    s = wrapS(s + speed * dt);
    const smp = sampleInto(s, smpA);
    const px = smp.pos.x + smp.right.x * lateral;
    const pz = smp.pos.z + smp.right.z * lateral;
    const ground = heightAt(px, pz);
    const heading =
      yawOf(smp.tangent.x, smp.tangent.z) -
      Math.atan2(lateralVel, Math.max(speed, 0.001));

    const kNow = smp.curvature;
    const driftTarget = clamp(
      kNow * speed * speed * 0.032,
      -MAX_DRIFT,
      MAX_DRIFT,
    );
    drift = damp(drift, driftTarget, 0.18, dt);

    const braking = accel < 0 ? clamp(-accel / BRAKE, 0, 1) : 0;
    const slip = clamp(Math.abs(drift) / MAX_DRIFT + braking * 0.25, 0, 1);
    const driftRatio = Math.abs(drift) / MAX_DRIFT;
    const steerTarget = clamp(
      Math.sign(kNow) * (0.95 - 2.4 * driftRatio),
      -1,
      1,
    );
    steer = damp(steer, steerTarget, 0.06, dt);

    const prevY = pose.position.y;
    let y = prevY;
    if (pose.airborne) {
      vy -= GRAVITY * dt;
      y += vy * dt;
      if (y <= ground) {
        const impact = Math.max(0, -vy);
        y = ground;
        groundVy = smp.tangent.y * speed;
        vy = groundVy;
        pose.airborne = false;
        pose.justLanded = true;
        pose.impact = impact;
        suspensionVel += Math.min(6, impact * 0.34);
      }
    } else {
      // Follow the road until it bends away faster than gravity can pull the car down:
      // the required downward acceleration to stay on the surface is v²·y″. The road
      // must already have fallen below the car, or a crest still ahead of it would
      // "launch" a car that is merely approaching the drop. A step-down reads as
      // convex from a centred window, so also look one window behind.
      const behind1 = sampleInto(s - LAUNCH_PROBE, smpD).pos.y;
      const behind2 = sampleInto(s - 2 * LAUNCH_PROBE, smpE).pos.y;
      const ahead1 = sampleInto(s + LAUNCH_PROBE, smpC).pos.y;
      const centre = smp.pos.y;
      const roadCurvature =
        Math.min(
          ahead1 - 2 * centre + behind1,
          centre - 2 * behind1 + behind2,
        ) /
        (LAUNCH_PROBE * LAUNCH_PROBE);
      if (ground < prevY && roadCurvature * speed * speed < -GRAVITY) {
        pose.airborne = true;
        // The trigger can land a step past the apex, where the tangent already points
        // down the drop face; carry the fastest of the last couple of metres instead.
        const launchVy =
          Math.max(smp.tangent.y, smpD.tangent.y, smpE.tangent.y) * speed;
        vy = launchVy;
        y = prevY + launchVy * dt - 0.5 * GRAVITY * dt * dt;
      } else {
        groundVy = smp.tangent.y * speed;
        y = ground;
        vy = groundVy;
      }
    }

    suspension += suspensionVel * dt;
    suspensionVel += (-90 * suspension - 13 * suspensionVel) * dt;
    suspension = clamp(suspension, -0.1, 0.45);

    const slopePitch = Math.asin(clamp(smp.tangent.y, -0.6, 0.6));
    const pitchTarget = pose.airborne
      ? -0.16
      : slopePitch + clamp(accel * 0.006, -0.05, 0.05);
    pitch = damp(pitch, pitchTarget, pose.airborne ? 0.35 : 0.12, dt);

    // Positive k is a left turn; CarPose +roll tips the body to the car's left, so the
    // sign inverts to lean out of the corner.
    const rollTarget = clamp(-kNow * speed * speed * 0.008, -0.12, 0.12);
    roll = damp(roll, rollTarget, 0.15, dt);

    wheelSpin = (wheelSpin + (speed / WHEEL_RADIUS) * dt) % TAU;

    pose.position.set(px, y, pz);
    pose.heading = heading;
    pose.bodyYaw = heading + drift;
    pose.pitch = pitch;
    pose.roll = roll;
    pose.steer = steer;
    pose.speed = speed;
    pose.suspension = suspension;
    pose.slip = slip;
    pose.wheelSpin = wheelSpin;
    return pose;
  }

  reset(0);

  return { pose, update, reset };
}
