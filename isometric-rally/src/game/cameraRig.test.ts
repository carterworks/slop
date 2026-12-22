import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { IsoCamera, isoProjection } from '../render/isoCamera';
import { createCarState, FIXED_DT, HANDLING, stepCar, type DriveInput } from '../car/physics';
import { makeTestTrack } from '../car/testTrack';
import type { TrackQuery, TrackSample } from '../core/types';
import {
  createCameraRig,
  EDGE_MARGIN,
  PORTRAIT_EDGE_MARGIN_X,
  PORTRAIT_WIDEN,
  PUNCH_FALL,
  PUNCH_RISE,
  SPEED_ZOOM_AT_TOP,
  TOP_SPEED,
  type CameraRigOutput,
} from './cameraRig';

const VIEW_SHORT = 30;
const STEP = 1 / 60;
const LANDSCAPE = [844, 390] as const;
const PORTRAIT = [390, 844] as const;

function settle(rig: ReturnType<typeof createCameraRig>, seconds: number, speed = 0): CameraRigOutput {
  const out = rig.update(0, 0, 0, 0, 0, 0, speed, 0, 0);
  const steps = Math.round(seconds / STEP);
  for (let i = 0; i < steps; i++) rig.update(STEP, 0, 0, 0, 0, 0, speed, 0, 0);
  return out;
}

interface Framing {
  /** Car position in screen metres from the centre (view right/up axes). */
  offX: number;
  offY: number;
  secondsAhead: number;
  /** Car position as a fraction of the screen: 0,0 is the top-left corner. */
  fracX: number;
  fracY: number;
}

/**
 * Drives the rig along one heading at top speed until its lead settles, then measures
 * what a player sees: the car's place on screen and the ground distance from the car to
 * the screen edge along its direction of travel.
 */
function measureFraming(
  headingRad: number,
  pixelW: number,
  pixelH: number,
  speed: number = TOP_SPEED,
  seconds = 5,
): Framing {
  const proj = isoProjection(pixelW, pixelH, VIEW_SHORT);
  const rig = createCameraRig();
  rig.setView(proj);
  rig.snap(0, 0, 0);

  const vx = Math.sin(headingRad) * speed;
  const vz = Math.cos(headingRad) * speed;
  let carX = 0;
  let carZ = 0;
  const steps = Math.round(seconds / STEP);
  let out = rig.update(STEP, carX, 0, carZ, vx, vz, speed, carX + vx * 1.2, carZ + vz * 1.2);
  for (let i = 0; i < steps; i++) {
    out = rig.update(STEP, carX, 0, carZ, vx, vz, speed, carX + vx * 1.2, carZ + vz * 1.2);
    if (i < steps - 1) {
      carX += vx * STEP;
      carZ += vz * STEP;
    }
  }

  const spanX = proj.width * out.zoomScale;
  const spanY = proj.height * out.zoomScale;
  const dx = carX - out.x;
  const dy = 0 - out.y;
  const dz = carZ - out.z;
  const offX = dx * proj.rightX + dz * proj.rightZ;
  const offY = dx * proj.upX + dy * proj.upY + dz * proj.upZ;

  // The heading's direction on screen, and how many screen metres one ground metre
  // along it covers (the 2:1 camera foreshortens both axes).
  const sx = Math.sin(headingRad) * proj.rightX + Math.cos(headingRad) * proj.rightZ;
  const sy = Math.sin(headingRad) * proj.upX + Math.cos(headingRad) * proj.upZ;
  const foreshorten = Math.hypot(sx, sy);
  const dirX = sx / foreshorten;
  const dirY = sy / foreshorten;
  const halfW = spanX / 2;
  const halfH = spanY / 2;
  const toX = dirX >= 0 ? (halfW - offX) / dirX : (-halfW - offX) / dirX;
  const toY = dirY >= 0 ? (halfH - offY) / dirY : (-halfH - offY) / dirY;
  const ahead = Math.min(toX, toY) / foreshorten;

  return {
    offX,
    offY,
    secondsAhead: ahead / speed,
    fracX: 0.5 + offX / spanX,
    fracY: 0.5 - offY / spanY,
  };
}

