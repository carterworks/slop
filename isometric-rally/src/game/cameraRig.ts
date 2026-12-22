import { createNoise2D } from '../core/noise';
import { HANDLING } from '../car/physics';
import type { IsoProjection } from '../render/isoCamera';

/** Speed at which the speed-zoom reaches its widest view: the car's real road top speed. */
export const TOP_SPEED = HANDLING.topSpeed.road;
/** Magnification at top speed from the handling research; below 1 means wider. */
export const SPEED_ZOOM_AT_TOP = 0.94;
export const PUNCH_RISE = 0.08;
export const PUNCH_FALL = 0.25;
/** The car never comes closer than this fraction of the screen to any edge. */
export const EDGE_MARGIN = 0.26;
/**
 * Portrait's short axis is the width, and at 390x844 nine tenths of the centreline leaves
 * through a side edge. Most of the road-ahead comes from letting the car ride nearer the
 * trailing side edge, not from widening the whole frame: a 1.4 widen keeps the hero
 * readable while the 0.20 side margin buys almost all of the road that 1.6 did.
 */
export const PORTRAIT_WIDEN = 1.4;
/** Portrait-only horizontal edge margin; vertical and landscape keep `EDGE_MARGIN`. */
export const PORTRAIT_EDGE_MARGIN_X = 0.2;

const MAX_SHAKE_CELLS = 2;
const LEAD_RATE = 1.5;
const HEIGHT_RATE = 2;
const ZOOM_RATE = 3;
const SHAKE_HZ = 22;

/** What the rig needs to know about the fixed camera and the viewport. */
export type FrameView = IsoProjection;

export interface CameraRigOutput {
  x: number;
  y: number;
  z: number;
  /**
   * Direct multiplier for the camera's base view. `viewShort` is metres across the short
   * screen axis, so a value above 1 widens the view and one below 1 tightens it.
   */
  zoomScale: number;
  /** Offset in cel pixels, to be added after the camera's pixel-grid snapping. */
  shakeX: number;
  shakeY: number;
  /** 0 during hit-stop, otherwise 1. Multiply the simulation dt by this. */
  timeScale: number;
}

export interface CameraRig {
  /**
   * `aheadX`/`aheadZ` is the centreline point about a second down the road: the lead
   * follows where the road is going, not the instantaneous velocity. Pass the car's own
   * position (e.g. on the autopilot) to fall back to the velocity direction.
   */
  update(
    dt: number,
    carX: number,
    carY: number,
    carZ: number,
    velX: number,
    velZ: number,
    speed: number,
    aheadX: number,
    aheadZ: number,
  ): CameraRigOutput;
  punch(amount?: number): void;
  shake(cels: number, seconds: number): void;
  hitStop(ms: number): void;
  snap(x: number, y: number, z: number): void;
}

export interface FramedCameraRig extends CameraRig {
  /** The camera basis and base view size; changes only on resize. */
  setView(view: FrameView): void;
}

function punchCurve(t: number): number {
  if (t <= 0) return 0;
  if (t < PUNCH_RISE) {
    const u = t / PUNCH_RISE;
    return 1 - (1 - u) * (1 - u);
  }
  const u = (t - PUNCH_RISE) / PUNCH_FALL;
  return u >= 1 ? 0 : 0.5 + 0.5 * Math.cos(Math.PI * u);
}

