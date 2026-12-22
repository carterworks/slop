import { describe, expect, it } from 'vitest';
import { QuadRing } from './ringBuffer';

const quad = (x: number) => [
  x, 0, 0,
  x + 1, 0, 0,
  x + 1, 0, 1,
  x, 0, 1,
];

describe('QuadRing', () => {
  it('starts empty with every slot inactive', () => {
    const ring = new QuadRing(3);
    expect(ring.count).toBe(0);
    expect(ring.positions.length).toBe(3 * 4 * 3);
    expect(ring.birth.every((b) => b < 0)).toBe(true);
  });

  it('writes corner positions, birth and darkness for a quad', () => {
    const ring = new QuadRing(2);
    const slot = ring.writeQuad(quad(5), 12, 0.7);
    expect(slot).toBe(0);
    expect(ring.count).toBe(1);
    expect(Array.from(ring.positions.slice(0, 12))).toEqual(quad(5));
    expect(Array.from(ring.birth.slice(0, 4))).toEqual([12, 12, 12, 12]);
    Array.from(ring.dark.slice(0, 4)).forEach((d) => expect(d).toBeCloseTo(0.7, 6));
  });

  it('recycles the oldest slot once full', () => {
    const ring = new QuadRing(2);
    ring.writeQuad(quad(1), 1, 1);
    ring.writeQuad(quad(2), 2, 1);
    expect(ring.count).toBe(2);
    const slot = ring.writeQuad(quad(3), 3, 0.5);
    expect(slot).toBe(0);
    expect(ring.count).toBe(2);
    expect(Array.from(ring.positions.slice(0, 12))).toEqual(quad(3));
    expect(Array.from(ring.birth.slice(0, 4))).toEqual([3, 3, 3, 3]);
    expect(Array.from(ring.positions.slice(12, 24))).toEqual(quad(2));
  });

  it('indexes every slot as two upward-facing triangles', () => {
    const ring = new QuadRing(4);
    expect(ring.indices.length).toBe(4 * 6);
    expect(Array.from(ring.indices.slice(0, 6))).toEqual([0, 3, 2, 0, 2, 1]);
    expect(Array.from(ring.indices.slice(6, 12))).toEqual([4, 7, 6, 4, 6, 5]);
  });

  it('marks written vertices as fresh without touching other slots', () => {
    const ring = new QuadRing(4);
    ring.writeQuad(quad(0), 4, 1);
    ring.writeQuad(quad(1), 5, 1);
    ring.writeQuad(quad(2), 6, 1);
    ring.writeQuad(quad(3), 7, 1);
    ring.writeQuad(quad(4), 8, 1);
    expect(Array.from(ring.birth.slice(0, 8))).toEqual([8, 8, 8, 8, 5, 5, 5, 5]);
  });
});