const HEADINGS = Array.from({ length: 8 }, (_, i) => (i * Math.PI) / 4);

const clamp = (v: number, lo: number, hi: number): number =>
  v < lo ? lo : v > hi ? hi : v;

interface HairpinFrame {
  x: number;
  z: number;
  vx: number;
  vz: number;
  speed: number;
  aheadX: number;
  aheadZ: number;
}

const HAIRPIN_RADIUS = 14;
const HAIRPIN_SPEED = 18;
const HAIRPIN_PLAN_ACCEL = 9;
const HAIRPIN_BRAKE_DECEL = 6;
const HAIRPIN_SECONDS = 9;

function emptyTrackSample(): TrackSample {
  return {
    s: 0,
    pos: new THREE.Vector3(),
    tangent: new THREE.Vector3(),
    right: new THREE.Vector3(),
    width: 0,
    curvature: 0,
  };
}

/**
 * Drives a synthetic stadium's 14 m hairpin with the real handling model and a
 * pure-pursuit thumb, recording what the camera would need each frame: the car pose, its
 * velocity and the centreline point 1.2 s down the road.
 */
function recordHairpin(): HairpinFrame[] {
  const track = makeTestTrack({
    shape: 'stadium',
    radius: HAIRPIN_RADIUS,
    straight: 90,
    width: 10,
  });
  const aim = emptyTrackSample();
  const scan = emptyTrackSample();
  const query: TrackQuery = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };
  const drive: DriveInput = { throttle: 0, steer: 0, brake: 0 };

  const startS = 30;
  const start = track.sampleInto(startS, emptyTrackSample());
  const heading = Math.atan2(start.tangent.x, start.tangent.z);
  const car = createCarState(start.pos.x, start.pos.z, heading);
  car.vx = Math.sin(heading) * HAIRPIN_SPEED;
  car.vz = Math.cos(heading) * HAIRPIN_SPEED;

  const frames: HairpinFrame[] = [];
  let s = startS;
  for (let i = 0; i < Math.round(HAIRPIN_SECONDS / FIXED_DT); i++) {
    const speed = Math.hypot(car.vx, car.vz);
    const look = 6 + 0.9 * speed;
    const target = track.sampleInto(s + look, aim);
    const dx = target.pos.x - car.x;
    const dz = target.pos.z - car.z;
    const fx = Math.sin(car.heading);
    const fz = Math.cos(car.heading);
    const rx = -Math.cos(car.heading);
    const rz = Math.sin(car.heading);
    const along = dx * fx + dz * fz;
    const across = dx * rx + dz * rz;
    const d2 = Math.max(4, along * along + across * across);
    const authority =
      HANDLING.yawRate *
      clamp(speed / HANDLING.lowSpeedYaw, 0, 1) *
      (1 / (1 + speed / HANDLING.yawSpeed));
    drive.steer =
      authority > 0.05 ? clamp((2 * speed * across) / d2 / authority, -1, 1) : 0;

    let plan = HAIRPIN_SPEED;
    for (let d = 4; d <= 90; d += 4) {
      const curvature = Math.abs(track.sampleInto(s + d, scan).curvature);
      if (curvature < 1e-4) continue;
      const corner = Math.sqrt(HAIRPIN_PLAN_ACCEL / curvature);
      const approach = Math.sqrt(
        corner * corner + 2 * HAIRPIN_BRAKE_DECEL * (d - 4),
      );
      if (approach < plan) plan = approach;
    }
    const err = plan - speed;
    drive.throttle = err > 0.4 ? 1 : 0;
    drive.brake = err < -0.4 ? clamp(-err * 0.4, 0.2, 1) : 0;

    stepCar(car, drive, 'road', FIXED_DT);
    s = track.nearestInto(car.x, car.z, query).s;
    const vx = car.vx;
    const vz = car.vz;
    const frameSpeed = Math.hypot(vx, vz);
    const ahead = track.sampleInto(s + frameSpeed * 1.2, scan);
    frames.push({
      x: car.x,
      z: car.z,
      vx,
      vz,
      speed: frameSpeed,
      aheadX: ahead.pos.x,
      aheadZ: ahead.pos.z,
    });
  }
  return frames;
}

