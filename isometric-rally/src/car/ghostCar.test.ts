import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { BiomePrint } from '../core/types';
import { CAR_FLAG } from '../render/materials';
import { roleRecipe } from '../render/recipes';
import { desert, forest } from '../world/biomes';
import { IsoCamera } from '../render/isoCamera';
import {
  GHOST_KEYLINE_MARGIN,
  createGhostCar,
  createGhostGate,
  ghostInk,
  ghostOverlapsHero,
  ghostPlate,
  ghostScreenQuad,
  type ScreenQuad,
  type ScreenPoint,
} from './ghostCar';

/** Paper at 0, solid key at 1 and 5, the astral tint at 7, plain colour elsewhere. */
const PRINT: BiomePrint = {
  paper: '#F1E7C9',
  recipes: [
    { c: 0, m: 0, y: 0 },
    { c: 0, m: 0, y: 0, k: true },
    { c: 3, m: 0, y: 0 },
    { c: 1, m: 1, y: 0 },
    { c: 0, m: 2, y: 2 },
    { c: 0, m: 0, y: 0, k: true },
    { c: 2, m: 3, y: 2 },
    { c: 2, m: 0, y: 0 },
  ],
  roles: {
    paper: 0,
    carBody: 2,
    carStripe: 4,
    carAccent: 3,
    carGlass: 3,
    carTyre: 5,
    carShadow: 6,
    ghost: 7,
  },
};

interface Part {
  recipe: number;
  flags: number;
  castShadow: boolean;
  receiveShadow: boolean;
}

function parts(root: THREE.Object3D): Part[] {
  const out: Part[] = [];
  root.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    const mat = mesh.material as THREE.MeshToonMaterial;
    const uniforms = (mat.userData as { printUniforms?: { recipe: { value: number }; flags: { value: number } } })
      .printUniforms;
    if (!uniforms) throw new Error(`ghost part ${object.name || object.type} has no print material`);
    out.push({
      recipe: uniforms.recipe.value,
      flags: uniforms.flags.value,
      castShadow: mesh.castShadow,
      receiveShadow: mesh.receiveShadow,
    });
  });
  return out;
}

describe('ghost plates', () => {
  it('prints the body in the astral tint and knocks out the glass and trim in paper', () => {
    expect(ghostPlate('carBody')).toBe('body');
    expect(ghostPlate('carStripe')).toBe('body');
    expect(ghostPlate('carTyre')).toBe('body');
    expect(ghostPlate('carShadow')).toBe('body');
    expect(ghostPlate('carGlass')).toBe('paper');
    expect(ghostPlate('carAccent')).toBe('paper');
  });
});

describe('ghost ink', () => {
  it('resolves the paper role and the flat ghost tint', () => {
    expect(ghostInk(PRINT)).toEqual({ paper: 0, body: 7 });
  });

  it('refuses a solid key ghost tint', () => {
    const print: BiomePrint = { ...PRINT, roles: { ...PRINT.roles, ghost: 1 } };
    expect(() => ghostInk(print)).toThrow(/flat/i);
  });

  it('refuses a table with no ghost role at all', () => {
    const print: BiomePrint = {
      paper: '#F1E7C9',
      recipes: [{ c: 0, m: 0, y: 0 }],
      roles: { paper: 0 },
    };
    expect(() => ghostInk(print)).toThrow(/ghost/i);
  });

  it('resolves both shipped palettes to their paper and ghost recipes', () => {
    for (const biome of [forest, desert]) {
      expect(ghostInk(biome.print)).toEqual({
        paper: roleRecipe(biome.print, 'paper'),
        body: roleRecipe(biome.print, 'ghost'),
      });
    }
  });

  it('prints the astral tint as a flat cyan wash, never a key or a second ink', () => {
    for (const biome of [forest, desert]) {
      const recipe = biome.print.recipes[roleRecipe(biome.print, 'ghost')]!;
      expect({ c: recipe.c, m: recipe.m, y: recipe.y, k: recipe.k ?? false }).toEqual({
        c: 2,
        m: 0,
        y: 0,
        k: false,
      });
    }
  });
});

const quad = (left: number, top: number, size: number): ScreenPoint[] => [
  { x: left, y: top },
  { x: left + size, y: top },
  { x: left + size, y: top + size },
  { x: left, y: top + size },
];

describe('ghost overlap', () => {
  it('reports an overlap while the footprints cross or merely touch', () => {
    const hero = quad(100, 100, 40);
    expect(ghostOverlapsHero(hero, quad(110, 110, 40), GHOST_KEYLINE_MARGIN)).toBe(true);
    expect(ghostOverlapsHero(hero, quad(140, 140, 40), GHOST_KEYLINE_MARGIN)).toBe(true);
  });

  it('clears the ghost once a footprint is further than the keyline margin away', () => {
    const hero = quad(100, 100, 40);
    expect(ghostOverlapsHero(hero, quad(145, 100, 40), GHOST_KEYLINE_MARGIN)).toBe(true);
    expect(ghostOverlapsHero(hero, quad(146, 100, 40), GHOST_KEYLINE_MARGIN)).toBe(false);
    expect(ghostOverlapsHero(hero, quad(100, 55, 40), GHOST_KEYLINE_MARGIN)).toBe(true);
    expect(ghostOverlapsHero(hero, quad(100, 54, 40), GHOST_KEYLINE_MARGIN)).toBe(false);
  });
});

