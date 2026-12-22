import type * as THREE from 'three';

/** World units are metres. +Y is up. The track is always a closed loop. */

export interface TrackControlPoint {
  x: number;
  z: number;
  /** Road elevation in metres, absolute world Y. */
  y: number;
  /** Road width in metres at this point; falls back to TrackDef.defaultWidth. */
  width?: number;
  /** Marks a kicker: the road rises sharply into this point and drops away after it. */
  jump?: boolean;
}

export interface TrackDef {
  controlPoints: TrackControlPoint[];
  defaultWidth: number;
}

export interface TrackSample {
  /** Distance along the centreline, wrapped into [0, length). */
  s: number;
  pos: THREE.Vector3;
  /** Unit forward direction (includes slope). */
  tangent: THREE.Vector3;
  /** Unit horizontal vector pointing to the driver's right (y = 0). */
  right: THREE.Vector3;
  width: number;
  /** Signed horizontal curvature in 1/m; positive = turning left. */
  curvature: number;
}

export interface TrackQuery {
  s: number;
  /** Unsigned horizontal distance from the centreline. */
  dist: number;
  /** Signed lateral offset; positive = right of centreline. */
  lateral: number;
  roadY: number;
  width: number;
}

export interface Track {
  readonly length: number;
  /** Any s is accepted; it wraps modulo length. Returns a fresh object each call. */
  sample(s: number): TrackSample;
  /** Same as sample(), but writes into `out` and returns it; allocation-free for hot paths. */
  sampleInto(s: number, out: TrackSample): TrackSample;
  nearest(x: number, z: number): TrackQuery;
  /** Same as nearest(), but writes into `out` and returns it; allocation-free for hot paths. */
  nearestInto(x: number, z: number, out: TrackQuery): TrackQuery;
  /** Axis-aligned XZ bounds of the centreline, padded by `pad` metres. */
  bounds(pad: number): Bounds;
}

export interface Bounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export type ColorTuple = [number, number, number];

/**
 * One coverage level of the silver-age grid: 0 = paper, 1 = 25%, 2 = 50%,
 * 3 = 100%. There is deliberately no 75% step; the chunky jump between 50% and
 * 100% is what a 1960s separator actually had.
 */
export type PrintLevel = 0 | 1 | 2 | 3;

/**
 * One entry of a biome's print palette. `c`/`m`/`y` are nominal ink coverage
 * levels, not RGB. `k` prints the slot as solid key ink (authored spotting,
 * occlusion, tyres).
 *
 * `steps` is the recipe's own shade ladder: four recipe ids, lit (0) to deepest
 * (3). Every shipped family authors one, so a shade step moves at most one
 * coverage level per ink and the deepest slot can stay reserved for cast
 * shadow. `hex` documents the printed colour only.
 */
export interface PrintRecipe {
  c: PrintLevel;
  m: PrintLevel;
  y: PrintLevel;
  k?: boolean;
  steps?: readonly [number, number, number, number];
  hex?: string;
  /** Authoring label, for debug readouts only. */
  name?: string;
}

