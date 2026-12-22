import { describe, expect, it } from 'vitest';
import type { Track, TrackDef } from '../core/types';
import { createTrack } from '../track/track';
import { createAutopilot } from './autopilot';
import { makeTestTrack, testHeightAt } from './testTrack';

const DT = 1 / 120;

const wrapAngle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

function ringDef(radius: number, direction: 1 | -1, width = 10): TrackDef {
  const controlPoints = [];
  for (let i = 0; i < 32; i++) {
    const a = (i / 32) * Math.PI * 2 * direction;
    controlPoints.push({ x: radius * Math.cos(a), z: radius * Math.sin(a), y: 0 });
  }
  return { controlPoints, defaultWidth: width };
}

function drive(track: Track, seconds: number, dt = DT) {
  const auto = createAutopilot(track, testHeightAt(track));
  auto.reset(0);
  const steps = Math.round(seconds / dt);
  let maxSpeed = 0;
  let maxLateral = 0;
  let maxSlip = 0;
  for (let i = 0; i < steps; i++) {
    const pose = auto.update(dt);
    maxSpeed = Math.max(maxSpeed, pose.speed);
    maxSlip = Math.max(maxSlip, pose.slip);
    const q = track.nearest(pose.position.x, pose.position.z);
    maxLateral = Math.max(maxLateral, Math.abs(q.lateral));
  }
  return { auto, maxSpeed, maxLateral, maxSlip };
}