interface HairpinFraming {
  p95: number;
  nearEdge: number;
  frames: number;
}

/** Runs a recorded hairpin through a fresh rig and measures what a player sees. */
function measureHairpin(pixelW: number, pixelH: number): HairpinFraming {
  const frames = recordHairpin();
  const proj = isoProjection(pixelW, pixelH, VIEW_SHORT);
  const rig = createCameraRig();
  rig.setView(proj);
  rig.snap(frames[0].x, 0, frames[0].z);

  const speeds: number[] = [];
  let nearEdge = 0;
  let measured = 0;
  let prevX = 0;
  let prevY = 0;
  // A rig snapped at the car builds its lead from zero; that launch transient is not what
  // a race looks like, so the metrics start once the camera has settled.
  const warmup = Math.round(2 / FIXED_DT);
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    const out = rig.update(
      FIXED_DT,
      f.x,
      0,
      f.z,
      f.vx,
      f.vz,
      f.speed,
      f.aheadX,
      f.aheadZ,
    );
    const spanX = proj.width * out.zoomScale;
    const spanY = proj.height * out.zoomScale;
    const offX = (f.x - out.x) * proj.rightX + (f.z - out.z) * proj.rightZ;
    const offY = (f.x - out.x) * proj.upX + (f.z - out.z) * proj.upZ;
    if (i > 0 && i >= warmup) {
      const step = Math.hypot(offX - prevX, offY - prevY) / FIXED_DT;
      speeds.push(step / Math.min(spanX, spanY));
      const fracX = 0.5 + offX / spanX;
      const fracY = 0.5 - offY / spanY;
      if (fracX < 0.22 || fracX > 0.78 || fracY < 0.22 || fracY > 0.78) nearEdge++;
      measured++;
    }
    prevX = offX;
    prevY = offY;
  }
  speeds.sort((a, b) => a - b);
  return {
    p95: speeds[Math.min(speeds.length - 1, Math.floor(speeds.length * 0.95))],
    nearEdge,
    frames: measured,
  };
}

