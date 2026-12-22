// The hub's documents for the demo, as games/demo/FILES.md and the reader describe them.

export interface Mover {
  name: string;
  x: number;
  // Metres north: the map's y is -z.
  z: number;
  // Degrees clockwise from north.
  heading: number;
}

export interface MapInfo {
  version: string;
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
  maxZoom: number;
}

export interface State {
  players: (Mover & { local?: boolean })[];
  vehicles: Mover[];
  // Bit i is set once place i has been reached.
  found: number;
  rendering: boolean;
  map: MapInfo | null;
}

export interface Place {
  id: string;
  name: string;
  x: number;
  z: number;
}

export interface SaveSummary {
  folder: string;
  name: string;
  time: string;
  level: number;
}

export interface Playthroughs {
  playthroughs: { id: string; saves: SaveSummary[] }[];
}

export interface Quest {
  path: string;
  title: string;
  type: string;
  tracked?: boolean;
  objectives?: { text: string; optional?: boolean; counter?: number; tracked?: boolean }[];
}

export interface QuestsReply {
  save: SaveSummary;
  language: string;
  quests: { active: Quest[]; succeeded: Quest[]; failed: Quest[] };
  ignored: { file: string; reason: string }[];
}

// The documents the frame fetches together, each under its name.
// A document the hub has not yet read is left out; the state is always there, from its default until
// the adapter first writes it.
export interface Reply {
  state: State;
  places?: Place[];
  playthroughs?: Playthroughs;
}
