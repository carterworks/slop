import { describe, expect, it } from 'vitest';
import { FINISH_TAP_ARM, finishTapArmed } from './finishTap';

describe('finish tap arm', () => {
  it('ignores a stray tap while the finish card is still settling', () => {
    expect(finishTapArmed(200, 0)).toBe(false);
  });

  it('arms once the card has been up long enough', () => {
    expect(finishTapArmed(FINISH_TAP_ARM * 1000, 0)).toBe(true);
  });

  it('never arms while the run is not finished', () => {
    expect(finishTapArmed(5000, null)).toBe(false);
    expect(finishTapArmed(5000, Number.NaN)).toBe(false);
  });
});
