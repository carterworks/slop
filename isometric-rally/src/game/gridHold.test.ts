import { describe, expect, it } from 'vitest';
import { createGridHold } from './gridHold';

describe('grid hold', () => {
  it('starts released, so a restart off the finish card never waits', () => {
    const gate = createGridHold();
    expect(gate.update(0)).toBe(true);
    expect(gate.update(1)).toBe(true);
  });

  it('holds the line once armed, until the throttle passes the press threshold', () => {
    const gate = createGridHold();
    gate.arm();
    expect(gate.update(0)).toBe(false);
    expect(gate.update(0.2)).toBe(false);
    expect(gate.update(-1)).toBe(false);
    expect(gate.update(Number.NaN)).toBe(false);
    expect(gate.update(0.21)).toBe(true);
  });

  it('stays released after the start, and arm() re-holds', () => {
    const gate = createGridHold();
    gate.arm();
    expect(gate.update(0.6)).toBe(true);
    expect(gate.update(0)).toBe(true);
    gate.arm();
    expect(gate.update(0)).toBe(false);
    expect(gate.update(0.3)).toBe(true);
    expect(gate.update(0)).toBe(true);
  });
});
