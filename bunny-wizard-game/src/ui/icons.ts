import type { Rune } from '../game/runes';

const PATHS: Record<Rune, string> = {
  push: 'M4 5v14M8 12h12M15 7l5 5-5 5',
  pull: 'M20 5v14M16 12H4M9 7l-5 5 5 5',
  lift: 'M12 20V5M6 11l6-6 6 6M7 20h10',
  bind: 'M4 12a4.5 4.5 0 1 0 9 0a4.5 4.5 0 1 0-9 0M11 12a4.5 4.5 0 1 0 9 0a4.5 4.5 0 1 0-9 0',
  heat: 'M12 3c1 4 6 6 6 11a6 6 0 0 1-12 0c0-3 2-4 3-7 1 2 2 2 3-4z',
  chill: 'M12 3v18M4.2 7.5l15.6 9M19.8 7.5l-15.6 9',
  grow: 'M12 21V10M12 12c0-5 3-7 8-7 0 5-3 7-8 7zM12 16c0-4-3-6-7-6 0 4 3 6 7 6z',
  swap: 'M5 8h14l-4-4M19 16H5l4 4',
  self: 'M10 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0',
  field: 'M4 9a8.5 8.5 0 0 1 5-5M15 4a8.5 8.5 0 0 1 5 5M20 15a8.5 8.5 0 0 1-5 5M9 20a8.5 8.5 0 0 1-5-5',
  echo: 'M5 9a4.5 4.5 0 0 1 0 6M10 6a9 9 0 0 1 0 12M15 3a14 14 0 0 1 0 18',
};

export const runeIcon = (r: Rune) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${PATHS[r]}"/></svg>`;