describe('framing ahead', () => {
  it('agrees with the fixed camera basis IsoCamera builds', () => {
    for (const [w, h] of [LANDSCAPE, PORTRAIT]) {
      const proj = isoProjection(w, h, VIEW_SHORT);
      const iso = new IsoCamera();
      iso.viewShort = VIEW_SHORT;
      iso.resize(w, h);
      expect(iso.viewWidth).toBeCloseTo(proj.width, 9);
      expect(iso.viewHeight).toBeCloseTo(proj.height, 9);
      expect(iso.portrait).toBe(proj.portrait);
      expect(iso.up.x).toBeCloseTo(proj.upX, 9);
      expect(iso.up.y).toBeCloseTo(proj.upY, 9);
      expect(iso.up.z).toBeCloseTo(proj.upZ, 9);

      const out = new THREE.Vector3();
      iso.toViewDirection(new THREE.Vector3(1, 0, 0), out);
      expect(out.x).toBeCloseTo(proj.rightX, 9);
      expect(out.y).toBeCloseTo(proj.upX, 9);
      iso.toViewDirection(new THREE.Vector3(0, 0, 1), out);
      expect(out.x).toBeCloseTo(proj.rightZ, 9);
      expect(out.y).toBeCloseTo(proj.upZ, 9);
      expect(proj.rightY).toBe(0);
    }
  });

  it('shows ≥1.4 s of road ahead at top speed in landscape, over 8 headings', () => {
    for (const heading of HEADINGS) {
      const f = measureFraming(heading, LANDSCAPE[0], LANDSCAPE[1]);
      expect(f.secondsAhead).toBeGreaterThanOrEqual(1.4);
    }
  });

  // The horizontal headings are width-bound, so the 0.20 portrait side margin is what sets
  // their road-ahead: 0.30 of the span at top speed, about 1.28 s at the measured pace.
  it('shows ≥1.25 s of road ahead at top speed in portrait, over 8 headings', () => {
    for (const heading of HEADINGS) {
      const f = measureFraming(heading, PORTRAIT[0], PORTRAIT[1]);
      expect(f.secondsAhead).toBeGreaterThanOrEqual(1.25);
    }
  });

  it('keeps the car inside the edge margin at top speed', () => {
    for (const view of [LANDSCAPE, PORTRAIT]) {
      const marginX = view === PORTRAIT ? PORTRAIT_EDGE_MARGIN_X : EDGE_MARGIN;
      for (const heading of HEADINGS) {
        const f = measureFraming(heading, view[0], view[1]);
        expect(f.fracX).toBeGreaterThanOrEqual(marginX - 1e-9);
        expect(f.fracX).toBeLessThanOrEqual(1 - marginX + 1e-9);
        expect(f.fracY).toBeGreaterThanOrEqual(EDGE_MARGIN - 1e-9);
        expect(f.fracY).toBeLessThanOrEqual(1 - EDGE_MARGIN + 1e-9);
      }
    }
  });

  it('frames the next corner calmly on a recorded hairpin', () => {
    for (const [w, h] of [LANDSCAPE, PORTRAIT]) {
      const f = measureHairpin(w, h);
      expect(f.p95).toBeLessThanOrEqual(0.2);
      expect(f.nearEdge / f.frames).toBeLessThanOrEqual(0.15);
    }
  });

  it('centres the car when stopped', () => {
    const proj = isoProjection(LANDSCAPE[0], LANDSCAPE[1], VIEW_SHORT);
    const rig = createCameraRig();
    rig.setView(proj);
    rig.snap(0, 0, 0);
    let out = rig.update(STEP, 0, 0, 0, 0, 0, 0, 0, 0);
    for (let i = 0; i < 300; i++) out = rig.update(STEP, 0, 0, 0, 0, 0, 0, 0, 0);
    expect(out.x).toBeCloseTo(0, 6);
    expect(out.z).toBeCloseTo(0, 6);
  });

  it('pushes further toward the trailing edge as speed rises', () => {
    const fast = measureFraming(Math.PI / 2, LANDSCAPE[0], LANDSCAPE[1]);
    const half = measureFraming(Math.PI / 2, LANDSCAPE[0], LANDSCAPE[1], TOP_SPEED / 2);
    const fastPush = 0.5 - fast.fracX;
    const halfPush = 0.5 - half.fracX;
    expect(fastPush).toBeGreaterThan(0.2);
    expect(half.fracX).toBeGreaterThan(EDGE_MARGIN);
    expect(halfPush).toBeCloseTo(fastPush / 2, 2);
  });
});

describe('portrait widen', () => {
  function restingScale(pixelW: number, pixelH: number): number {
    const rig = createCameraRig();
    rig.setView(isoProjection(pixelW, pixelH, VIEW_SHORT));
    rig.snap(0, 0, 0);
    let out = rig.update(0, 0, 0, 0, 0, 0, 0, 0, 0);
    for (let i = 0; i < 120; i++) out = rig.update(STEP, 0, 0, 0, 0, 0, 0, 0, 0);
    return out.zoomScale;
  }

  // The lead leans as far down the road as its speed ramp allows, so what a narrow portrait
  // frame lacks is span, not lead: the widen is the whole of the fix.
  it('scales the portrait view by PORTRAIT_WIDEN and landscape by nothing', () => {
    expect(restingScale(LANDSCAPE[0], LANDSCAPE[1])).toBeCloseTo(1, 6);
    expect(restingScale(PORTRAIT[0], PORTRAIT[1])).toBeCloseTo(PORTRAIT_WIDEN, 6);
  });
});