export function createCameraRig(seed = 1): FramedCameraRig {
  const noise = createNoise2D(seed);

  // The default is IsoCamera's 844x390 framing; main feeds the real one on resize.
  const view: FrameView = {
    rightX: Math.SQRT1_2,
    rightY: 0,
    rightZ: -Math.SQRT1_2,
    upX: -Math.SQRT1_2 / Math.sqrt(5),
    upY: 2 / Math.sqrt(5),
    upZ: -Math.SQRT1_2 / Math.sqrt(5),
    width: 64.9,
    height: 30,
    portrait: false,
  };

  let focusX = 0;
  let focusY = 0;
  let focusZ = 0;
  let heightY = 0;
  let leadScreenX = 0;
  let leadScreenY = 0;
  let initialised = false;

  let zoom = 1;
  let punchElapsed = 0;
  let punchAmount = 0;

  let shakeElapsed = 0;
  let shakeCels = 0;
  let shakeDuration = 0;
  let clock = 0;

  let hitStopMs = 0;

  const out: CameraRigOutput = {
    x: 0,
    y: 0,
    z: 0,
    zoomScale: 1,
    shakeX: 0,
    shakeY: 0,
    timeScale: 1,
  };

  function setView(next: FrameView): void {
    view.rightX = next.rightX;
    view.rightY = next.rightY;
    view.rightZ = next.rightZ;
    view.upX = next.upX;
    view.upY = next.upY;
    view.upZ = next.upZ;
    view.width = next.width;
    view.height = next.height;
    view.portrait = next.portrait;
  }

  function update(
    dt: number,
    carX: number,
    carY: number,
    carZ: number,
    velX: number,
    velZ: number,
    speed: number,
    aheadX: number,
    aheadZ: number,
  ): CameraRigOutput {
    const speedRatio = Math.min(Math.max(speed, 0) / TOP_SPEED, 1);
    const zoomGoal = 1 + speedRatio * (1 / SPEED_ZOOM_AT_TOP - 1);
    zoom += (zoomGoal - zoom) * (1 - Math.exp(-dt * ZOOM_RATE));

    clock += dt;

    let punchDip = 0;
    if (punchAmount > 0) {
      punchElapsed += dt;
      punchDip = punchAmount * punchCurve(punchElapsed);
      if (punchElapsed >= PUNCH_RISE + PUNCH_FALL) {
        punchAmount = 0;
        punchElapsed = 0;
      }
    }

    // The lead is authored on screen: push the car toward the trailing edge along the
    // direction the road is heading, far enough that the next corner stays in frame, but
    // never past the edge margin. A per-axis clamp keeps diagonal headings inside the box.
    // The lead is authored against the unpunched span; the punch then shrinks the offset
    // by the same factor as the span, so the view tightens around the car instead of
    // shoving it toward the corner.
    const baseScale = zoom * (view.portrait ? PORTRAIT_WIDEN : 1);
    const leadKeep = 1 - punchDip;
    const scale = baseScale * leadKeep;
    const spanX = view.width * baseScale;
    const spanY = view.height * baseScale;
    let goalX = 0;
    let goalY = 0;
    if (speedRatio > 0) {
      let dirWorldX = aheadX - carX;
      let dirWorldZ = aheadZ - carZ;
      let worldLen = Math.sqrt(dirWorldX * dirWorldX + dirWorldZ * dirWorldZ);
      if (worldLen < 1e-3) {
        dirWorldX = velX;
        dirWorldZ = velZ;
        worldLen = Math.sqrt(dirWorldX * dirWorldX + dirWorldZ * dirWorldZ);
      }
      if (worldLen > 1e-4) {
        const screenX = (dirWorldX * view.rightX + dirWorldZ * view.rightZ) / worldLen;
        const screenY = (dirWorldX * view.upX + dirWorldZ * view.upZ) / worldLen;
        const len = Math.sqrt(screenX * screenX + screenY * screenY);
        if (len > 1e-4) {
          const dirX = screenX / len;
          const dirY = screenY / len;
          const maxX = (0.5 - (view.portrait ? PORTRAIT_EDGE_MARGIN_X : EDGE_MARGIN)) * spanX;
          const maxY = (0.5 - EDGE_MARGIN) * spanY;
          const pushX = Math.abs(dirX) > 1e-6 ? maxX / Math.abs(dirX) : Infinity;
          const pushY = Math.abs(dirY) > 1e-6 ? maxY / Math.abs(dirY) : Infinity;
          const push = Math.min(pushX, pushY) * speedRatio;
          goalX = dirX * push;
          goalY = dirY * push;
        }
      }
    }

    // Damp the offset, not the camera position: a first-order filter on a moving goal
    // trails it by speed/rate, which would eat the whole portrait lead.
    const k = 1 - Math.exp(-dt * LEAD_RATE);
    leadScreenX += (goalX - leadScreenX) * k;
    leadScreenY += (goalY - leadScreenY) * k;

    focusX = carX + (view.rightX * leadScreenX + view.upX * leadScreenY) * leadKeep;
    focusZ = carZ + (view.rightZ * leadScreenX + view.upZ * leadScreenY) * leadKeep;

    if (!initialised) {
      heightY = carY;
      initialised = true;
    } else {
      heightY += (carY - heightY) * (1 - Math.exp(-dt * HEIGHT_RATE));
    }
    // The vertical part of the screen-space lead is a world Y shift; follow() passes it
    // through as part of the lead, so the car really sits toward the trailing edge.
    focusY = heightY + view.upY * leadScreenY * leadKeep;

    let shakeX = 0;
    let shakeY = 0;
    if (shakeCels > 0) {
      shakeElapsed += dt;
      if (shakeElapsed >= shakeDuration) {
        shakeCels = 0;
        shakeElapsed = 0;
        shakeDuration = 0;
      } else {
        const u = shakeElapsed / shakeDuration;
        const amplitude = shakeCels * (1 - u) * (1 - u);
        let nx = noise(clock * SHAKE_HZ, 0.5);
        let ny = noise(0.5, clock * SHAKE_HZ + 17.3);
        const len = Math.sqrt(nx * nx + ny * ny);
        if (len > 1) {
          nx /= len;
          ny /= len;
        }
        shakeX = nx * amplitude;
        shakeY = ny * amplitude;
      }
    }

    let timeScale = 1;
    if (hitStopMs > 0) {
      timeScale = 0;
      hitStopMs = Math.max(0, hitStopMs - dt * 1000);
    }

    out.x = focusX;
    out.y = focusY;
    out.z = focusZ;
    out.zoomScale = scale;
    out.shakeX = shakeX;
    out.shakeY = shakeY;
    out.timeScale = timeScale;
    return out;
  }

  function punch(amount = 0.03): void {
    const active = punchAmount * punchCurve(punchElapsed);
    punchAmount = Math.max(amount, active);
    punchElapsed = 0;
  }

  function shake(cels: number, seconds: number): void {
    const amplitude = Math.min(Math.max(cels, 0), MAX_SHAKE_CELLS);
    if (amplitude <= 0 || seconds <= 0) return;
    const remaining =
      shakeCels > 0 && shakeElapsed < shakeDuration
        ? shakeCels * (1 - shakeElapsed / shakeDuration) * (1 - shakeElapsed / shakeDuration)
        : 0;
    if (amplitude >= remaining) {
      shakeCels = amplitude;
      shakeDuration = seconds;
      shakeElapsed = 0;
    }
  }

  function hitStop(ms: number): void {
    hitStopMs = Math.max(hitStopMs, ms);
  }

  function snap(x: number, y: number, z: number): void {
    focusX = x;
    focusY = y;
    focusZ = z;
    heightY = y;
    leadScreenX = 0;
    leadScreenY = 0;
    initialised = true;
  }

  return { setView, update, punch, shake, hitStop, snap };
}
