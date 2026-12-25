import type { Rune } from '../game/runes';
import type { Rgb } from './kit';

export const RUNE_COLOR: Record<Rune, Rgb> = {
  push: [1, 0.72, 0.2], pull: [0.7, 0.45, 1],
  speed: [0.5, 0.95, 0.35], slow: [0.25, 0.72, 0.62],
  heat: [1, 0.34, 0.14], cool: [0.45, 0.78, 1],
  heavy: [0.72, 0.5, 0.36], light: [1, 0.96, 0.8],
};
