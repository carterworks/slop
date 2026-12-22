import { describe, expect, it } from 'vitest';
import { PrintGovernor, type FrameWindow } from './printGovernor';

const steady: FrameWindow = { presentMs: 1000 / 120, cpuMs: 2, jank: 0, cadence: 'capped' };
const janky: FrameWindow = { presentMs: 1000 / 60, cpuMs: 4, jank: 0.25, cadence: 'free' };
const halfRate: FrameWindow = { presentMs: 2000 / 120, cpuMs: 3, jank: 0.02, cadence: 'half' };
const busyCpu: FrameWindow = { presentMs: 1000 / 60, cpuMs: 12, jank: 0, cadence: 'capped' };

function feed(gov: PrintGovernor, w: FrameWindow, n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(gov.update(w));
  return out;
}

describe('print governor', () => {
  it('starts at the platform default', () => {
    expect(new PrintGovernor(1, 2).level).toBe(1);
    expect(new PrintGovernor(2, 2).level).toBe(2);
  });

  it('promotes ×1 → ×2 only after a few seconds of steady headroom', () => {
    const gov = new PrintGovernor(1, 2);
    const levels = feed(gov, steady, 12);
    expect(levels.slice(0, 5).every((l) => l === 1)).toBe(true);
    expect(gov.level).toBe(2);
  });

  it('never promotes past the ceiling', () => {
    const gov = new PrintGovernor(2, 2);
    feed(gov, steady, 50);
    expect(gov.level).toBe(2);
  });

  it('does not promote while the CPU eats the frame budget', () => {
    const gov = new PrintGovernor(1, 2);
    feed(gov, busyCpu, 40);
    expect(gov.level).toBe(1);
  });

  it('demotes on sustained jank or half-rate cadence, not on one bad window', () => {
    const gov = new PrintGovernor(2, 2);
    gov.update(janky);
    expect(gov.level).toBe(2);
    feed(gov, steady, 3);
    feed(gov, halfRate, 4);
    expect(gov.level).toBe(1);
  });

  it('ignores the warm-up windows right after a change', () => {
    const gov = new PrintGovernor(1, 2);
    feed(gov, steady, 12);
    expect(gov.level).toBe(2);
    feed(gov, janky, 2);
    expect(gov.level).toBe(2);
  });

  it('never flaps: each demotion makes the next promotion slower, then final', () => {
    const gov = new PrintGovernor(1, 2);
    let changes = 0;
    let last = gov.level;
    for (let cycle = 0; cycle < 20; cycle++) {
      for (const level of [...feed(gov, steady, 30), ...feed(gov, janky, 10)]) {
        if (level !== last) changes++;
        last = level;
      }
    }
    expect(changes).toBeLessThanOrEqual(4);
    expect(gov.level).toBe(1);
  });
});
