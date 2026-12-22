import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type { CarRig } from './carModel';
import { createPose } from './pose';
import { BURST_PUFF_CAP, createCarEffects } from './effects';
import { PRINT_FLAG } from '../render/recipes';
import { biomes } from '../world/biomes';

const print = biomes.forest.print;

const noWheels = { wheelContacts: () => [] } as unknown as CarRig;

function find(fx: ReturnType<typeof createCarEffects>, kind: 'dust' | 'skid'): THREE.Mesh {
  let found: THREE.Mesh | undefined;
  fx.object.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    const role = (mesh.material as THREE.ShaderMaterial).uniforms?.uFlags?.value;
    const wanted = kind === 'dust' ? PRINT_FLAG.DUST : PRINT_FLAG.SKID;
    if (role !== undefined && (Number(role) & wanted) !== 0) found = mesh;
  });
  if (!found) throw new Error(`${kind} mesh not found`);
  return found;
}

describe('comic VFX', () => {
  it('draws no grey blob mesh; the print pass owns the contact spot', () => {
    const fx = createCarEffects(() => 0, print);
    let circles = 0;
    fx.object.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh && mesh.geometry.type === 'CircleGeometry') circles++;
    });
    expect(circles).toBe(0);
  });

  it('dust puffs carry the biome dust recipe and role flag', () => {
    const fx = createCarEffects(() => 0, print);
    const dust = find(fx, 'dust') as THREE.InstancedMesh;
    const mat = dust.material as THREE.ShaderMaterial;
    expect(mat.uniforms.uDustRecipe!.value).toBe(print.roles.dust);
    expect(mat.uniforms.uDustFadeRecipe!.value).toBe(print.roles.dustFade);
    expect(mat.uniforms.uFlags!.value).toBe(PRINT_FLAG.DUST);
  });

  it('dust cores print the paper recipe, never recipe 0 (the road grey)', () => {
    const fx = createCarEffects(() => 0, print);
    const dust = find(fx, 'dust') as THREE.InstancedMesh;
    const mat = dust.material as THREE.ShaderMaterial;
    expect(print.roles.paper).toBeDefined();
    expect(print.roles.paper).not.toBe(0);
    expect(mat.uniforms.uPaperRecipe!.value).toBe(print.roles.paper);
    const paper = print.recipes[print.roles.paper!]!;
    expect([paper.c, paper.m, paper.y, paper.k ?? false]).toEqual([0, 0, 0, false]);
    expect(mat.fragmentShader).not.toMatch(/recipe = 0\.0/);
    expect(mat.fragmentShader).toMatch(/vAge >= 0\.8\) discard/);
  });

  it('skids are tapered key brush strokes, excluded from registration', () => {
    const fx = createCarEffects(() => 0, print);
    const skid = find(fx, 'skid');
    const mat = skid.material as THREE.ShaderMaterial;
    expect(mat.uniforms.uFlags!.value).toBe(PRINT_FLAG.SKID);
    expect(mat.fragmentShader).not.toContain('gl_FragCoord');
    const across = skid.geometry.getAttribute('aAcross');
    expect(Array.from(across.array.slice(0, 4))).toEqual([-1, 1, 1, -1]);
  });

  it('bursts dust at the prop from the shared pool, capped', () => {
    const fx = createCarEffects(() => 0, print);
    const dust = find(fx, 'dust') as THREE.InstancedMesh;
    const pose = createPose();
    const m = new THREE.Matrix4();
    const p = new THREE.Vector3();

    fx.burst(3, 5, 5, 12);
    fx.update(pose, noWheels, 1 / 60);
    expect(dust.count).toBe(5);
    for (let i = 0; i < dust.count; i++) {
      dust.getMatrixAt(i, m);
      p.setFromMatrixPosition(m);
      expect(Math.hypot(p.x - 3, p.z - 5)).toBeLessThan(1);
    }

    fx.burst(0, 0, 500, 12);
    fx.update(pose, noWheels, 1 / 60);
    expect(dust.count).toBe(5 + BURST_PUFF_CAP);
  });
});
