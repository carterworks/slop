import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { PrintRoleName } from '../core/types';
import { toonMaterial } from '../render/materials';
import { getActivePrint, roleRecipe } from '../render/recipes';
import type { CarPose } from './pose';

export interface CarRig {
  group: THREE.Group;
  apply(pose: CarPose): void;
  /** World tyre contact points [FL, FR, RL, RR] after apply(). */
  wheelContacts(out: THREE.Vector3[]): THREE.Vector3[];
}

export interface CarBuildOptions {
  /**
   * Material for one print role. The hero uses the role lookup; the PB ghost
   * overrides it with paper + key-plate materials.
   */
  material?: (role: PrintRoleName) => THREE.Material;
  /** Defaults true. The ghost must not cast or receive shadows. */
  shadows?: boolean;
}

const WHEEL_RADIUS = 0.33;
const WHEEL_WIDTH = 0.26;
/** Wide enough that the wheels clear the 1.8 m body, or the car reads as a slab. */
const TRACK_HALF = 0.94;
const AXLE_FRONT = 1.28;
const AXLE_REAR = -1.3;

function shade(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = geo.toNonIndexed();
  g.computeVertexNormals();
  return g;
}

function box(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  rx = 0,
): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx !== 0) g.rotateX(rx);
  g.translate(x, y, z);
  return shade(g);
}

interface Wheel {
  mesh: THREE.Mesh;
  pivot: THREE.Group | null;
}

/** Writes the per-vertex recipe the print material reads instead of a uniform. */
function authorRecipe(geo: THREE.BufferGeometry, recipe: number): THREE.BufferGeometry {
  const count = geo.getAttribute('position').count;
  geo.setAttribute('aRecipe', new THREE.Float32BufferAttribute(new Float32Array(count).fill(recipe), 1));
  geo.setAttribute('aStepBias', new THREE.Float32BufferAttribute(new Float32Array(count), 1));
  return geo;
}