describe('portrait side margin', () => {
  // A sideways heading runs out of width first; letting the car ride nearer the trailing
  // side edge buys the road ahead without shrinking the car as much as a wider frame.
  it('leads 0.30 of the span horizontally in portrait, 0.24 in landscape', () => {
    const portrait = measureFraming(Math.PI / 2, PORTRAIT[0], PORTRAIT[1]);
    expect(0.5 - portrait.fracX).toBeCloseTo(0.5 - PORTRAIT_EDGE_MARGIN_X, 3);
    expect(0.5 - PORTRAIT_EDGE_MARGIN_X).toBeCloseTo(0.3, 3);

    const landscape = measureFraming(Math.PI / 2, LANDSCAPE[0], LANDSCAPE[1]);
    expect(0.5 - landscape.fracX).toBeCloseTo(0.5 - EDGE_MARGIN, 3);
  });

  it('leaves the vertical margin at EDGE_MARGIN in portrait', () => {
    const f = measureFraming(Math.PI / 4, PORTRAIT[0], PORTRAIT[1]);
    expect(Math.abs(0.5 - f.fracX)).toBeLessThan(1e-9);
    expect(Math.abs(0.5 - f.fracY)).toBeCloseTo(0.5 - EDGE_MARGIN, 3);
  });
});

describe('lead damping', () => {
  it('converges to the same lead at 30, 60 and 120 Hz', () => {
    const proj = isoProjection(LANDSCAPE[0], LANDSCAPE[1], VIEW_SHORT);
    const run = (hz: number) => {
      const rig = createCameraRig();
      rig.setView(proj);
      rig.snap(0, 0, 0);
      let out = rig.update(0, 0, 0, 0, 0, 0, 0, 0, 0);
      for (let i = 0; i < hz * 5; i++) out = rig.update(1 / hz, 0, 0, 0, TOP_SPEED, 0, TOP_SPEED, 0, 0);
      return { x: out.x, z: out.z };
    };
    const a = run(30);
    const b = run(60);
    const c = run(120);
    expect(a.x).toBeCloseTo(b.x, 3);
    expect(b.x).toBeCloseTo(c.x, 3);
    expect(a.z).toBeCloseTo(b.z, 3);
    expect(b.z).toBeCloseTo(c.z, 3);
  });

  it('eases into a new heading instead of snapping the frame', () => {
    const proj = isoProjection(LANDSCAPE[0], LANDSCAPE[1], VIEW_SHORT);
    const rig = createCameraRig();
    rig.setView(proj);
    rig.snap(0, 0, 0);
    for (let i = 0; i < 600; i++) rig.update(STEP, 0, 0, 0, TOP_SPEED, 0, TOP_SPEED, 0, 0);
    const before = rig.update(STEP, 0, 0, 0, TOP_SPEED, 0, TOP_SPEED, 0, 0);
    const after = rig.update(STEP, 0, 0, 0, -TOP_SPEED, 0, TOP_SPEED, 0, 0);
    expect(Math.abs(after.x - before.x)).toBeLessThan(4);
    expect(Math.abs(after.z - before.z)).toBeLessThan(4);
  });
});

describe('follow', () => {
  it('keeps the ground plane on the car and damps height', () => {
    const rig = createCameraRig();
    rig.snap(0, 0, 0);
    const out = rig.update(STEP, 100, 10, 0, 0, 0, 0, 0, 0);
    expect(out.x).toBeCloseTo(100, 6);
    expect(out.z).toBeCloseTo(0, 6);
    expect(out.y).toBeCloseTo(10 * (1 - Math.exp(-2 * STEP)), 6);
  });
});

