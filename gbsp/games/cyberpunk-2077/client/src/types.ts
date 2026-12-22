export interface Position {
  x: number;
  y: number;
  z: number;
}

export interface Save {
  folder: string;
  time: string;
  level: number;
  streetCred: number;
  lifePath: string;
  difficulty: string;
  playTime: number;
  position: Position;
  location?: string;
}

export interface Playthrough {
  id: string;
  saves: Save[];
}

export interface Objective {
  text: string;
  optional?: boolean;
  counter?: number;
  tracked?: boolean;
}

export interface Quest {
  title: string;
  path?: string;
  kind?: string;
  tracked?: boolean;
  description?: string;
  objectives?: Objective[];
}

export interface QuestLog {
  active: Quest[];
  succeeded: Quest[];
  failed: Quest[];
}

export interface QuestsReply {
  save: Save;
  quests: QuestLog;
}

export interface MapInfo {
  version: string;
  tileSize: number;
  maxZoom: number;
  west: number;
  north: number;
  size: number;
}

export interface PerkLevel {
  description: string;
}

export interface Perk {
  id: string;
  name: string;
  rank: number;
  maxRank: number;
  large: boolean;
  requires: string[];
  levels: PerkLevel[];
}

export interface Tier {
  name?: string;
  requires: number;
  perks: Perk[];
}

export interface Tree {
  attribute: string;
  name: string;
  description: string;
  level: number;
  maxLevel: number;
  tiers: Tier[];
}

export interface Skill {
  id: string;
  // Absent when the hub could not read the game's tables, which also say which skills are current.
  name?: string;
  level: number;
  experience: number;
}

export interface Character {
  level: number;
  streetCred: number;
  attributePoints: number;
  perkPoints: number;
  skills: Skill[];
  trees: Tree[] | null;
  treesUnavailable?: string | null;
}

export interface CharacterReply {
  save: Save;
  character: Character;
}

// The frame's document: the saves, left out while the hub cannot read them, and what the adapter last wrote.
export interface Reply {
  playthroughs?: { playthroughs: Playthrough[] };
  live: unknown;
}
