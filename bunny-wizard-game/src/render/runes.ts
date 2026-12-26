import type { Rune } from '../game/runes';
import type { Rgb } from './kit';

export const RUNE_COLOR: Record<Rune, Rgb> = {
  push: [1, 0.72, 0.2], pull: [0.7, 0.45, 1],
  speed: [0.5, 0.95, 0.35], slow: [0.25, 0.72, 0.62],
  heat: [1, 0.34, 0.14], cool: [0.45, 0.78, 1],
  heavy: [0.72, 0.5, 0.36], light: [1, 0.96, 0.8],
};

/** Each rune's drawing on a 24 by 24 square, for the page and for carving into stone. */
export const RUNE_PATH: Record<Rune, string> = {
  push: 'M4 5v14M8 12h12M15 7l5 5-5 5',
  pull: 'M4 5v14M20 12H8M13 7l-5 5 5 5',
  speed: 'M4 6l6 6-6 6M12 6l6 6-6 6',
  slow: 'M12 4a8 8 0 1 0 .1 0M12 8v4.5l3 1.8',
  heat: 'M12 3c1 4 6 6 6 11a6 6 0 0 1-12 0c0-3 2-4 2.500-7 2 1 3 2 3.500-4',
  cool: 'M12 3v18M4.200 7.500l15.600 9M19.800 7.500l-15.600 9',
  heavy: 'M12 3v9M8 8.500l4 4 4-4M4 16h16v4H4z',
  light: 'M12 14V4M8 8l4-4 4 4M5 19c2-2.500 4-2.500 7 0s5 2.500 7 0',
};