/** Semantic slots a biome's print palette has to address. */
export type PrintRoleName =
  | 'terrainLit'
  | 'terrainMid'
  | 'terrainShadow'
  | 'terrainDeep'
  | 'grassLit'
  | 'grassMid'
  | 'grassShadow'
  | 'grassDeep'
  | 'mossLit'
  | 'mossMid'
  | 'mossShadow'
  | 'mossDeep'
  | 'dirtLit'
  | 'dirtMid'
  | 'dirtShadow'
  | 'dirtDeep'
  | 'sandLit'
  | 'sandMid'
  | 'sandShadow'
  | 'sandDeep'
  | 'sandDrift'
  | 'snowLit'
  | 'snowMid'
  | 'snowShadow'
  | 'snowSlab'
  | 'snowDeep'
  | 'snowGlint'
  | 'ice'
  | 'rockLit'
  | 'rockMid'
  | 'rockShadow'
  | 'rockDeep'
  | 'sandstoneLit'
  | 'sandstoneMid'
  | 'cactusLit'
  | 'cactusMid'
  | 'cactusShadow'
  | 'cactusDeep'
  | 'scrubLit'
  | 'scrubMid'
  | 'scrubShadow'
  | 'scrubDeep'
  | 'foliageLit'
  | 'foliageMid'
  | 'foliageShadow'
  | 'foliageDeep'
  | 'foliageTip'
  | 'trunkLit'
  | 'trunkMid'
  | 'trunkShadow'
  | 'trunkDeep'
  | 'road'
  | 'rut'
  | 'shoulder'
  | 'chequerDark'
  | 'chequerLight'
  | 'timber'
  | 'timberLight'
  | 'skyTop'
  | 'skyLow'
  | 'paper'
  | 'carBody'
  | 'carStripe'
  | 'carAccent'
  | 'carGlass'
  | 'carTyre'
  | 'carShadow'
  /** The PB phantom's flat astral tint; never the hero's livery. */
  | 'ghost'
  | 'dust'
  | 'dustFade'
  | 'skid'
  | 'crowdRed'
  | 'crowdYellow'
  | 'crowdBlue'
  | 'crowdPaper'
  | 'signBoard'
  | 'signStripe'
  | 'signChevron'
  | 'signYellow'
  | 'flower';

/**
 * The complete print contract for a biome: paper tone, at most 64 recipe
 * entries, and the semantic roles that point into them. Every role a biome uses
 * must resolve to a recipe id inside its own table.
 */
export interface BiomePrint {
  paper: string;
  recipes: readonly PrintRecipe[];
  roles: Partial<Record<PrintRoleName, number>>;
}

/** What `Biome.terrain.shade()` writes for one terrain vertex. */
export interface TerrainShade {
  /** Family base recipe id (< 64); the shade ladder does the modelling. */
  recipe: number;
  /** Added to the light-derived shade step, clamped to [-1, 1]. */
  bias: number;
}

export interface TerrainShadeInput {
  x: number;
  z: number;
  height: number;
  /** 0 = flat, 1 = vertical. */
  slope: number;
  /** Horizontal distance to the road edge in metres; negative = on the road. */
  roadEdgeDist: number;
  /**
   * Unit normal of the terrain triangle, +Y up. READ ONLY: the mesher reuses one
   * vector, so a shade() call that keeps it keeps a stale normal.
   */
  normal: THREE.Vector3;
}

export interface Biome {
  id: 'forest' | 'desert' | 'alpine';
  name: string;
  track: TrackDef;
  /** Measured clean-lap target in seconds; the silver line, with gold and bronze at `MEDAL_RATIOS` (`src/game/race.ts`). */
  parSeconds?: number;
  /** Seed for every random decision made for this biome. */
  seed: number;
  sky: { top: number; bottom: number };
  fog: { color: number; near: number; far: number };
  sun: { direction: ColorTuple; color: number; intensity: number };
  hemi: { sky: number; ground: number; intensity: number };
  terrain: {
    /** Natural ground height before the road is carved in. */
    baseHeight(x: number, z: number): number;
    /** Family recipe + shade-step bias for terrain; write into `out` and return it. */
    shade(input: TerrainShadeInput, out: TerrainShade): TerrainShade;
  };
  /** Grid recipes and paper tone. Every biome authors its own table; there are no RGB fallbacks. */
  print: BiomePrint;
  /** Builds all scenery. Must be deterministic for a given ctx.rng. */
  buildProps(ctx: BiomePropContext): THREE.Object3D;
}

export interface BiomePropContext {
  track: Track;
  /** Final ground height, including the carved road. */
  heightAt(x: number, z: number): number;
  rng: () => number;
  bounds: Bounds;
}
