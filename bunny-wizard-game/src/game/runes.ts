/** Two questions about anything: is it one or many, and is it still or changing? */
export const RUNES = ['one', 'many', 'rest', 'change'] as const;
export type Rune = (typeof RUNES)[number];
export const TARGETS = ['self', 'other', 'area'] as const;
export type Target = (typeof TARGETS)[number];

/** A rune and how many times over it was set: twice is twice as strong. */
export type Move = [Rune, number];

/** What each click does, in order. Touching runes work together; an empty slot between two waits for the next click. */
export function read(slots: readonly (Rune | null)[]): Move[][] {
  const steps: Move[][] = [];
  let last: Rune | null = null;
  for (const r of slots) {
    if (r) {
      if (!last) steps.push([]);
      const step = steps[steps.length - 1];
      if (last === r) step[step.length - 1][1]++;
      else step.push([r, 1]);
    }
    last = r;
  }
  return steps;
}
