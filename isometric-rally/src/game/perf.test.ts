import { describe, expect, it } from 'vitest';
import { detectCadence } from './perf';

describe('detectCadence', () => {
  it('treats a single refresh interval as vsync-capped', () => {
    expect(detectCadence(1000 / 60)).toEqual({ cadence: 'capped', hz: 60 });
    expect(detectCadence(1000 / 90)).toEqual({ cadence: 'capped', hz: 90 });
    expect(detectCadence(1000 / 120)).toEqual({ cadence: 'capped', hz: 120 });
  });

  it('treats two intervals as half-rate, not as a faster display', () => {
    expect(detectCadence(2000 / 60)).toEqual({ cadence: 'half', hz: 60 });
  });

  it('leaves free-running cadences unlabelled', () => {
    expect(detectCadence(27)).toEqual({ cadence: 'free', hz: null });
    expect(detectCadence(37)).toEqual({ cadence: 'free', hz: null });
  });

  it('does not claim a cap while frames are janky', () => {
    expect(detectCadence(1000 / 60, 0.3)).toEqual({ cadence: 'free', hz: null });
  });
});