describe('damping', () => {
  it('converges to the same place at 30, 60 and 120 Hz', () => {
    const run = (hz: number) => {
      const rig = createCameraRig();
      rig.snap(0, 0, 0);
      let out = rig.update(0, 0, 0, 0, 0, 0, 0, 0, 0);
      for (let i = 0; i < hz; i++) out = rig.update(1 / hz, 100, 5, 20, 0, 0, 0, 0, 0);
      return { ...out };
    };
    const a = run(30);
    const b = run(60);
    const c = run(120);
    expect(a.x).toBeCloseTo(b.x, 4);
    expect(b.x).toBeCloseTo(c.x, 4);
    expect(a.y).toBeCloseTo(b.y, 4);
    expect(b.y).toBeCloseTo(c.y, 4);
    expect(a.z).toBeCloseTo(b.z, 4);
    expect(b.z).toBeCloseTo(c.z, 4);
  });
});

describe('speed zoom', () => {
  it('is a viewShort multiplier: > 1 at top speed widens the view', () => {
    const rig = createCameraRig();
    rig.snap(0, 0, 0);
    settle(rig, 10, 0);
    const rest = rig.update(STEP, 0, 0, 0, 0, 0, 0, 0, 0);
    expect(rest.zoomScale).toBeCloseTo(1, 6);

    let top = rig.update(STEP, 0, 0, 0, 0, 0, TOP_SPEED, 0, 0);
    for (let i = 0; i < 600; i++) top = rig.update(STEP, 0, 0, 0, 0, 0, TOP_SPEED, 0, 0);
    // The research doc's 0.94 is a magnification; as a viewShort scale that is 1/0.94.
    expect(top.zoomScale).toBeCloseTo(1 / SPEED_ZOOM_AT_TOP, 4);
    expect(top.zoomScale).toBeGreaterThan(1);
    expect(VIEW_SHORT * top.zoomScale).toBeGreaterThan(VIEW_SHORT);
  });

  it('clamps beyond top speed and is symmetric between directions', () => {
    const rig = createCameraRig();
    rig.snap(0, 0, 0);
    let out = rig.update(STEP, 0, 0, 0, 0, 0, TOP_SPEED * 3, 0, 0);
    for (let i = 0; i < 600; i++) out = rig.update(STEP, 0, 0, 0, 0, 0, TOP_SPEED * 3, 0, 0);
    expect(out.zoomScale).toBeCloseTo(1 / SPEED_ZOOM_AT_TOP, 4);

    rig.snap(0, 0, 0);
    for (let i = 0; i < 600; i++) out = rig.update(STEP, 0, 0, 0, 0, 0, -TOP_SPEED, 0, 0);
    expect(out.zoomScale).toBeCloseTo(1, 4);
  });
});

describe('punch', () => {
  it('tightens 3% at the end of the rise, then eases back to 1', () => {
    const rig = createCameraRig();
    rig.snap(0, 0, 0);
    settle(rig, 1);
    rig.punch();
    let out = rig.update(0, 0, 0, 0, 0, 0, 0, 0, 0);
    let peak = 1 - out.zoomScale;
    const ms = 0.001;
    for (let i = 1; i <= Math.round((PUNCH_RISE + PUNCH_FALL + 0.05) / ms); i++) {
      out = rig.update(ms, 0, 0, 0, 0, 0, 0, 0, 0);
      peak = Math.max(peak, 1 - out.zoomScale);
    }
    expect(peak).toBeCloseTo(0.03, 3);

    const atPeak = rigAtPeak();
    expect(1 - atPeak).toBeCloseTo(0.03, 3);

    expect(1 - out.zoomScale).toBeLessThan(1e-9);
  });

  it('accepts a custom amount', () => {
    const rig = createCameraRig();
    rig.snap(0, 0, 0);
    settle(rig, 1);
    rig.punch(0.05);
    let out = rig.update(0, 0, 0, 0, 0, 0, 0, 0, 0);
    for (let i = 0; i < Math.round(PUNCH_RISE / 0.001); i++) {
      out = rig.update(0.001, 0, 0, 0, 0, 0, 0, 0, 0);
    }
    expect(1 - out.zoomScale).toBeCloseTo(0.05, 3);
  });
});

