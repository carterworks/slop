export interface MapInfo {
  version: number | string;
  minX: number;
  minZ: number;
  size: number;
  maxZoom: number;
}

export interface Mover {
  name?: string;
  x: number;
  z: number;
  // Radians clockwise from north.
  yaw: number;
}

export interface Player extends Mover {
  color?: string;
  local?: boolean;
}

export interface State {
  players: Player[];
  map: MapInfo | null;
  rendering: boolean;
  trains?: Mover[];
  solvedPuzzles?: number;
  unlockedStations?: number;
}

export interface Puzzle {
  name: string;
  x: number;
  z: number;
  variant?: boolean;
}

export interface Station {
  name: string;
  x: number;
  z: number;
  color?: string;
}

export interface SaveRef {
  name: string;
  time: string;
}

export interface Saved {
  saves: SaveRef[];
  save: SaveRef | null;
  puzzles: (Puzzle & { solved: boolean })[];
  stations: (Station & { unlocked: boolean })[];
  map: MapInfo;
  unplaced: number;
  coordinates: GameCoordinates | null;
}

// The game's own coordinates, read by the hub from the game's code: the world turned `north`
// degrees about the vertical, clockwise from above, to (x', z'); then X = xAt + ⌊x'⌋ and
// Z = zAt + ⌊−z'⌋, written "Z<separator>X".
export interface GameCoordinates {
  north: number;
  xAt: number;
  zAt: number;
  separator: string;
}

// The documents the frame fetches together: the adapter's state files and the saves tier's reader.
// One the hub has not yet read is left out; the state is always there, from its default until the
// adapter first writes it.
export interface Reply {
  state: State;
  puzzles?: Puzzle[];
  stations?: Station[];
  saved?: Saved;
}
