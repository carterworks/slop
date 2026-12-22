export interface SpellType {
  name: string;
  frame?: string;
}

export interface Entry {
  id: string;
  name: string;
  description: string;
  icon?: string;
  discovered: boolean;
}

export interface ProgressSpell extends Entry {
  type: number;
}

export interface Progress {
  titles: Partial<Record<"progress" | "spells" | "perks", string>>;
  // Go sends an empty list as null.
  spellTypes: SpellType[] | null;
  spells: ProgressSpell[] | null;
  perks: Entry[] | null;
  unlisted: { spells: number; perks: number };
  unnamed: number;
  updated?: string;
}

export interface HeldSpell {
  id: string;
  name: string;
  // -1 for unlimited.
  uses: number;
  slot: number;
  alwaysCast: boolean;
  // Mana drain; absent from files an older adapter wrote.
  mana?: number;
}

export interface Wand {
  name: string;
  active: boolean;
  shuffle: boolean;
  spellsPerCast: number;
  // In frames, 60 to the second.
  castDelay: number;
  rechargeTime: number;
  mana: number;
  manaMax: number;
  manaChargeSpeed: number;
  capacity: number;
  spread: number;
  speed: number;
  spells: HeldSpell[];
}

export interface Item {
  name: string;
  capacity?: number;
  materials: { name: string; amount: number }[];
}

export interface OfferedPerk {
  id: string;
  name: string;
  description?: string;
}

export interface HeldPerk extends OfferedPerk {
  count: number;
}

export interface Sale {
  price: number;
  spell?: HeldSpell;
  wand?: Wand;
}

// What is on offer within the player's reach, such as the perks and shop between levels.
export interface Nearby {
  perks: OfferedPerk[];
  forSale: Sale[];
}

export interface Player {
  health?: number;
  maxHealth?: number;
  gold?: number;
  x: number;
  y: number;
  biome: string;
  wands: Wand[];
  items: Item[];
  perks: HeldPerk[];
  spells: HeldSpell[];
  orbs: number;
  nearby?: Nearby;
}

export interface Live {
  frame?: number;
  // The adapter leaves player out when there is none, and the hub's default says null.
  player?: Player | null;
  run?: { seconds: number; enemiesKilled: number; seed: string };
}
