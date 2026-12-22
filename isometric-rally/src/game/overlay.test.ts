import { describe, expect, it } from 'vitest';
import { placeBurst } from './overlay';

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The review's acceptance box on the hero, CSS px. */
const CAR_W = 120;
const CAR_H = 80;
/** The top band the race HUD owns, as a fraction of the short side. */
const BAND = 0.16;

const SCREENS = [
  { w: 844, h: 390 },
  { w: 390, h: 844 },
];

const SIZES = [
  { w: 132, h: 48 },
  { w: 300, h: 96 },
  { w: 360, h: 110 },
];

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

function inside(r: Rect, w: number, h: number): boolean {
  return r.x >= 0 && r.y >= 0 && r.x + r.w <= w && r.y + r.h <= h;
}

function burstRect(cx: number, cy: number, w: number, h: number): Rect {
  return { x: cx - w / 2, y: cy - h / 2, w, h };
}

function carRect(carX: number, carY: number): Rect {
  return { x: carX - CAR_W / 2, y: carY - CAR_H / 2, w: CAR_W, h: CAR_H };
}

function place(
  carX: number,
  carY: number,
  w: number,
  h: number,
  cssW: number,
  cssH: number,
): Rect {
  const out = { x: 0, y: 0 };
  placeBurst(carX, carY, w, h, cssW, cssH, out);
  return burstRect(out.x, out.y, w, h);
}

describe('placeBurst', () => {
  it('clears the HUD band and the car when the car is 18% from the top', () => {
    for (const { w, h } of SCREENS) {
      const band: Rect = { x: 0, y: 0, w, h: Math.min(w, h) * BAND };
      const carX = w / 2;
      const carY = h * 0.18;
      for (const size of SIZES) {
        const rect = place(carX, carY, size.w, size.h, w, h);
        expect(overlaps(rect, band), `${w}×${h} ${size.w}×${size.h} band`).toBe(false);
        expect(overlaps(rect, carRect(carX, carY)), `${w}×${h} ${size.w}×${size.h} car`).toBe(
          false,
        );
        expect(inside(rect, w, h), `${w}×${h} ${size.w}×${size.h} screen`).toBe(true);
      }
    }
  });

  it('keeps every burst on screen and off the car across the frame', () => {
    for (const { w, h } of SCREENS) {
      for (let i = 0; i <= 10; i++) {
        for (let j = 0; j <= 10; j++) {
          const carX = (w * i) / 10;
          const carY = (h * j) / 10;
          for (const size of SIZES) {
            const rect = place(carX, carY, size.w, size.h, w, h);
            const label = `${w}×${h} car ${carX},${carY} ${size.w}×${size.h}`;
            expect(inside(rect, w, h), label).toBe(true);
            expect(overlaps(rect, carRect(carX, carY)), label).toBe(false);
          }
        }
      }
    }
  });

  it('prefers the space above the car when it clears the band', () => {
    const rect = place(422, 300, 300, 96, 844, 390);
    expect(rect.y + rect.h).toBeLessThanOrEqual(300 - CAR_H / 2);
  });

  it('drops below the car when the band leaves no room above', () => {
    const carY = 390 * 0.18;
    const rect = place(422, carY, 300, 96, 844, 390);
    expect(rect.y).toBeGreaterThanOrEqual(carY + CAR_H / 2);
  });

  it('clamps a burst fired at an edge back onto the screen', () => {
    const left = place(10, 300, 300, 96, 844, 390);
    const right = place(834, 300, 300, 96, 844, 390);
    expect(left.x).toBe(0);
    expect(right.x + right.w).toBe(844);
  });
});
