import * as THREE from 'three';

export const AZIMUTH = Math.PI / 4;
/** atan(0.5): the classic 2:1 pixel-art dimetric angle. */
export const ELEVATION = Math.atan(0.5);
/** Camera standoff. Orthographic, so this only affects fog and depth precision. */
export const CAMERA_DISTANCE = 220;

/** Default world metres across the screen's short axis. */
export const DEFAULT_VIEW_SHORT = 30;

/** The fixed camera basis and framing size, as plain numbers. */
export interface IsoProjection {
  rightX: number;
  rightY: number;
  rightZ: number;
  upX: number;
  upY: number;
  upZ: number;
  /** World metres visible horizontally at `viewShort`. */
  width: number;
  /** World metres visible vertically at `viewShort`. */
  height: number;
  portrait: boolean;
}

/**
 * The fixed 2:1 camera's basis and visible extents for a viewport. Pure so framing maths
 * (the lead-ahead offset) can be tested without a renderer or a THREE camera.
 */
export function isoProjection(
  pixelW: number,
  pixelH: number,
  viewShort = DEFAULT_VIEW_SHORT,
): IsoProjection {
  const aspect = pixelW / pixelH;
  const sinAz = Math.sin(AZIMUTH);
  const cosAz = Math.cos(AZIMUTH);
  const sinEl = Math.sin(ELEVATION);
  const cosEl = Math.cos(ELEVATION);
  const portrait = aspect < 1;
  const height = portrait ? viewShort / aspect : viewShort;
  return {
    rightX: cosAz,
    rightY: 0,
    rightZ: -sinAz,
    upX: -sinEl * sinAz,
    upY: cosEl,
    upZ: -sinEl * cosAz,
    width: height * aspect,
    height,
    portrait,
  };
}

/**
 * Fixed-angle orthographic camera that follows a target. Its position is snapped to
 * the low-res pixel grid along the camera's own right/up axes so static scenery never
 * shimmers while the camera moves.
 */
export class IsoCamera {
  readonly camera: THREE.OrthographicCamera;
  /**
   * World metres across the screen's *short* axis; the long axis follows the viewport
   * aspect. Sizing by the short side (rather than by height) keeps metres-per-CSS-pixel
   * constant when a phone is turned, so the car is the same size in portrait and
   * landscape, and the visible area is the same in both.
   */
  viewShort = DEFAULT_VIEW_SHORT;
  /** World metres visible horizontally. */
  viewWidth = DEFAULT_VIEW_SHORT;
  /** World metres visible vertically. */
  viewHeight = DEFAULT_VIEW_SHORT;
  /** True while the viewport is taller than it is wide. */
  portrait = false;
  /**
   * The camera focus in target pixels along its own right/up axes. The print pass adds
   * this to `gl_FragCoord` so Ben-Day screens and hatching stay glued to the world as the
   * camera pans, while the paper stays glued to the sheet.
   */
  readonly screenOffset = new THREE.Vector2();
  private focus = new THREE.Vector3();
  private readonly dir: THREE.Vector3;
  private readonly right: THREE.Vector3;
  readonly up: THREE.Vector3;
  private initialised = false;
  private tmp = new THREE.Vector3();

  constructor() {
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, CAMERA_DISTANCE * 2);
    this.dir = new THREE.Vector3(
      Math.cos(ELEVATION) * Math.sin(AZIMUTH),
      Math.sin(ELEVATION),
      Math.cos(ELEVATION) * Math.cos(AZIMUTH),
    ).normalize();
    this.camera.position.copy(this.dir).multiplyScalar(CAMERA_DISTANCE);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateMatrixWorld();
    this.camera.matrixWorldInverse.copy(this.camera.matrixWorld).invert();
    this.right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
    this.up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
  }

  resize(pixelW: number, pixelH: number): void {
    const aspect = pixelW / pixelH;
    this.portrait = aspect < 1;
    this.viewHeight = aspect >= 1 ? this.viewShort : this.viewShort / aspect;
    this.viewWidth = this.viewHeight * aspect;
    this.camera.left = -this.viewWidth / 2;
    this.camera.right = this.viewWidth / 2;
    this.camera.top = this.viewHeight / 2;
    this.camera.bottom = -this.viewHeight / 2;
    this.camera.updateProjectionMatrix();
  }

  /** `lead` shifts the framing ahead of the car (world-space offset). */
  follow(target: THREE.Vector3, lead: THREE.Vector3, dt: number, pixelH: number): void {
    const goal = this.tmp.copy(target).add(lead);
    if (!this.initialised) {
      this.focus.copy(goal);
      this.initialised = true;
    } else {
      this.focus.lerp(goal, 1 - Math.exp(-dt * 6));
    }
    const px = this.viewHeight / pixelH;
    const r = Math.round(this.focus.dot(this.right) / px) * px;
    const u = Math.round(this.focus.dot(this.up) / px) * px;
    this.screenOffset.set(r / px, u / px);
    const f = this.focus.dot(this.dir);
    this.camera.position
      .copy(this.right).multiplyScalar(r)
      .addScaledVector(this.up, u)
      .addScaledVector(this.dir, f + CAMERA_DISTANCE);
    this.camera.updateMatrixWorld();
    // step() projects the car and its ground point before render() runs, so keep the
    // inverse current here instead of one frame stale.
    this.camera.matrixWorldInverse.copy(this.camera.matrixWorld).invert();
  }

  snapToTarget(): void {
    this.initialised = false;
  }

  /** A world-space direction expressed in the camera's view space (the camera is fixed). */
  toViewDirection(world: THREE.Vector3, out: THREE.Vector3): THREE.Vector3 {
    return out.set(world.dot(this.right), world.dot(this.up), -world.dot(this.dir));
  }
}
