/** Forces say what happens. Shapes say to whom, and where. With no shape, a spell is a bolt. */
export const FORCES = ['push', 'pull', 'lift', 'bind', 'heat', 'chill', 'grow', 'swap'] as const;
export const SHAPES = ['self', 'field', 'echo'] as const;
export const RUNES = [...FORCES, ...SHAPES] as const;
export type Force = (typeof FORCES)[number];
export type Shape = (typeof SHAPES)[number];
export type Rune = (typeof RUNES)[number];

export const START: readonly Rune[] = ['push', 'pull', 'self'];

export interface Spell {
  self: boolean;
  field: boolean;
  echo: number;
  /** Each force and how many times it was set: twice is twice as strong. */
  forces: [Force, number][];
}

export function read(slots: readonly (Rune | null)[]): Spell {
  const n = (r: Rune) => slots.filter((s) => s === r).length;
  return { self: n('self') > 0, field: n('field') > 0, echo: n('echo'), forces: FORCES.filter((f) => n(f)).map((f) => [f, n(f)]) };
}