describe('autopilot', () => {
  it('holds the circle for 60 s without leaving the road', () => {
    const track = makeTestTrack({ radius: 40, width: 10 });
    const { maxSpeed, maxLateral, maxSlip } = drive(track, 60);
    expect(maxLateral).toBeLessThan(5);
    expect(maxSpeed).toBeLessThanOrEqual(32);
    expect(maxSpeed).toBeGreaterThan(10);
    expect(maxSlip).toBeGreaterThan(0.3);
  });

  it('holds the stadium for 60 s without leaving the road', () => {
    const track = makeTestTrack({ shape: 'stadium', radius: 30, straight: 70, width: 12 });
    const { maxSpeed, maxLateral } = drive(track, 60);
    expect(maxLateral).toBeLessThan(6);
    expect(maxSpeed).toBeLessThanOrEqual(32);
  });

  it('launches off a lip, lands, and reports justLanded for one step', () => {
    const track = makeTestTrack({
      radius: 120,
      width: 10,
      drop: { at: 60, height: 3 },
    });
    const auto = createAutopilot(track, testHeightAt(track));
    auto.reset(0);
    let wasAirborne = false;
    let sawAirborne = false;
    let landedStep = -1;
    for (let i = 0; i < 1200; i++) {
      const pose = auto.update(DT);
      if (pose.airborne) {
        sawAirborne = true;
        wasAirborne = true;
        expect(pose.justLanded).toBe(false);
      }
      if (pose.justLanded) {
        expect(wasAirborne).toBe(true);
        expect(pose.airborne).toBe(false);
        landedStep = i;
        break;
      }
    }
    expect(sawAirborne).toBe(true);
    expect(landedStep).toBeGreaterThan(0);
    const after = auto.update(DT);
    expect(after.justLanded).toBe(false);
    expect(after.airborne).toBe(false);
    expect(after.position.y).toBeCloseTo(-3, 1);
  });

  it('does not re-hop down a descending landing', () => {
    // A 12% climb into a 100 m 12% descent throws the car over the crest; the old
    // touchdown reset let it relaunch every step because the road kept falling.
    const track = makeTestTrack({
      radius: 400,
      width: 10,
      elevation: (s) => {
        if (s < 40) return 0;
        if (s < 50) return (s - 40) * 0.12;
        if (s < 150) return 1.2 - (s - 50) * 0.12;
        if (s < 300) return -10.8 + (s - 150) * 0.072;
        return 0;
      },
    });
    const auto = createAutopilot(track, testHeightAt(track));
    auto.reset(0);
    let phases = 0;
    let flying = false;
    for (let i = 0; i < 60 * 20; i++) {
      const pose = auto.update(1 / 60);
      if (pose.airborne) {
        if (!flying) phases++;
        flying = true;
      } else {
        flying = false;
      }
    }
    expect(phases).toBe(1);
  });

  it('gives the same flight at every frame rate', () => {
    const track = makeTestTrack({
      radius: 200,
      width: 10,
      elevation: (s) => {
        if (s < 40 || s >= 60) return 0;
        if (s < 50) return (s - 40) * 0.12;
        return (60 - s) * 0.12;
      },
    });
    const flights = [60, 120, 144].map((rate) => {
      const dt = 1 / rate;
      const auto = createAutopilot(track, testHeightAt(track));
      auto.reset(0);
      let phases = 0;
      let airtime = 0;
      let flying = false;
      for (let i = 0; i < rate * 20; i++) {
        const pose = auto.update(dt);
        if (pose.airborne) {
          if (!flying) phases++;
          flying = true;
          airtime += dt;
        } else {
          flying = false;
        }
      }
      return { rate, phases, airtime };
    });
    for (const flight of flights) {
      expect(flight.phases, `${flight.rate} Hz phases`).toBe(1);
      expect(flight.airtime, `${flight.rate} Hz airtime`).toBeGreaterThan(0.4);
    }
    const spread =
      Math.max(...flights.map((f) => f.airtime)) -
      Math.min(...flights.map((f) => f.airtime));
    expect(spread, `airtime spread ${JSON.stringify(flights)}`).toBeLessThan(0.2);
  });

  it('compresses the suspension on landing', () => {
    const track = makeTestTrack({
      radius: 120,
      width: 10,
      drop: { at: 60, height: 3 },
    });
    const auto = createAutopilot(track, testHeightAt(track));
    auto.reset(0);
    for (let i = 0; i < 1200; i++) {
      const pose = auto.update(DT);
      if (pose.justLanded) {
        expect(pose.suspension).toBeGreaterThan(0.01);
        return;
      }
    }
    throw new Error('never landed');
  });

  it('keeps the heading along the actual direction of travel', () => {
    const track = makeTestTrack({ radius: 30, width: 10 });
    const auto = createAutopilot(track, testHeightAt(track));
    auto.reset(0);
    const prev = auto.pose.position.clone();
    let prevHeading = auto.pose.heading;
    let prevLateral = 0;
    let sum = 0;
    let n = 0;
    let sidewaysSteps = 0;
    for (let i = 0; i < 1200; i++) {
      const pose = auto.update(DT);
      const dx = pose.position.x - prev.x;
      const dz = pose.position.z - prev.z;
      const lateral = track.nearest(pose.position.x, pose.position.z).lateral;
      prev.copy(pose.position);
      const moved = Math.hypot(dx, dz);
      if (moved > 0.05) {
        const travel = Math.atan2(dx, dz);
        const mid = prevHeading + wrapAngle(pose.heading - prevHeading) / 2;
        const error = Math.abs(wrapAngle(travel - mid));
        sum += error;
        n++;
        if (Math.abs(lateral - prevLateral) > 0.02) {
          sidewaysSteps++;
          expect(error).toBeLessThan((Math.PI / 180) * 2);
        }
      }
      prevHeading = pose.heading;
      prevLateral = lateral;
    }
    expect(sidewaysSteps).toBeGreaterThan(20);
    expect(sum / n).toBeLessThan((Math.PI / 180) * 1);
  });

  it('drifts with the tail out and counter-steers in a tight corner', () => {
    const track = makeTestTrack({ radius: 30, width: 10 });
    const auto = createAutopilot(track, testHeightAt(track));
    auto.reset(0);
    let maxDrift = 0;
    let counterSteered = false;
    for (let i = 0; i < 1200; i++) {
      const pose = auto.update(DT);
      const k = track.sample(track.nearest(pose.position.x, pose.position.z).s)
        .curvature;
      const drift = pose.bodyYaw - pose.heading;
      if (Math.abs(drift) > maxDrift) maxDrift = Math.abs(drift);
      if (Math.abs(drift) > 0.25) {
        expect(Math.sign(drift)).toBe(Math.sign(k));
        expect(Math.sign(pose.steer)).toBe(-Math.sign(k));
        counterSteered = true;
      }
    }
    expect(maxDrift).toBeGreaterThan(0.3);
    expect(maxDrift).toBeLessThanOrEqual(0.56);
    expect(counterSteered).toBe(true);
  });

  it('matches drift and counter-steer signs on both windings', () => {
    for (const direction of [1, -1] as const) {
      const track = createTrack(ringDef(90, direction));
      const auto = createAutopilot(track, () => 0);
      auto.reset(0);
      let maxDrift = 0;
      for (let i = 0; i < 3600; i++) {
        const pose = auto.update(DT);
        const drift = pose.bodyYaw - pose.heading;
        if (Math.abs(drift) < 1e-3) continue;
        const k = track.sample(track.nearest(pose.position.x, pose.position.z).s)
          .curvature;
        maxDrift = Math.max(maxDrift, Math.abs(drift));
        expect(Math.sign(drift)).toBe(Math.sign(k));
        if (Math.abs(drift) > 0.25) {
          expect(Math.sign(pose.steer)).toBe(-Math.sign(k));
        }
      }
      expect(maxDrift).toBeGreaterThan(0.1);
    }
  });

  it('is deterministic for equal inputs', () => {
    const track = makeTestTrack({ radius: 45, width: 10 });
    const a = createAutopilot(track, testHeightAt(track));
    const b = createAutopilot(track, testHeightAt(track));
    a.reset(12);
    b.reset(12);
    for (let i = 0; i < 900; i++) {
      const pa = a.update(DT);
      const pb = b.update(DT);
      expect(pa.position.equals(pb.position)).toBe(true);
      expect(pa.heading).toBe(pb.heading);
      expect(pa.bodyYaw).toBe(pb.bodyYaw);
      expect(pa.speed).toBe(pb.speed);
      expect(pa.slip).toBe(pb.slip);
    }
  });
});
