import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { TerrainShade, TerrainShadeInput } from '../../core/types';
import { biomes } from './index';
import { ALPINE_PRINT } from './alpinePrint';

const PK: ('c' | 'm' | 'y')[] = ['c', 'm', 'y'];

describe('biome print tables', () => {
  for (const id of ['forest', 'desert', 'alpine'] as const) {
    const print = biomes[id].print;

    it(`${id}: every used role resolves to a recipe inside the 64-entry LUT`, () => {
      expect(print.recipes.length).toBeLessThanOrEqual(64);
      for (const [role, recipe] of Object.entries(print.roles)) {
        expect(recipe, role).toBeTypeOf('number');
        expect(recipe, role).toBeGreaterThanOrEqual(0);
        expect(recipe, role).toBeLessThan(64);
        expect(print.recipes[recipe!], role).toBeDefined();
      }
    });

    it(`${id}: every ladder step is a valid recipe and moves at most one level`, () => {
      for (const recipe of print.recipes) {
        if (!recipe.steps) continue;
        let previous = recipe;
        for (const step of recipe.steps) {
          expect(step).toBeGreaterThanOrEqual(0);
          expect(step).toBeLessThan(print.recipes.length);
          const next = print.recipes[step]!;
          if (!previous.k && !next.k) {
            for (const ink of PK) {
              expect(Math.abs(next[ink] - previous[ink]), `${ink} ${step}`).toBeLessThanOrEqual(1);
            }
          }
          previous = next;
        }
      }
    });

    it(`${id}: a slope facing away (step 2) never reaches the ladder's deepest rung`, () => {
      for (const recipe of print.recipes) {
        if (!recipe.steps || recipe.k) continue;
        const [lit, , away, deepest] = recipe.steps;
        if (lit === deepest) continue;
        expect(away, recipe.name).not.toBe(deepest);
      }
    });

    it(`${id}: terrain shade writes a valid recipe id and a small bias`, () => {
      const terrain = biomes[id].terrain;
      const bounds = {
        minX: -240,
        maxX: 240,
        minZ: -240,
        maxZ: 240,
      };
      const normal = new THREE.Vector3(0, 1, 0);
      const input: TerrainShadeInput = {
        x: 0,
        z: 0,
        height: 0,
        slope: 0,
        roadEdgeDist: 0,
        normal,
      };
      const out: TerrainShade = { recipe: -1, bias: 0 };
      let seen = 0;
      for (let i = 0; i < 24; i++) {
        for (let j = 0; j < 24; j++) {
          for (const [slope, edge] of [
            [0, 40],
            [0.2, 8],
            [0.5, 1],
            [0.7, 0.2],
            [0.9, -2],
          ] as const) {
            input.x = bounds.minX + ((bounds.maxX - bounds.minX) * i) / 23;
            input.z = bounds.minZ + ((bounds.maxZ - bounds.minZ) * j) / 23;
            input.height = Math.sin(i * 0.7 + j * 0.3) * 12;
            input.slope = slope;
            input.roadEdgeDist = edge;
            normal.set(0.2, 1 - slope, 0.1).normalize();
            terrain.shade(input, out);
            expect(Number.isInteger(out.recipe), `${input.x},${input.z}`).toBe(true);
            expect(out.recipe).toBeGreaterThanOrEqual(0);
            expect(out.recipe).toBeLessThan(print.recipes.length);
            expect(out.recipe).toBeLessThan(64);
            expect(Number.isInteger(out.bias)).toBe(true);
            expect(Math.abs(out.bias)).toBeLessThanOrEqual(1);
            seen++;
          }
        }
      }
      expect(seen).toBeGreaterThan(1000);
    });
  }
});

describe('alpine print table', () => {
  it('every used role resolves to a recipe inside the 64-entry LUT', () => {
    expect(ALPINE_PRINT.recipes.length).toBeLessThanOrEqual(64);
    for (const [role, recipe] of Object.entries(ALPINE_PRINT.roles)) {
      expect(recipe, role).toBeTypeOf('number');
      expect(recipe, role).toBeGreaterThanOrEqual(0);
      expect(recipe, role).toBeLessThan(64);
      expect(ALPINE_PRINT.recipes[recipe!], role).toBeDefined();
    }
  });

  it('carries every role the shipped biomes define, so shared code cannot miss one', () => {
    for (const id of ['forest', 'desert', 'alpine'] as const) {
      for (const role of Object.keys(biomes[id].print.roles)) {
        expect(ALPINE_PRINT.roles[role as keyof typeof ALPINE_PRINT.roles], `${id}.${role}`).toBeTypeOf(
          'number',
        );
      }
    }
  });

  it('every ladder step is a valid recipe and moves at most one level', () => {
    for (const recipe of ALPINE_PRINT.recipes) {
      if (!recipe.steps) continue;
      let previous = recipe;
      for (const step of recipe.steps) {
        expect(step).toBeGreaterThanOrEqual(0);
        expect(step).toBeLessThan(ALPINE_PRINT.recipes.length);
        const next = ALPINE_PRINT.recipes[step]!;
        if (!previous.k && !next.k) {
          for (const ink of PK) {
            expect(Math.abs(next[ink] - previous[ink]), `${ink} ${step}`).toBeLessThanOrEqual(1);
          }
        }
        previous = next;
      }
    }
  });

  it('a slope facing away (step 2) never reaches the ladder\'s deepest rung', () => {
    for (const recipe of ALPINE_PRINT.recipes) {
      if (!recipe.steps || recipe.k) continue;
      const [lit, , away, deepest] = recipe.steps;
      if (lit === deepest) continue;
      expect(away, recipe.name).not.toBe(deepest);
    }
  });

  it('rock: each rung prints deeper without a full plate above the cast-shadow step', () => {
    const rock = ['rockLit', 'rockMid', 'rockShadow', 'rockDeep'].map((name) => {
      const recipe = ALPINE_PRINT.recipes.find((entry) => entry.name === name);
      expect(recipe, name).toBeDefined();
      return recipe!;
    });
    for (const recipe of rock.slice(0, 3)) {
      for (const ink of PK) expect(recipe[ink], `${recipe.name}.${ink}`).toBeLessThan(3);
    }
    const coverage = rock.map((recipe) => recipe.c + recipe.m + recipe.y);
    for (let i = 1; i < coverage.length; i++) {
      expect(coverage[i]!, rock[i]!.name).toBeGreaterThan(coverage[i - 1]!);
    }
  });
});