describe('punch about the car', () => {
  interface PunchSample {
    /** Car offset as a fraction of the span, signed along each axis. */
    fracX: number;
    fracY: number;
    /** How much the punch tightened the view at its peak. */
    dip: number;
    /** Pre-punch offset fractions, for comparison. */
    beforeX: number;
    beforeY: number;
  }

  function samplePunch(amount: number, pixelW: number, pixelH: number): PunchSample {
    const proj = isoProjection(pixelW, pixelH, VIEW_SHORT);
    const rig = createCameraRig();
    rig.setView(proj);
    rig.snap(0, 0, 0);

    const heading = Math.PI / 2;
    const dirX = Math.sin(heading);
    const dirZ = Math.cos(heading);
    const aheadX = dirX * TOP_SPEED * 1.2;
    const aheadZ = dirZ * TOP_SPEED * 1.2;

    const fractions = (out: CameraRigOutput): [number, number] => {
      const spanX = proj.width * out.zoomScale;
      const spanY = proj.height * out.zoomScale;
      const offX = -out.x * proj.rightX - out.z * proj.rightZ;
      const offY = -out.x * proj.upX - out.y * proj.upY - out.z * proj.upZ;
      return [offX / spanX, offY / spanY];
    };

    let out = rig.update(STEP, 0, 0, 0, dirX * TOP_SPEED, dirZ * TOP_SPEED, TOP_SPEED, aheadX, aheadZ);
    for (let i = 0; i < 180; i++) {
      out = rig.update(STEP, 0, 0, 0, dirX * TOP_SPEED, dirZ * TOP_SPEED, TOP_SPEED, aheadX, aheadZ);
    }
    const [beforeX, beforeY] = fractions(out);
    const baseZoom = out.zoomScale;

    rig.punch(amount);
    for (let i = 0; i < Math.round(PUNCH_RISE / 0.001); i++) {
      out = rig.update(0.001, 0, 0, 0, dirX * TOP_SPEED, dirZ * TOP_SPEED, TOP_SPEED, aheadX, aheadZ);
    }
    const [fracX, fracY] = fractions(out);

    return {
      fracX,
      fracY,
      dip: 1 - out.zoomScale / baseZoom,
      beforeX,
      beforeY,
    };
  }

  it('keeps the car at the same fraction of the span through the peak', () => {
    for (const [w, h] of [LANDSCAPE, PORTRAIT]) {
      for (const amount of [0.03, 0.25, 0.5]) {
        const s = samplePunch(amount, w, h);
        expect(Math.abs(s.beforeX)).toBeGreaterThan(0.1);
        expect(Math.abs(s.beforeY)).toBeGreaterThan(0.02);
        expect(s.dip).toBeCloseTo(amount, 3);
        expect(Math.abs(s.fracX - s.beforeX)).toBeLessThanOrEqual(0.02 * Math.abs(s.beforeX));
        expect(Math.abs(s.fracY - s.beforeY)).toBeLessThanOrEqual(0.02 * Math.abs(s.beforeY));
      }
    }
  });
});

function rigAtPeak(): number {
  const rig = createCameraRig();
  rig.snap(0, 0, 0);
  settle(rig, 1);
  rig.punch();
  let out = rig.update(0, 0, 0, 0, 0, 0, 0, 0, 0);
  for (let i = 0; i < Math.round(PUNCH_RISE / 0.001); i++) {
    out = rig.update(0.001, 0, 0, 0, 0, 0, 0, 0, 0);
  }
  return out.zoomScale;
}

