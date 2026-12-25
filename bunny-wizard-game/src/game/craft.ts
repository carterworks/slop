import type { Rune } from './runes';

export const MATERIALS = ['moss', 'ember', 'dew', 'feather', 'slate', 'amber', 'frost', 'sunstone'] as const;
export type Material = (typeof MATERIALS)[number];
export type Bag = Record<Material, number>;
export type Cost = Partial<Bag>;

export const emptyBag = () => Object.fromEntries(MATERIALS.map((m) => [m, 0])) as Bag;

/** Wands by size. Bigger ones hold longer spells and more casts. */
export const WANDS: readonly { slots: number; casts: number; cost: Cost }[] = [
  { slots: 3, casts: 3, cost: { slate: 2, feather: 2, moss: 2 } },
  { slots: 4, casts: 4, cost: { slate: 4, dew: 3, amber: 3 } },
  { slots: 5, casts: 6, cost: { amber: 6, frost: 2, feather: 5 } },
  { slots: 6, casts: 8, cost: { amber: 10, frost: 4, sunstone: 4 } },
];

export const GEAR = {
  boots: [{ slate: 3, feather: 3 }, { feather: 6, amber: 3 }, { feather: 8, frost: 3 }],
  sail: [{ feather: 4, moss: 2 }, { feather: 7, amber: 3 }, { feather: 10, sunstone: 3 }],
  belt: [{ moss: 3, dew: 3 }, { moss: 6, amber: 4 }],
  gloves: [{ slate: 4, moss: 2 }, { slate: 7, amber: 3 }],
} as const satisfies Record<string, readonly Cost[]>;
export type Gear = keyof typeof GEAR;
export const GEARS = Object.keys(GEAR) as Gear[];

/** What it takes to carve a rune once it has been found. */
export const CARVE: Record<Rune, Cost> = {
  push: {}, pull: {}, self: {},
  lift: { feather: 4, amber: 1 },
  heat: { ember: 5, amber: 1 },
  chill: { dew: 5, amber: 1 },
  bind: { moss: 5, amber: 2 },
  grow: { moss: 6, amber: 2 },
  field: { slate: 5, amber: 4 },
  swap: { frost: 3, amber: 4 },
  echo: { sunstone: 3, frost: 2, amber: 5 },
};

export const affords = (bag: Bag, cost: Cost) => MATERIALS.every((m) => bag[m] >= (cost[m] ?? 0));
export const spend = (bag: Bag, cost: Cost) => { for (const m of MATERIALS) bag[m] -= cost[m] ?? 0; };
