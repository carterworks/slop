import { describe, expect, it } from 'vitest';
import { packPrintLut, roleRecipe } from './recipes';
import { NOISE_GLSL, PAPER_FRAG, PLATE_FRAG, PRINT_FRAG } from './printShader';
import { OCCLUDER_GLSL } from './materials';
import { biomes } from '../world/biomes';

describe('solid key recipes', () => {
  for (const id of ['forest', 'desert'] as const) {
    it(`${id}: tyres, chequer and sign stripes carry the K flag at every step`, () => {
      const print = biomes[id].print;
      const lut = packPrintLut(print);
      for (const role of ['carTyre', 'chequerDark', 'signStripe', 'skid'] as const) {
        const recipe = roleRecipe(print, role);
        for (let step = 0; step < 4; step++) {
          expect(lut.data[(step * 64 + recipe) * 4 + 3], `${role} step ${step}`).toBe(255);
        }
      }
    });
  }

  it('PLATE reads the LUT alpha and routes a K recipe to the solid key plate', () => {
    expect(PLATE_FRAG).toMatch(/vec4 lutLevels\(/);
    expect(PLATE_FRAG).toMatch(/\.a > 0\.5\) \{\s*gl_FragColor = packPlate\(vec3\(0\.0\), 0\.0, 1\.0, BIT_KEY/);
  });
});

describe('print shader hygiene', () => {
  it('PRINT works in display space: no colour-space conversion per fragment', () => {
    expect(PRINT_FRAG).not.toContain('colorspace_fragment');
  });

  it('noise is one shared chunk, and no shader indexes a local array', () => {
    for (const src of [PAPER_FRAG, PLATE_FRAG, PRINT_FRAG, OCCLUDER_GLSL]) {
      expect(src).not.toMatch(/int\[16\]/);
      expect(src.split('float hash12(').length - 1).toBeLessThanOrEqual(1);
    }
    expect(NOISE_GLSL).toContain('float vnoise(');
  });
});
