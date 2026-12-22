import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { BiomePrint, PrintRoleName } from '../core/types';
import { CAR_FLAG, markPrintFlags, toonMaterial } from '../render/materials';
import { roleRecipe } from '../render/recipes';
import { buildCar, type CarRig } from './carModel';

/**
 * The PB ghost: the player's car printed as Ditko's astral form — a flat pale
 * tint inside a full heavy keyline, the glass and trim knocked out in paper.
 *
 * It carries the CAR role flag, which is what supplies the hero's two-pixel
 * keyline and zero registration; the CAR path also prints its fills flat and
 * unscreened (a flat tint, not a screen door, so the phantom never averages to
 * grey). The hero's contact spot and occlusion disc stay the hero's: the spot is
 * `pipeline.setBlob` from the hero pose and PLATE only tags `!isCar` pixels with
 * it, and the disc is drawn on occluder pixels at the hero's depth. F2 hides the
 * phantom only while its projected footprint would touch the hero's keyline, so
 * the shared flag never merges them.
 *
 * A solid-K rival and a 50% dither were both tried and rejected on screen: black
 * read as a police sedan and pulled the eye harder than the hero, and the dither
 * averaged to grey on the pale road.
 */

/** Parts knocked out of the tint in paper. */
const PAPER_PARTS: ReadonlySet<PrintRoleName> = new Set(['carGlass', 'carAccent']);

export function ghostPlate(role: PrintRoleName): 'paper' | 'body' {
  return PAPER_PARTS.has(role) ? 'paper' : 'body';
}

export interface GhostInk {
  /** Paper recipe, used to knock the glass and trim out of the body. */
  paper: number;
  /** The biome's flat astral tint for the body and everything else. */
  body: number;
}

/**
 * Resolves a biome's two ghost plates. The body must be a plain tint: a solid-K
 * `ghost` role would print the black rival the review rejected.
 */
export function ghostInk(print: BiomePrint): GhostInk {
  const paper = roleRecipe(print, 'paper');
  const body = roleRecipe(print, 'ghost');
  if (print.recipes[body]?.k === true) {
    throw new Error('the ghost role must be a flat tint, not a solid key recipe');
  }
  return { paper, body };
}

export interface GhostCar {
  readonly visible: boolean;
  setVisible(visible: boolean): void;
  /** `heading` is the velocity yaw; the body prints at `bodyYaw` (heading + drift). */
  setPose(x: number, y: number, z: number, heading: number, bodyYaw: number): void;
  dispose(): void;
}

/** The printed car's footprint, in metres: 2 m across, 4.2 m nose to tail. */
const CAR_HALF_WIDTH = 1;
const CAR_HALF_LENGTH = 2.1;
/** Mid-body: the keyline wraps this height, so the footprint covers the silhouette. */
const CAR_BODY_HEIGHT = 0.75;

/**
 * Paper, in CSS px, kept between the two footprints. The keylines must never meet, and a
 * cel pixel is 2–3 CSS px at the phone defaults, so 6 px is a clear gap on screen.
 */
export const GHOST_KEYLINE_MARGIN = 6;

export interface ScreenPoint {
  x: number;
  y: number;
}

/** A car's projected footprint, four screen points in order around the car. */
export type ScreenQuad = readonly ScreenPoint[];

/** One reused vertex keeps the per-frame projection free of allocation. */
const corner = new THREE.Vector3();

/**
 * Projects a car's footprint corners into CSS-px screen points; y is down, as in the DOM.
 * `out` must hold four points. A quad, not its bounding box: a car is 45° to this camera
 * for much of the lap, and the box around a diagonal car is half a car too wide.
 */
export function ghostScreenQuad(
  camera: THREE.Camera,
  x: number,
  y: number,
  z: number,
  bodyYaw: number,
  cssW: number,
  cssH: number,
  out: ScreenPoint[],
): ScreenQuad {
  const sin = Math.sin(bodyYaw);
  const cos = Math.cos(bodyYaw);
  for (let i = 0; i < 4; i++) {
    const lx = i === 0 || i === 3 ? CAR_HALF_WIDTH : -CAR_HALF_WIDTH;
    const lz = i < 2 ? CAR_HALF_LENGTH : -CAR_HALF_LENGTH;
    corner.set(x + lx * cos + lz * sin, y + CAR_BODY_HEIGHT, z - lx * sin + lz * cos).project(camera);
    out[i].x = (corner.x * 0.5 + 0.5) * cssW;
    out[i].y = (0.5 - corner.y * 0.5) * cssH;
  }
  return out;
}