export function buildCar(options: CarBuildOptions = {}): CarRig {
  const materialFor =
    options.material ?? ((role: PrintRoleName) => toonMaterial({ role }));
  const shadows = options.shadows ?? true;
  const group = new THREE.Group();
  group.name = 'car';

  const bodyPivot = new THREE.Group();
  bodyPivot.name = 'body';
  group.add(bodyPivot);

  const parts = new Map<PrintRoleName, THREE.BufferGeometry[]>();
  const add = (role: PrintRoleName, geo: THREE.BufferGeometry) => {
    const list = parts.get(role);
    if (list) list.push(geo);
    else parts.set(role, [geo]);
  };

  add('carBody', box(1.8, 0.52, 3.9, 0, 0.64, 0));
  add('carBody', box(1.72, 0.2, 3.3, 0, 1.0, -0.1));
  add('carBody', box(1.66, 0.08, 1.35, 0, 1.09, 1.28));
  add('carBody', box(1.6, 0.1, 1.95, 0, 1.42, -0.3));

  add('carGlass', box(1.52, 0.32, 1.85, 0, 1.24, -0.3));

  add('carAccent', box(1.82, 0.26, 0.28, 0, 0.5, 1.92));
  add('carAccent', box(1.82, 0.26, 0.28, 0, 0.5, -1.92));
  add('carAccent', box(1.5, 0.05, 0.36, 0, 1.24, -1.72));
  add('carAccent', box(0.07, 0.26, 0.14, -0.6, 1.09, -1.7));
  add('carAccent', box(0.07, 0.26, 0.14, 0.6, 1.09, -1.7));
  add('carAccent', box(0.12, 0.08, 0.1, -0.94, 1.12, 0.62));
  add('carAccent', box(0.12, 0.08, 0.1, 0.94, 1.12, 0.62));
  add('carAccent', box(0.56, 0.1, 0.6, 0, 1.51, 0.2));

  add('carStripe', box(0.26, 0.014, 1.35, -0.3, 1.135, 1.28));
  add('carStripe', box(0.26, 0.014, 1.35, 0.3, 1.135, 1.28));
  add('carStripe', box(0.26, 0.014, 1.95, -0.3, 1.474, -0.3));
  add('carStripe', box(0.26, 0.014, 1.95, 0.3, 1.474, -0.3));

  add('carTyre', box(1.2, 0.16, 0.06, 0, 0.78, 2.06));
  add('carTyre', box(1.34, 0.1, 0.24, 0, 1.15, 1.7));
  add('carTyre', box(0.26, 0.2, 0.04, -0.78, 0.25, -1.64));
  add('carTyre', box(0.26, 0.2, 0.04, 0.78, 0.25, -1.64));
  add('carTyre', box(0.26, 0.2, 0.04, -0.78, 0.25, 0.94));
  add('carTyre', box(0.26, 0.2, 0.04, 0.78, 0.25, 0.94));

  for (const side of [-1, 1]) {
    add('carTyre', box(0.1, 0.26, 0.86, side * 0.94, 0.63, AXLE_FRONT));
    add('carTyre', box(0.1, 0.26, 0.86, side * 0.94, 0.63, AXLE_REAR));
  }

  add('carStripe', box(0.28, 0.14, 0.04, -0.62, 0.88, 2.07));
  add('carStripe', box(0.28, 0.14, 0.04, 0.62, 0.88, 2.07));
  for (const x of [-0.54, -0.18, 0.18, 0.54]) {
    add('carStripe', box(0.2, 0.1, 0.05, x, 1.17, 1.83));
  }

  add('carTyre', box(0.24, 0.16, 0.04, -0.66, 0.8, -2.04));
  add('carTyre', box(0.24, 0.16, 0.04, 0.66, 0.8, -2.04));

  // The car prints at step 0, so its shadow side is authored: a darker sill panel
  // and a few K spots low on each flank. Ditko spotting, not a grey gradient.
  add('carShadow', box(0.03, 0.14, 2.9, -0.902, 0.52, -0.05));
  add('carShadow', box(0.03, 0.14, 2.9, 0.902, 0.52, -0.05));
  for (const side of [-1, 1]) {
    for (const z of [-1.15, -0.35, 0.45, 1.2]) {
      add('carTyre', box(0.016, 0.1, 0.34, side * 0.909, 0.64, z));
    }
  }
  add('carTyre', box(1.5, 0.05, 3.1, 0, 0.39, 0));

  const roundel = new THREE.CircleGeometry(0.27, 10);
  for (const side of [-1, 1]) {
    const disc = roundel.clone();
    disc.rotateY(side * Math.PI * 0.5);
    disc.translate(side * 0.904, 0.72, 0.12);
    add('carStripe', shade(disc));
    add('carTyre', box(0.014, 0.16, 0.16, side * 0.916, 0.72, 0.12));
  }
  roundel.dispose();

  // The hero prints every part from one material that reads `aRecipe`. The ghost
  // overrides the material per role and merges its plates by material identity, so
  // it needs the parts kept apart here.
  const heroMaterial = options.material ? null : toonMaterial({ vertexColors: true });

  if (heroMaterial) {
    const print = getActivePrint();
    const baked: THREE.BufferGeometry[] = [];
    for (const [role, geos] of parts) {
      const recipe = roleRecipe(print, role);
      for (const g of geos) baked.push(authorRecipe(g, recipe));
    }
    const merged = mergeGeometries(baked, false);
    if (!merged) throw new Error('the hero car body would not merge');
    const mesh = new THREE.Mesh(merged, heroMaterial);
    mesh.name = 'car-body';
    mesh.castShadow = shadows;
    mesh.receiveShadow = shadows;
    bodyPivot.add(mesh);
    for (const g of baked) g.dispose();
  } else {
    for (const [role, geos] of parts) {
      const merged = mergeGeometries(geos, false);
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, materialFor(role));
      mesh.castShadow = shadows;
      mesh.receiveShadow = shadows;
      bodyPivot.add(mesh);
      for (const g of geos) g.dispose();
    }
  }

  const makeTyre = (): THREE.BufferGeometry =>
    shade(
      new THREE.CylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS, WHEEL_WIDTH, 8).rotateZ(
        Math.PI * 0.5,
      ),
    );
  const makeRim = (): THREE.BufferGeometry =>
    shade(
      new THREE.CylinderGeometry(0.2, 0.2, WHEEL_WIDTH + 0.02, 8).rotateZ(
        Math.PI * 0.5,
      ),
    );

  const wheels: Wheel[] = [];
  const layout: [number, number, boolean][] = [
    [-TRACK_HALF, AXLE_FRONT, true],
    [TRACK_HALF, AXLE_FRONT, true],
    [-TRACK_HALF, AXLE_REAR, false],
    [TRACK_HALF, AXLE_REAR, false],
  ];
  const mount = (meshes: THREE.Mesh[], x: number, z: number, front: boolean): void => {
    const spin = new THREE.Group();
    spin.name = 'wheel-spin';
    for (const mesh of meshes) {
      mesh.castShadow = shadows;
      spin.add(mesh);
    }
    spin.position.set(x, WHEEL_RADIUS, z);
    if (front) {
      const pivot = new THREE.Group();
      pivot.name = 'wheel-steer';
      pivot.position.copy(spin.position);
      spin.position.set(0, 0, 0);
      pivot.add(spin);
      group.add(pivot);
      for (const mesh of meshes) wheels.push({ mesh, pivot });
    } else {
      group.add(spin);
      for (const mesh of meshes) wheels.push({ mesh, pivot: null });
    }
  };

  if (heroMaterial) {
    // One wheel draw each: the tyre (solid K) and the rim print from the same
    // vertex-flagged geometry, sharing one buffer across all four wheels.
    const print = getActivePrint();
    const tyre = authorRecipe(makeTyre(), roleRecipe(print, 'carTyre'));
    const rim = authorRecipe(makeRim(), roleRecipe(print, 'carStripe'));
    const merged = mergeGeometries([tyre, rim], false);
    if (!merged) throw new Error('the hero car wheel would not merge');
    tyre.dispose();
    rim.dispose();
    for (const [x, z, front] of layout) mount([new THREE.Mesh(merged, heroMaterial)], x, z, front);
  } else {
    const tyreMaterial = materialFor('carTyre');
    const rimMaterial = materialFor('carStripe');
    const tyre = makeTyre();
    const rim = makeRim();
    for (const [x, z, front] of layout) {
      mount([new THREE.Mesh(tyre, tyreMaterial), new THREE.Mesh(rim, rimMaterial)], x, z, front);
    }
  }

  const contacts: [number, number][] = [
    [-TRACK_HALF, AXLE_FRONT],
    [TRACK_HALF, AXLE_FRONT],
    [-TRACK_HALF, AXLE_REAR],
    [TRACK_HALF, AXLE_REAR],
  ];

  return {
    group,
    apply(pose: CarPose): void {
      group.position.copy(pose.position);
      group.rotation.y = pose.bodyYaw;
      bodyPivot.position.y = -pose.suspension;
      bodyPivot.rotation.x = -pose.pitch;
      bodyPivot.rotation.z = -pose.roll;
      for (const wheel of wheels) {
        wheel.mesh.rotation.x = pose.wheelSpin;
        if (wheel.pivot) wheel.pivot.rotation.y = pose.steer * 0.45;
      }
      group.updateMatrixWorld(true);
    },
    wheelContacts(out: THREE.Vector3[]): THREE.Vector3[] {
      for (let i = 0; i < 4; i++) {
        const v = out[i] ?? (out[i] = new THREE.Vector3());
        v.set(contacts[i][0], 0, contacts[i][1]).applyMatrix4(group.matrixWorld);
      }
      return out;
    },
  };
}
