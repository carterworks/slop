import { describe, expect, it } from 'vitest';
import type { BiomePrint } from '../core/types';
import { packPrintLut, recipeCoverage, roleRecipe } from './recipes';

const tiny: BiomePrint = {
  paper: '#F1E7C9',
  recipes: [
    { c: 3, m: 2, y: 1, hex: '#123456' },
    { c: 0, m: 0, y: 0, k: true, hex: '#000000' },
    { c: 1, m: 0, y: 0, hex: '#ABCDEF', steps: [0, 2, 2, 2] },
  ],
  roles: { terrainLit: 0, road: 1, dust: 2 },
};

describe('recipe step ladder', () => {
  it('drops one silver-age coverage level per shade step', () => {
    expect(recipeCoverage(tiny, 0, 0)).toEqual({ c: 1, m: 0.5, y: 0.25, k: false });
    expect(recipeCoverage(tiny, 0, 1)).toEqual({ c: 0.5, m: 0.25, y: 0, k: false });
    expect(recipeCoverage(tiny, 0, 2)).toEqual({ c: 0.25, m: 0, y: 0, k: false });
    expect(recipeCoverage(tiny, 0, 3)).toEqual({ c: 0, m: 0, y: 0, k: false });
  });

  it('keeps solid K solid at every step', () => {
    for (let step = 0; step < 4; step++) {
      expect(recipeCoverage(tiny, 1, step)).toEqual({ c: 0, m: 0, y: 0, k: true });
    }
  });

  it('follows an explicit recipe-id ladder', () => {
    expect(recipeCoverage(tiny, 2, 0)).toEqual({ c: 1, m: 0.5, y: 0.25, k: false });
    expect(recipeCoverage(tiny, 2, 1)).toEqual({ c: 0.25, m: 0, y: 0, k: false });
    expect(recipeCoverage(tiny, 2, 3)).toEqual({ c: 0.25, m: 0, y: 0, k: false });
  });

  it('looks a role up in the LUT', () => {
    expect(roleRecipe(tiny, 'road')).toBe(1);
    expect(() => roleRecipe(tiny, 'skyTop')).toThrow(/not defined/);
  });
});

describe('recipe LUT packing', () => {
  it('packs every recipe/step pair as RGBA coverage', () => {
    const lut = packPrintLut(tiny);
    expect(lut.width).toBe(64);
    expect(lut.height).toBe(4);
    // Recipe 0, step 1 -> C50 M25 Y0, not solid.
    const step1 = (1 * 64 + 0) * 4;
    expect(Array.from(lut.data.slice(step1, step1 + 4))).toEqual([128, 64, 0, 0]);
    // Solid K recipe, step 0.
    const solid = (0 * 64 + 1) * 4;
    expect(Array.from(lut.data.slice(solid, solid + 4))).toEqual([0, 0, 0, 255]);
    // Unused ids stay paper and never print key.
    const empty = (3 * 64 + 63) * 4;
    expect(Array.from(lut.data.slice(empty, empty + 4))).toEqual([0, 0, 0, 0]);
  });
});
