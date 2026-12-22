import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import type { BiomePrint, Track } from '../core/types';
import { CAR_FLAG, markPrintFlags } from '../render/materials';
import { setActivePrint } from '../render/recipes';
import { createTrack } from '../track/track';
import { createAutopilot } from './autopilot';
import { buildCar } from './carModel';
import { createPose } from './pose';

const DT = 1 / 120;

/** The car's material roles resolve through the active print table; any table will do. */
const PRINT: BiomePrint = {
  paper: '#F1E7C9',
  recipes: [
    { c: 1, m: 1, y: 1 },
    { c: 0, m: 0, y: 0 },
    { c: 2, m: 0, y: 0 },
    { c: 0, m: 1, y: 0 },
    { c: 0, m: 0, y: 1 },
    { c: 1, m: 0, y: 0 },
    { c: 0, m: 1, y: 1 },
  ],
  roles: {
    carBody: 1,
    carGlass: 2,
    carAccent: 3,
    carStripe: 4,
    carTyre: 5,
    carShadow: 6,
  },
};

function ring(direction: 1 | -1): Track {
  const controlPoints = [];
  for (let i = 0; i < 32; i++) {
    const a = (i / 32) * Math.PI * 2 * direction;
    controlPoints.push({ x: 90 * Math.cos(a), z: 90 * Math.sin(a), y: 0 });
  }
  return createTrack({ controlPoints, defaultWidth: 12 });
}

function bodyEdgeY(rig: ReturnType<typeof buildCar>, x: number): number {
  const body = rig.group.getObjectByName('body') as THREE.Group;
  return new THREE.Vector3(x, 0.64, 0).applyMatrix4(body.matrixWorld).y;
}

describe('car model roll', () => {
  beforeAll(() => setActivePrint(PRINT));

  it('tips the body toward the car left flank for +roll', () => {
    const rig = buildCar();
    const pose = createPose();
    pose.roll = 0.1;
    rig.apply(pose);

    const left = bodyEdgeY(rig, 0.9);
    const right = bodyEdgeY(rig, -0.9);
    expect(left).toBeLessThan(right);

    // The wheels ride on the road while the body leans over them.
    const contacts = rig.wheelContacts([]);
    expect(contacts[1].y).toBeCloseTo(0, 6);
    expect(contacts[1].y).toBeLessThan(right);
    expect(contacts[1].y).toBeLessThan(left);
  });

  it('tips the other way for -roll', () => {
    const rig = buildCar();
    const pose = createPose();
    pose.roll = -0.1;
    rig.apply(pose);
    expect(bodyEdgeY(rig, 0.9)).toBeGreaterThan(bodyEdgeY(rig, -0.9));
  });
});

describe('autopilot body roll', () => {
  beforeAll(() => setActivePrint(PRINT));

  it('leans out of its turns on both windings', () => {
    for (const direction of [1, -1] as const) {
      const track = ring(direction);
      const auto = createAutopilot(track, () => 0);
      auto.reset(0);
      let pose = auto.pose;
      for (let i = 0; i < 600; i++) pose = auto.update(DT);

      const q = track.nearest(pose.position.x, pose.position.z);
      const k = track.sample(q.s).curvature;
      expect(Math.abs(k), `${direction} winding curvature`).toBeGreaterThan(1e-4);
      expect(Math.sign(pose.roll), `${direction} winding roll`).toBe(-Math.sign(k));

      // Positive CarPose roll dips the +X flank, so the outer flank must sit lower.
      const outerX = k < 0 ? 0.9 : -0.9;
      const rig = buildCar();
      rig.apply(pose);
      expect(bodyEdgeY(rig, outerX)).toBeLessThan(bodyEdgeY(rig, -outerX));
    }
  });
});

function meshesUnder(root: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh) out.push(mesh);
  });
  return out;
}

function recipesOf(mesh: THREE.Mesh): Set<number> {
  const attribute = mesh.geometry.getAttribute('aRecipe');
  const out = new Set<number>();
  for (let i = 0; i < attribute.count; i++) out.add(attribute.getX(i));
  return out;
}

describe('hero car draws', () => {
  beforeAll(() => setActivePrint(PRINT));

  it('draws the whole hero in five meshes: one body and four wheels', () => {
    const rig = buildCar();
    const meshes = meshesUnder(rig.group);
    expect(meshes.length).toBeLessThanOrEqual(6);
    expect(meshes).toHaveLength(5);

    // Every body part is baked under the animated body group; the wheels are not.
    const body = rig.group.getObjectByName('body') as THREE.Group;
    const bodyMeshes = meshesUnder(body);
    expect(bodyMeshes).toHaveLength(1);
    expect(bodyMeshes[0]!.name).toBe('car-body');
    const wheelMeshes = meshes.filter((mesh) => mesh.parent?.name === 'wheel-spin');
    expect(wheelMeshes).toHaveLength(4);
  });

  it('carries each part role as a per-vertex recipe on one shared material', () => {
    const rig = buildCar();
    const meshes = meshesUnder(rig.group);
    const body = rig.group.getObjectByName('car-body') as THREE.Mesh;
    expect(recipesOf(body)).toEqual(new Set([1, 2, 3, 4, 5, 6]));

    const wheels = meshes.filter((mesh) => mesh !== body);
    for (const wheel of wheels) expect(recipesOf(wheel)).toEqual(new Set([4, 5]));

    // One material for the lot: no per-role draw state.
    for (const mesh of meshes) expect(mesh.material).toBe(body.material);
    expect(meshes.every((mesh) => mesh.geometry.getAttribute('aStepBias'))).toBe(true);
  });

  it('keeps the hero in the CAR print role', () => {
    const rig = buildCar();
    markPrintFlags(rig.group, CAR_FLAG);
    const body = rig.group.getObjectByName('car-body') as THREE.Mesh;
    const uniforms = (
      body.material as THREE.Material & {
        userData: { printUniforms: { flags: { value: number } } };
      }
    ).userData.printUniforms;
    expect(uniforms.flags.value & CAR_FLAG).toBe(CAR_FLAG);
  });

  it('still spins every wheel and steers the front pair', () => {
    const rig = buildCar();
    const pose = createPose();
    pose.wheelSpin = 1.1;
    pose.steer = 0.6;
    rig.apply(pose);

    const spins: THREE.Group[] = [];
    const steers: THREE.Group[] = [];
    rig.group.traverse((object) => {
      if (object.name === 'wheel-spin') spins.push(object as THREE.Group);
      if (object.name === 'wheel-steer') steers.push(object as THREE.Group);
    });
    expect(spins).toHaveLength(4);
    expect(steers).toHaveLength(2);
    for (const spin of spins) {
      const wheel = spin.children[0] as THREE.Mesh;
      expect(wheel.rotation.x).toBeCloseTo(1.1, 6);
    }
    for (const steer of steers) expect(steer.rotation.y).toBeCloseTo(0.6 * 0.45, 6);
  });

  it('keeps the PB ghost on the per-role path it merges by material', () => {
    const roles = new Set<string>();
    const rig = buildCar({
      shadows: false,
      material: (role) => {
        roles.add(role);
        return new THREE.MeshBasicMaterial();
      },
    });
    expect(roles.size).toBe(6);
    // Roles stay separate so ghostCar's per-plate merge still sees every part.
    const body = rig.group.getObjectByName('body') as THREE.Group;
    expect(body.children).toHaveLength(6);
    expect(rig.group.getObjectByName('car-body')).toBeUndefined();
  });
});
