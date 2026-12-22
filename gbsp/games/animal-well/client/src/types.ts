export interface Filled {
  slot: number;
  empty: false;
  savedAt: string;
  playTime: number;
  totalTime: number;
  steps: number;
  deaths: number;
  hits: number;
  eggs: boolean[];
  flames: boolean[];
  tools: number;
  items: number;
  matches: number;
  firecrackers: number;
  keys: number;
  bunnies: number;
}

export type Slot = Filled | { slot: number; empty: true };

export interface SlotsReply {
  fileTime: string;
  lastPlayed: number;
  slots: Slot[];
}

export interface MapReply {
  slot: number;
  width: number;
  height: number;
  roomWidth: number;
  roomHeight: number;
  revealed: string;
  saveRoom?: { x: number; y: number } | null;
  pencil: string;
  stamps: Stamp[];
}

export interface Stamp {
  x: number;
  y: number;
  kind: number;
}
