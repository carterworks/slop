import type { Rune } from '../game/runes';
import type { Rgb } from './kit';

export const RUNE_COLOR: Record<Rune, Rgb> = {
  push: [0.35, 0.6, 1], pull: [0.75, 0.45, 1], lift: [0.75, 0.95, 1], bind: [0.3, 0.95, 0.75], heat: [1, 0.42, 0.12],
  chill: [0.45, 0.8, 1], grow: [0.45, 0.85, 0.3], swap: [1, 0.45, 0.75], self: [0.95, 0.88, 0.7], field: [0.95, 0.88, 0.7], echo: [0.95, 0.88, 0.7],
};