/** True when every edge normal of `a` leaves `b` within `marginPx` of it. */
function touches(a: ScreenQuad, b: ScreenQuad, marginPx: number): boolean {
  for (let i = 0; i < 4; i++) {
    const p = a[i];
    const q = a[(i + 1) % 4];
    const nx = p.y - q.y;
    const ny = q.x - p.x;
    const length = Math.hypot(nx, ny);
    if (length === 0) continue;
    let aMin = Infinity;
    let aMax = -Infinity;
    let bMin = Infinity;
    let bMax = -Infinity;
    for (let k = 0; k < 4; k++) {
      const da = a[k].x * nx + a[k].y * ny;
      const db = b[k].x * nx + b[k].y * ny;
      if (da < aMin) aMin = da;
      if (da > aMax) aMax = da;
      if (db < bMin) bMin = db;
      if (db > bMax) bMax = db;
    }
    if (Math.max(bMin - aMax, aMin - bMax) >= marginPx * length) return false;
  }
  return true;
}

/**
 * True while the two footprints are closer than `marginPx`. A screen test, not a world
 * radius: two cars side by side are metres apart in XZ yet never cover each other, and a
 * 6 m radius hid the ghost through most of a dead heat.
 */
export function ghostOverlapsHero(hero: ScreenQuad, ghost: ScreenQuad, marginPx: number): boolean {
  return touches(hero, ghost, marginPx) && touches(ghost, hero, marginPx);
}

export interface GhostGate {
  /** Feed this frame's overlap; returns whether the ghost may draw. */
  update(overlaps: boolean): boolean;
  reset(): void;
}

/**
 * Hiding is immediate so a keyline never touches; showing waits `holdFrames` clear frames,
 * so a box grazing the margin for one frame cannot make the phantom flicker.
 */
export function createGhostGate(holdFrames = 3): GhostGate {
  let visible = false;
  let clear = 0;
  return {
    update(overlaps: boolean): boolean {
      if (overlaps) {
        visible = false;
        clear = 0;
        return visible;
      }
      if (!visible && ++clear >= holdFrames) visible = true;
      return visible;
    },
    reset(): void {
      visible = false;
      clear = 0;
    },
  };
}

type Plate = 'paper' | 'body';

/**
 * The phantom never rolls, steers or spins a wheel, so its parts are baked at rest
 * into one mesh per plate. Fourteen meshes cost more draws than the frame can spare,
 * and posing a single group is all the ghost needs.
 */
function mergePlates(rig: CarRig, plates: Record<Plate, THREE.Material>): THREE.Group {
  rig.group.updateMatrixWorld(true);
  const buckets: Record<Plate, THREE.BufferGeometry[]> = { paper: [], body: [] };
  const originals: THREE.BufferGeometry[] = [];
  rig.group.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    originals.push(mesh.geometry);
    const plate: Plate = mesh.material === plates.paper ? 'paper' : 'body';
    buckets[plate].push(mesh.geometry.clone().applyMatrix4(mesh.matrixWorld));
  });
  for (const geometry of originals) geometry.dispose();

  const group = new THREE.Group();
  for (const plate of ['paper', 'body'] as const) {
    const geometries = buckets[plate];
    if (geometries.length === 0) continue;
    const merged = mergeGeometries(geometries, false);
    for (const geometry of geometries) geometry.dispose();
    if (!merged) throw new Error(`the ghost's ${plate} plate would not merge`);
    const mesh = new THREE.Mesh(merged, plates[plate]);
    mesh.name = `ghost-${plate}`;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    group.add(mesh);
  }
  return group;
}

export function createGhostCar(scene: THREE.Object3D, print: BiomePrint): GhostCar {
  const ink = ghostInk(print);
  const paperMaterial = toonMaterial({ recipe: ink.paper });
  const bodyMaterial = toonMaterial({ recipe: ink.body });
  const rig: CarRig = buildCar({
    shadows: false,
    material: (role) => (ghostPlate(role) === 'paper' ? paperMaterial : bodyMaterial),
  });
  const group = mergePlates(rig, { paper: paperMaterial, body: bodyMaterial });
  group.name = 'ghost-car';
  markPrintFlags(group, CAR_FLAG);
  // Hidden until a PB playback has a pose; creating it must never flash a car at the origin.
  group.visible = false;
  scene.add(group);

  return {
    get visible(): boolean {
      return group.visible;
    },
    setVisible(visible: boolean): void {
      group.visible = visible;
    },
    setPose(x: number, y: number, z: number, _heading: number, bodyYaw: number): void {
      group.position.set(x, y, z);
      group.rotation.y = bodyYaw;
    },
    dispose(): void {
      group.removeFromParent();
      group.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (mesh.isMesh) mesh.geometry.dispose();
      });
      paperMaterial.dispose();
      bodyMaterial.dispose();
    },
  };
}
