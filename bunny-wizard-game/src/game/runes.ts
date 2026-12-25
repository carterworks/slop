/** Four things about anything that magic can turn, each up or down. */
export const PAIRS = [['push', 'pull'], ['speed', 'slow'], ['heat', 'cool'], ['heavy', 'light']] as const;
export const RUNES = PAIRS.flat() as readonly Rune[];
export type Rune = (typeof PAIRS)[number][number];
export type Who = 'other' | 'self';

/** How far each is turned. Below nothing is the second rune of its pair. */
export interface Dials {
  force: number;
  tempo: number;
  warmth: number;
  weight: number;
}

const DIAL = ['force', 'tempo', 'warmth', 'weight'] as const;

/** The same rune twice turns a dial twice as far, and its opposite turns it back. */
export function read(slots: readonly (Rune | null)[]): Dials {
  const n = (r: Rune) => slots.filter((s) => s === r).length;
  return Object.fromEntries(PAIRS.map(([up, down], i) => [DIAL[i], n(up) - n(down)])) as unknown as Dials;
}

/** The runes that are left once opposites have undone each other. */
export function sum(slots: readonly (Rune | null)[]): Rune[] {
  const d = read(slots);
  return PAIRS.flatMap(([up, down], i) => Array.from({ length: Math.abs(d[DIAL[i]]) }, () => (d[DIAL[i]] > 0 ? up : down)));
}
