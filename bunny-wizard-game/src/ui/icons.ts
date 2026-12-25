import type { Rune, Target } from '../game/runes';

const PATHS: Record<Rune | Target, string> = {
  one: 'M5 12a7 7 0 1 0 14 0a7 7 0 1 0-14 0M12 11.9v.2',
  many: 'M12 4.9v.2M5 11.9v.2M19 11.9v.2M8 18.9v.2M16 18.9v.2',
  rest: 'M3 12h18',
  change: 'M3 14c3-8 6-8 9-2s6 6 9-2',
  self: 'M10 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0',
  other: 'M3 12h11M10 8l4 4-4 4M20 5v14',
  area: 'M4 9a8.5 8.5 0 0 1 5-5M15 4a8.5 8.5 0 0 1 5 5M20 15a8.5 8.5 0 0 1-5 5M9 20a8.5 8.5 0 0 1-5-5',
};
const BOLD = new Set<string>(['many', 'one']);

export const icon = (r: Rune | Target) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${BOLD.has(r) ? 3.6 : 2}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${PATHS[r]}"/></svg>`;
