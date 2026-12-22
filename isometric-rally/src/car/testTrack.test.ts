import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { makeTestTrack } from './testTrack';

const UP = new THREE.Vector3(0, 1, 0);

function wrapAngle(a: number): number {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

function yawRateAt(track: ReturnType<typeof makeTestTrack>, s: number): number {
  const h = 0.25;
  const a = track.sample(s - h).tangent;
  const b = track.sample(s + h).tangent;
  const ya = Math.atan2(a.x, a.z);
  const yb = Math.atan2(b.x, b.z);
  return wrapAngle(yb - ya) / (2 * h);
}

describe('makeTestTrack fixture', () => {
  it('signs curvature like the yaw rate of its own tangents', () => {
    const circle = makeTestTrack({ radius: 40 });
    for (let i = 0; i < 32; i++) {
      const s = (i / 32) * circle.length;
      const k = circle.sample(s).curvature;
      const yaw = yawRateAt(circle, s);
      expect(Math.sign(k)).toBe(Math.sign(yaw));
      expect(Math.abs(k - yaw) / Math.abs(k)).toBeLessThan(0.01);
    }

    const radius = 30;
    const straight = 70;
    const arc = Math.PI * radius;
    const stadium = makeTestTrack({ shape: 'stadium', radius, straight });
    const runs: [number, number][] = [
      [2, straight - 2],
      [straight + 2, straight + arc - 2],
      [straight + arc + 2, 2 * straight + arc - 2],
      [2 * straight + arc + 2, stadium.length - 2],
    ];
    for (const [from, to] of runs) {
      for (let s = from; s <= to; s += 3) {
        const k = stadium.sample(s).curvature;
        const yaw = yawRateAt(stadium, s);
        expect(Math.sign(k)).toBe(Math.sign(yaw));
        if (k === 0) expect(Math.abs(yaw)).toBeLessThan(0.01);
        else expect(Math.abs(k - yaw) / Math.abs(k)).toBeLessThan(0.02);
      }
    }
  });

  it('points right along cross(tangent, +Y)', () => {
    for (const opts of [
      { radius: 40 },
      { shape: 'stadium' as const, radius: 30, straight: 70 },
    ]) {
      const track = makeTestTrack(opts);
      for (let i = 0; i < 40; i++) {
        const smp = track.sample((i / 40) * track.length);
        const expected = new THREE.Vector3()
          .crossVectors(smp.tangent, UP)
          .normalize();
        expect(smp.right.x).toBeCloseTo(expected.x, 6);
        expect(smp.right.z).toBeCloseTo(expected.z, 6);
      }
    }
  });
});
