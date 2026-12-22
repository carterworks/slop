import { describe, expect, it } from 'vitest';
import { DOT_PITCH, MAX_PRINT_FRAGMENTS, printLayout } from './printLayout';

const VIEWPORTS: [string, number, number, number][] = [
  ['desktop', 1440, 900, 1],
  ['desktop hd', 1920, 1080, 1],
  ['desktop hd @1.25', 1536, 864, 1.25],
  ['laptop retina', 1440, 900, 2],
  ['phone landscape @2', 844, 390, 2],
  ['phone portrait @2', 390, 844, 2],
  ['phone @2.25', 400, 889, 2.25],
  ['android @2.625', 915, 412, 2.625],
  ['phone landscape @3', 844, 390, 3],
  ['phone portrait @3', 390, 844, 3],
  ['phone max @3', 430, 932, 3],
  ['android @3.5', 412, 915, 3.5],
];

/** The phone defaults: ×1 on Android, ×2 on iOS; desktop is uncapped. */
const CAPS = [Infinity, 2, 1];

describe('print layout', () => {
  for (const [name, w, h, dpr] of VIEWPORTS) {
    for (const cap of /phone|android/.test(name) ? CAPS : [Infinity]) {
      for (const [preset, pitch] of Object.entries(DOT_PITCH)) {
        it(`${name} cap ${cap}: ${preset} dots land at 3-5 CSS px pitch`, () => {
          const layout = printLayout(w, h, dpr, 270, pitch, cap);
          expect(layout.pitchDevice / dpr).toBeGreaterThanOrEqual(2.99);
          expect(layout.pitchDevice / dpr).toBeLessThanOrEqual(5.01);
        });
      }

      it(`${name} cap ${cap}: every print pixel is the same number of device pixels`, () => {
        const layout = printLayout(w, h, dpr, 270, DOT_PITCH.fine, cap);
        expect(layout.scale % layout.printScale).toBe(0);
        expect(layout.printScale).toBeLessThanOrEqual(cap);
      });
    }

    it(`${name}: the cel stays low-res and each cel pixel is whole print pixels`, () => {
      const layout = printLayout(w, h, dpr, 270, DOT_PITCH.fine);
      expect(Math.min(layout.width, layout.height)).toBeLessThanOrEqual(360);
      expect(Number.isInteger(layout.printScale)).toBe(true);
      expect(layout.printScale).toBeGreaterThanOrEqual(1);
      expect(layout.printScale).toBeLessThanOrEqual(layout.scale);
      expect(layout.printWidth).toBe(layout.width * layout.printScale);
      expect(layout.printHeight).toBe(layout.height * layout.printScale);
      expect(layout.printWidth * layout.printHeight).toBeLessThanOrEqual(MAX_PRINT_FRAGMENTS);
      expect(layout.cell).toBeGreaterThanOrEqual(3);
    });
  }

  it('dot pitch in device px is inside the target range at DPR 1, 2 and 3', () => {
    for (const dpr of [1, 2, 3]) {
      const layout = printLayout(844, 390, dpr, 270, DOT_PITCH.fine);
      expect(layout.pitchDevice).toBeGreaterThanOrEqual(3 * dpr - 0.01);
      expect(layout.pitchDevice).toBeLessThanOrEqual(5 * dpr + 0.01);
    }
  });

  it('a print cap trades dot fineness for fill rate, never past the cel', () => {
    const capped = printLayout(844, 390, 3, 270, DOT_PITCH.fine, 1);
    expect(capped.printScale).toBe(1);
    expect(capped.printWidth).toBe(capped.width);
    expect(capped.cell).toBeGreaterThanOrEqual(3);
    expect(capped.pitchDevice / 3).toBeLessThanOrEqual(5.01);
  });

  it('a user cap of ×1 on a 1× desktop breaks the 3-5 px rule (documented)', () => {
    const capped = printLayout(1440, 900, 1, 270, DOT_PITCH.fine, 1);
    expect(capped.printScale).toBe(1);
    expect(capped.pitchDevice).toBe(9);
  });

  it('picks a divisor of the scale instead of an uneven print pixel', () => {
    expect(printLayout(1920, 1080, 1, 270, DOT_PITCH.fine).printScale).toBe(4);
    expect(printLayout(430, 932, 3, 270, DOT_PITCH.fine, 2).printScale).toBe(1);
    expect(printLayout(412, 915, 3.5, 270, DOT_PITCH.fine, 2).printScale).toBe(1);
    expect(printLayout(400, 889, 2.25, 270, DOT_PITCH.fine, 2).printScale).toBe(1);
  });

  it('prints finer than the cel on a high-DPR phone', () => {
    const layout = printLayout(844, 390, 3, 270, DOT_PITCH.fine);
    expect(layout.width).toBe(633);
    expect(layout.scale).toBe(4);
    expect(layout.printScale).toBe(2);
    expect(layout.pitchDevice).toBeLessThan(16);
  });
});