describe('ghost screen footprint', () => {
  const W = 844;
  const H = 390;
  const camera = new IsoCamera();
  camera.resize(W, H);

  /** Cars on the camera-facing diagonal, which is where the road often runs. */
  const YAW = Math.PI / 4;
  const hero = quad(0, 0, 1);
  const ghost = quad(0, 0, 1);

  function place(ahead: number, lateral: number): ScreenQuad {
    ghostScreenQuad(camera.camera, 0, 0, 0, YAW, W, H, hero);
    const x = Math.sin(YAW) * ahead + Math.cos(YAW) * lateral;
    const z = Math.cos(YAW) * ahead - Math.sin(YAW) * lateral;
    return ghostScreenQuad(camera.camera, x, 0, z, YAW, W, H, ghost);
  }

  it('keeps a side-by-side ghost visible: 2.5 m across leaves paper between the keylines', () => {
    expect(ghostOverlapsHero(hero, place(0, 2.5), GHOST_KEYLINE_MARGIN)).toBe(false);
  });

  it('hides a nose-to-tail ghost at 3 m and shows it again at 8 m', () => {
    expect(ghostOverlapsHero(hero, place(3, 0), GHOST_KEYLINE_MARGIN)).toBe(true);
    expect(ghostOverlapsHero(hero, place(8, 0), GHOST_KEYLINE_MARGIN)).toBe(false);
  });
});

describe('ghost visibility gate', () => {
  it('starts hidden and shows after three clear frames', () => {
    const gate = createGhostGate();
    expect(gate.update(false)).toBe(false);
    expect(gate.update(false)).toBe(false);
    expect(gate.update(false)).toBe(true);
  });

  it('hides on the first overlap and needs three clear frames to show again', () => {
    const gate = createGhostGate();
    for (let i = 0; i < 3; i++) gate.update(false);
    expect(gate.update(true)).toBe(false);
    expect(gate.update(false)).toBe(false);
    expect(gate.update(false)).toBe(false);
    expect(gate.update(false)).toBe(true);
  });

  it('resets to hidden', () => {
    const gate = createGhostGate();
    for (let i = 0; i < 3; i++) gate.update(false);
    gate.reset();
    expect(gate.update(false)).toBe(false);
  });
});

describe('ghost car', () => {
  it('draws as at most three merged meshes under the posed group', () => {
    const scene = new THREE.Scene();
    const ghost = createGhostCar(scene, PRINT);
    const group = scene.getObjectByName('ghost-car')!;
    let meshes = 0;
    group.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh) {
        meshes++;
        expect(object.parent, 'parts are merged, so nothing is posed under the group').toBe(group);
      }
    });
    expect(meshes).toBeLessThanOrEqual(3);
    expect(meshes).toBeGreaterThan(0);
    ghost.dispose();
  });

  it('is a paper-and-tint phantom, hidden, shadowless and in the car role', () => {
    const scene = new THREE.Scene();
    const ghost = createGhostCar(scene, PRINT);
    const group = scene.getObjectByName('ghost-car');
    expect(group).toBeDefined();
    expect(group!.visible).toBe(false);

    const all = parts(group!);
    expect(all.length).toBeGreaterThan(0);
    for (const part of all) {
      expect(part.flags, 'the ghost wears the hero keyline and no other flag').toBe(CAR_FLAG);
      expect(part.castShadow).toBe(false);
      expect(part.receiveShadow).toBe(false);
      expect([0, 7]).toContain(part.recipe);
    }
    expect(all.some((part) => part.recipe === 7), 'body prints the astral tint').toBe(true);
    expect(all.some((part) => part.recipe === 0), 'glass and trim print paper').toBe(true);

    ghost.dispose();
    expect(group!.parent).toBeNull();
  });

  it('poses without allocating a new rig', () => {
    const scene = new THREE.Scene();
    const ghost = createGhostCar(scene, PRINT);
    const group = scene.getObjectByName('ghost-car')!;
    ghost.setVisible(true);
    expect(group.visible).toBe(true);
    ghost.setPose(12, 3, -4, 0.7, 0.4);
    expect(group.position.toArray()).toEqual([12, 3, -4]);
    expect(group.rotation.y).toBeCloseTo(0.4, 6);
    ghost.dispose();
  });

  it('does not move or repaint when simply shown', () => {
    const scene = new THREE.Scene();
    const ghost = createGhostCar(scene, PRINT);
    ghost.setPose(1, 2, 3, 0, 0);
    const group = scene.getObjectByName('ghost-car')!;
    const before = group.position.clone();
    ghost.setVisible(true);
    ghost.setVisible(false);
    expect(group.position.equals(before)).toBe(true);
    ghost.dispose();
  });
});
