import { describe, expect, it } from 'vitest';
import { fitProjection, projectXZ, type MinimapPoint, type MinimapProjection } from './minimap';

const identity: MinimapProjection = { scale: 1, ox: 0, oy: 0 };
const out: MinimapPoint = { x: 0, y: 0 };

describe('projectXZ', () => {
  it('puts the camera-right axis straight across the map', () => {
    // The iso camera's right vector is world (+X, -Z)/√2.
    projectXZ(1, -1, identity, out);
    expect(out.x).toBeCloseTo(Math.SQRT2, 6);
    expect(out.y).toBeCloseTo(0, 6);
  });

  it('puts the camera-up axis straight up the map, squashed 2:1', () => {
    // Screen-up in world XZ is (-X, -Z)/√2; one metre of it covers half a metre of map.
    projectXZ(-Math.SQRT1_2, -Math.SQRT1_2, identity, out);
    expect(out.x).toBeCloseTo(0, 6);
    expect(out.y).toBeCloseTo(-0.5, 6);
  });

  it('runs world +X down-right and world +Z down-left at a 2:1 slope', () => {
    projectXZ(1, 0, identity, out);
    expect(out.y / out.x).toBeCloseTo(0.5, 6);
    projectXZ(0, 1, identity, out);
    expect(out.y / out.x).toBeCloseTo(-0.5, 6);
  });

  it('applies the fit offset and scale', () => {
    projectXZ(10, 0, { scale: 2, ox: 5, oy: 7 }, out);
    expect(out.x).toBeCloseTo(5 + 20 * Math.SQRT1_2, 6);
    expect(out.y).toBeCloseTo(7 + 20 * Math.SQRT1_2 * 0.5, 6);
  });
});

describe('fitProjection', () => {
  it('fits the extent inside the box with the pad on every side', () => {
    const extent = { minU: -300, maxU: 300, minV: -100, maxV: 100 };
    const w = 88;
    const h = 48;
    const pad = 4;
    const p = fitProjection(extent, w, h, pad);

    const corners = [
      { x: extent.minU, y: extent.minV },
      { x: extent.maxU, y: extent.minV },
      { x: extent.minU, y: extent.maxV },
      { x: extent.maxU, y: extent.maxV },
    ].map((c) => ({ x: p.ox + c.x * p.scale, y: p.oy + c.y * p.scale }));

    for (const c of corners) {
      expect(c.x).toBeGreaterThanOrEqual(pad - 1e-9);
      expect(c.x).toBeLessThanOrEqual(w - pad + 1e-9);
      expect(c.y).toBeGreaterThanOrEqual(pad - 1e-9);
      expect(c.y).toBeLessThanOrEqual(h - pad + 1e-9);
    }
  });

  it('is limited by whichever axis is tighter, and centred on the other', () => {
    // 600 wide into 80 usable px → exactly 80; 200 tall only needs 27 of the 40 available.
    const p = fitProjection({ minU: -300, maxU: 300, minV: -100, maxV: 100 }, 88, 48, 4);
    expect(p.scale).toBeCloseTo(80 / 600, 9);
    const centreY = p.oy + 0 * p.scale;
    expect(centreY).toBeCloseTo(24, 9);
  });

  it('keeps a single point in the middle instead of dividing by zero', () => {
    const p = fitProjection({ minU: 0, maxU: 0, minV: 0, maxV: 0 }, 88, 48, 4);
    expect(Number.isFinite(p.scale)).toBe(true);
    expect(p.ox + 0 * p.scale).toBeGreaterThan(0);
    expect(p.oy + 0 * p.scale).toBeGreaterThan(0);
  });
});