describe('shake', () => {
  it('never exceeds its requested cel amplitude and decays to zero', () => {
    const rig = createCameraRig(7);
    rig.snap(0, 0, 0);
    rig.shake(2, 0.09);
    let max = 0;
    let out = rig.update(0, 0, 0, 0, 0, 0, 0, 0, 0);
    for (let i = 0; i < 120; i++) {
      out = rig.update(1 / 1200, 0, 0, 0, 0, 0, 0, 0, 0);
      max = Math.max(max, Math.hypot(out.shakeX, out.shakeY));
    }
    expect(max).toBeLessThanOrEqual(2 + 1e-9);
    expect(max).toBeGreaterThan(0.5);
    expect(out.shakeX).toBe(0);
    expect(out.shakeY).toBe(0);
  });

  it('caps a request above 2 cel px', () => {
    const rig = createCameraRig(7);
    rig.snap(0, 0, 0);
    rig.shake(8, 0.2);
    let max = 0;
    let out = rig.update(0, 0, 0, 0, 0, 0, 0, 0, 0);
    for (let i = 0; i < 100; i++) {
      out = rig.update(1 / 500, 0, 0, 0, 0, 0, 0, 0, 0);
      max = Math.max(max, Math.hypot(out.shakeX, out.shakeY));
    }
    expect(max).toBeLessThanOrEqual(2 + 1e-9);
  });
});

describe('hit-stop', () => {
  it('returns timeScale 0 for the duration and 1 afterwards', () => {
    const rig = createCameraRig();
    rig.snap(0, 0, 0);
    rig.hitStop(45);
    expect(rig.update(0.02, 0, 0, 0, 0, 0, 0, 0, 0).timeScale).toBe(0);
    expect(rig.update(0.02, 0, 0, 0, 0, 0, 0, 0, 0).timeScale).toBe(0);
    expect(rig.update(0.02, 0, 0, 0, 0, 0, 0, 0, 0).timeScale).toBe(0);
    expect(rig.update(0.02, 0, 0, 0, 0, 0, 0, 0, 0).timeScale).toBe(1);
  });

  it('takes the maximum remaining time, not the sum', () => {
    const rig = createCameraRig();
    rig.snap(0, 0, 0);
    rig.hitStop(45);
    rig.hitStop(20);
    let frozen = 0;
    for (let i = 0; i < 200; i++) {
      if (rig.update(0.001, 0, 0, 0, 0, 0, 0, 0, 0).timeScale === 0) frozen++;
    }
    expect(frozen).toBe(45);

    rig.hitStop(20);
    rig.hitStop(45);
    frozen = 0;
    for (let i = 0; i < 200; i++) {
      if (rig.update(0.001, 0, 0, 0, 0, 0, 0, 0, 0).timeScale === 0) frozen++;
    }
    expect(frozen).toBe(45);
  });
});

describe('snap', () => {
  it('drops the lead and the height lag in one step', () => {
    const rig = createCameraRig();
    rig.setView(isoProjection(LANDSCAPE[0], LANDSCAPE[1], VIEW_SHORT));
    rig.snap(0, 0, 0);
    for (let i = 0; i < 300; i++) rig.update(STEP, 0, 0, 0, TOP_SPEED, 0, TOP_SPEED, 0, 0);
    let out = rig.update(STEP, 0, 0, 0, TOP_SPEED, 0, TOP_SPEED, 0, 0);
    expect(Math.hypot(out.x, out.z)).toBeGreaterThan(10);

    rig.snap(100, 7, -40);
    out = rig.update(0, 100, 7, -40, 0, 0, 0, 0, 0);
    expect(out.x).toBe(100);
    expect(out.y).toBe(7);
    expect(out.z).toBe(-40);
  });
});

describe('determinism', () => {
  it('repeats exactly for the same seed', () => {
    const sample = (seed: number) => {
      const rig = createCameraRig(seed);
      rig.snap(0, 0, 0);
      rig.shake(2, 0.2);
      rig.punch();
      const frames: CameraRigOutput[] = [];
      for (let i = 0; i < 30; i++) {
        frames.push({ ...rig.update(STEP, 0, 0, 0, 4, 1, 8, 0, 0) });
      }
      return frames;
    };
    expect(sample(3)).toEqual(sample(3));
    expect(sample(3)).not.toEqual(sample(4));
  });
});
