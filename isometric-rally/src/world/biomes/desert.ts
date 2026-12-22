import * as THREE from 'three';
import type {
  Biome,
  BiomePropContext,
  PrintRoleName,
  TerrainShade,
  TerrainShadeInput,
  TrackControlPoint,
  TrackDef,
} from '../../core/types';
import { createNoise2D, fbm } from '../../core/noise';
import { createRoadDistance } from '../roadDistance';
import { createLatticeField } from '../baseField';
import { registerJumps, type JumpSpec } from '../../track/jumps';
import { toonMaterial } from '../../render/materials';
import { roleRecipe } from '../../render/recipes';
import { climb, definePrint } from './print';
import {
  clearSightLines,
  createChunkedInstances,
  FAR_TILE,
  NEAR_EDGE,
  padBounds,
  propMatrix,
  scatterPoints,
  vergeOffset,
  type ScatterArea,
} from '../scatter';
import { createColliderInstances, type ColliderSpec } from '../colliders';
import { colliderSink } from '../propContext';
import {
  barrelCactusGeometry,
  desertRockFarGeometry,
  desertRockGeometry,
  dryShrubGeometry,
  formationGeometry,
  pebbleFarGeometry,
  pebbleGeometry,
  roadArchGeometry,
  saguaroFarGeometry,
  saguaroGeometry,
  type DesertPalette,
} from '../props/cacti';
import {
  bleachedPostGeometry,
  chevronGeometry,
  fencePostGeometry,
  spectatorGeometry,
  tyreStackGeometry,
  type FurniturePalette,
} from '../props/rallyFurniture';
import { bodyRadius, propHeight, tint } from '../props/kit';
import { buildJumpFurniture } from '../props/jumpKit';

const SEED = 0xde5e27;

const controlPoints: TrackControlPoint[] = [
  { x: -216.1, z: -151.5, y: 13.96 },
  { x: -203.5, z: -167.7, y: 13.24 },
  { x: -169.1, z: -191.5, y: 11.86 },
  { x: -139.7, z: -200.7, y: 10.60 },
  { x: -110.3, z: -209.9, y: 9.20 },
  { x: -80.9, z: -219.1, y: 8.02 },
  { x: -51.6, z: -228.3, y: 5.55 },
  { x: -7.4, z: -234.1, y: 3.76 },
  { x: 24.4, z: -232.8, y: 2.50 },
  { x: 46.0, z: -196.0, y: 1.26 },
  { x: 82.0, z: -212.0, y: 0.24 },
  { x: 120.0, z: -220.0, y: -2.0 },
  // The lip's exit runs straight at the launch heading so a full-speed flight lands
  // on the deck; the S-pair below keeps its turn angles by riding the same offset.
  { x: 155.5, z: -215.2, y: -3.82, jump: true },
  { x: 192.7, z: -197.1, y: -8.44 },
  { x: 224.6, z: -170.9, y: -12.12 },
  { x: 208.0, z: -130.0, y: -14.57 },
  { x: 242.0, z: -98.0, y: -14.99 },
  { x: 251.6, z: -59.0, y: -14.23 },
  { x: 249.9, z: -21.4, y: -13.16 },
  { x: 239.8, z: 15.8, y: -15.63 },
  { x: 229.6, z: 53.1, y: -16.02 },
  { x: 230.2, z: 86.8, y: -17.18 },
  { x: 237.8, z: 110.8, y: -17.60 },
  { x: 237.0, z: 145.3, y: -17.15 },
  { x: 215.6, z: 172.4, y: -15.84 },
  { x: 183.6, z: 193.1, y: -14.06 },
  { x: 152.3, z: 199.9, y: -11.94 },
  { x: 124.4, z: 184.1, y: -9.68 },
  { x: 103.3, z: 158.5, y: -7.60 },
  { x: 82.1, z: 133.0, y: -6.00 },
  { x: 61.0, z: 107.4, y: -4.96 },
  { x: 39.8, z: 81.9, y: -4.54, width: 11.2 },
  { x: 20.0, z: 96.3, y: -4.40, width: 11.2 },
  { x: 0.1, z: 110.7, y: -3.64 },
  { x: -20.6, z: 139.0, y: -2.26 },
  { x: -41.4, z: 167.3, y: 0.23, jump: true },
  { x: -62.1, z: 195.6, y: -1.95 },
  { x: -83.1, z: 211.3, y: 0.88 },
  { x: -109.3, z: 212.7, y: 4.97 },
  { x: -147.1, z: 203.2, y: 6.64 },
  { x: -184.9, z: 193.8, y: 8.45 },
  { x: -207.3, z: 176.2, y: 9.41 },
  { x: -220.6, z: 151.2, y: 9.97 },
  { x: -233.9, z: 126.1, y: 10.11 },
  { x: -251.2, z: 81.8, y: 10.28 },
  { x: -248.4, z: 46.9, y: 11.43 },
  { x: -245.7, z: 12.0, y: 13.10 },
  { x: -242.9, z: -22.9, y: 15.18 },
  { x: -239.6, z: -62.1, y: 13.16 },
  { x: -233.6, z: -93.9, y: 14.36 },
  { x: -227.7, z: -125.7, y: 14.21 },
];

const track: TrackDef = { controlPoints, defaultWidth: 12.2 };

/** Jumps in course order: the control point that crests and what launches the car. */
export const jumpSpec: JumpSpec[] = [
  { point: 5, kind: 'crest' },
  { point: 12, kind: 'kicker' },
  { point: 18, kind: 'crest' },
  { point: 35, kind: 'kicker' },
  { point: 47, kind: 'crest' },
];
registerJumps(track, jumpSpec);

/**
 * "Violet Dusk Desert": warm sand in Y/YR2 tints, plum and violet shadow accents
 * (C+M overprints) instead of the old wall-to-wall magenta-red screen. Gold
 * sandstone and solid green scrub are the only saturated warm/cool objects
 * besides the plum-blue car.
 */
const PRINT = definePrint(
  '#F1E7C9',
  [
    { name: 'road', c: 2, m: 1, y: 1, hex: '#9C9E90' },
    { name: 'rut', c: 2, m: 2, y: 1, hex: '#8F8074' },
    { name: 'shoulder', c: 1, m: 1, y: 1, hex: '#C6AF93' },
    { name: 'chequerDark', c: 0, m: 0, y: 0, k: true, hex: '#14100A' },
    { name: 'chequerLight', c: 0, m: 0, y: 0, hex: '#F1E7C9' },
    {
      name: 'timber',
      c: 1,
      m: 2,
      y: 3,
      hex: '#C28763',
      steps: climb('timber'),
    },
    { name: 'timberLight', c: 1, m: 2, y: 2, hex: '#D9A67A', steps: climb('timberLight') },

    // B2 sky with a R2Y2 sunset band and paper at the horizon.
    { name: 'skyTop', c: 1, m: 1, y: 0, hex: '#C9B8C6' },
    { name: 'skyLow', c: 0, m: 0, y: 1, hex: '#F1E3A9' },
    { name: 'paper', c: 0, m: 0, y: 0, hex: '#F1E7C9', steps: climb('paper') },

    // Violet Dusk dunes. Lit and turned faces stay one-ink yellow (Y100, Y50; drift
    // patches hold Y100 through the turn), peach appears only facing away and mauve
    // only under a cast shadow. Magenta-on-yellow over 40% of the frame read as a
    // noisy red dot field.
    { name: 'sandMid', c: 0, m: 0, y: 3, hex: '#F1DB00', steps: climb('sandMid', 'sandLit', 'sandTurn', 'sandShadow') },
    { name: 'sandDrift', c: 0, m: 0, y: 3, hex: '#F1DB00', steps: climb('sandDrift', 'sandDrift', 'sandTurn', 'sandShadow') },
    { name: 'sandLit', c: 0, m: 0, y: 2, hex: '#F1E3A9', steps: climb('sandLit', 'sandPale', 'sandBlush', 'sandShadow') },
    { name: 'sandPale', c: 0, m: 0, y: 1, hex: '#F1E5BC', steps: climb('sandPale', 'sandBlush', 'sandBlush', 'sandShadow') },
    { name: 'sandBlush', c: 0, m: 1, y: 1, hex: '#EBBF96', steps: climb('sandBlush', 'sandShadow', 'sandShadow', 'sandDeep') },
    { name: 'sandTurn', c: 0, m: 1, y: 2, hex: '#EBC98A', steps: climb('sandTurn', 'sandShadow', 'sandShadow', 'sandDeep') },
    { name: 'sandShadow', c: 1, m: 2, y: 1, hex: '#C49AA0', steps: climb('sandShadow', 'sandShadow', 'sandShadow', 'sandDeep') },
    { name: 'sandDeep', c: 2, m: 2, y: 1, hex: '#9C8A9E', steps: climb('sandDeep') },

    // Hardpan and gravel: terracotta flats that cool to mauve and violet. Lit and turned
    // faces are two inks only (M50 Y50, M50 Y25) so a broad slope stays a calm rose;
    // cyan arrives one level at a time on the away rung.
    { name: 'dirtLit', c: 0, m: 2, y: 2, hex: '#E8A679', steps: climb('dirtLit', 'dirtMid', 'dirtTurn', 'dirtShadow') },
    { name: 'dirtMid', c: 0, m: 2, y: 1, hex: '#E8A791', steps: climb('dirtMid', 'dirtTurn', 'dirtShadow', 'dirtDeep') },
    { name: 'dirtTurn', c: 1, m: 2, y: 1, hex: '#C49AA0', steps: climb('dirtTurn', 'dirtShadow', 'dirtShadow', 'dirtDeep') },
    { name: 'dirtShadow', c: 2, m: 2, y: 1, hex: '#9C8A9E', steps: climb('dirtShadow', 'dirtShadow', 'dirtShadow', 'dirtDeep') },
    { name: 'dirtDeep', c: 3, m: 2, y: 1, hex: '#4F5C92', steps: climb('dirtDeep') },

    // Canyon rock: amber-brown in sun, then the same calm two-ink rose as hardpan;
    // cyan only arrives on the away rung, the plum/violet accent in cast shadow.
    { name: 'rockLit', c: 1, m: 2, y: 3, hex: '#C28400', steps: climb('rockLit', 'rockMid', 'rockTurn', 'rockShadow') },
    { name: 'rockMid', c: 0, m: 2, y: 2, hex: '#E8A679', steps: climb('rockMid', 'rockTurn', 'rockShadow', 'rockDeep') },
    { name: 'rockTurn', c: 1, m: 2, y: 1, hex: '#C49AA0', steps: climb('rockTurn', 'rockShadow', 'rockShadow', 'rockDeep') },
    { name: 'rockShadow', c: 2, m: 2, y: 1, hex: '#9C8A9E', steps: climb('rockShadow', 'rockShadow', 'rockShadow', 'rockDeep') },
    { name: 'rockDeep', c: 2, m: 3, y: 1, hex: '#6B3A7A', steps: climb('rockDeep') },
    { name: 'sandstoneLit', c: 0, m: 2, y: 3, hex: '#E69100', steps: climb('sandstoneLit', 'sandstoneMid', 'rockMid', 'rockTurn') },
    { name: 'sandstoneMid', c: 1, m: 2, y: 3, hex: '#C28400', steps: climb('sandstoneMid', 'rockMid', 'rockTurn', 'rockShadow') },

    // Cacti and scrub: solid YB green and chartreuse, the one cool biogenic note.
    { name: 'cactusLit', c: 3, m: 0, y: 3, hex: '#009500', steps: climb('cactusLit', 'cactusMid', 'cactusShadow', 'cactusDeep') },
    { name: 'cactusMid', c: 3, m: 0, y: 2, hex: '#00977A', steps: climb('cactusMid', 'cactusShadow', 'cactusShadow', 'cactusDeep') },
    { name: 'cactusShadow', c: 3, m: 1, y: 2, hex: '#007F70', steps: climb('cactusShadow', 'cactusShadow', 'cactusShadow', 'cactusDeep') },
    { name: 'cactusDeep', c: 3, m: 2, y: 2, hex: '#1F5A6B', steps: climb('cactusDeep') },
    { name: 'scrubLit', c: 2, m: 0, y: 3, hex: '#A0B500', steps: climb('scrubLit', 'scrubMid', 'scrubShadow', 'scrubDeep') },
    { name: 'scrubMid', c: 2, m: 1, y: 3, hex: '#8E9A00', steps: climb('scrubMid', 'scrubShadow', 'scrubShadow', 'scrubDeep') },
    { name: 'scrubShadow', c: 2, m: 1, y: 2, hex: '#7FA27A', steps: climb('scrubShadow', 'scrubShadow', 'scrubShadow', 'scrubDeep') },
    { name: 'scrubDeep', c: 3, m: 1, y: 2, hex: '#007F70', steps: climb('scrubDeep') },

    // Hero: solid RB "plunging purple", a yellow racing stripe for the pop.
    {
      name: 'carBody',
      c: 3,
      m: 3,
      y: 0,
      hex: '#000066',
      steps: climb('carBody', 'carBodyMid', 'carBodyShadow', 'carBodyDeep'),
    },
    { name: 'carBodyMid', c: 3, m: 2, y: 1, hex: '#003366', steps: climb('carBodyMid') },
    { name: 'carBodyShadow', c: 3, m: 3, y: 1, hex: '#00004D', steps: climb('carBodyShadow') },
    { name: 'carBodyDeep', c: 3, m: 3, y: 2, hex: '#00003A', steps: climb('carBodyDeep') },
    { name: 'carStripe', c: 0, m: 0, y: 3, hex: '#F1DB00', steps: climb('carStripe') },
    { name: 'carAccent', c: 0, m: 0, y: 0, hex: '#F1E7C9', steps: climb('carAccent') },
    { name: 'carGlass', c: 3, m: 2, y: 1, hex: '#004060', steps: climb('carGlass') },
    { name: 'carTyre', c: 0, m: 0, y: 0, k: true, hex: '#14161A' },
    { name: 'carShadow', c: 3, m: 3, y: 1, hex: '#00004D', steps: climb('carShadow') },
    // The PB phantom: the astral form, a flat cyan wash inside the hero keyline.
    // 25% cyan printed within a few levels of paper and read unpainted, so the
    // body is 50%; only a real cast shadow darkens it, and the ghost casts none.
    { name: 'ghost', c: 2, m: 0, y: 0, hex: '#B1C7C3', steps: climb('ghost', 'ghost', 'ghost', 'ghostDeep') },
    { name: 'ghostDeep', c: 3, m: 0, y: 0, hex: '#009DBD', steps: climb('ghostDeep') },

    { name: 'dust', c: 0, m: 1, y: 1, hex: '#EBBF96', steps: climb('dust') },
    { name: 'dustFade', c: 0, m: 0, y: 1, hex: '#F1E3A9', steps: climb('dustFade') },
    { name: 'skid', c: 0, m: 0, y: 0, k: true, hex: '#14100A' },

    { name: 'crowdRed', c: 0, m: 3, y: 0, hex: '#DF006D', steps: climb('crowdRed') },
    { name: 'crowdYellow', c: 0, m: 0, y: 3, hex: '#F1DB00', steps: climb('crowdYellow') },
    { name: 'crowdBlue', c: 3, m: 0, y: 0, hex: '#00AEEF', steps: climb('crowdBlue') },
    { name: 'crowdPaper', c: 0, m: 0, y: 0, hex: '#F1E7C9', steps: climb('crowdPaper') },
    { name: 'signBoard', c: 0, m: 0, y: 0, hex: '#F1E7C9', steps: climb('signBoard') },
    { name: 'signStripe', c: 0, m: 0, y: 0, k: true, hex: '#14100A' },
    { name: 'signChevron', c: 0, m: 3, y: 0, hex: '#DF006D', steps: climb('signChevron') },
    { name: 'signYellow', c: 0, m: 0, y: 3, hex: '#F1DB00', steps: climb('signYellow') },
  ],
  {
    terrainLit: 'sandLit',
    terrainMid: 'sandMid',
    terrainShadow: 'sandShadow',
    terrainDeep: 'sandDeep',
    sandLit: 'sandLit',
    sandMid: 'sandMid',
    sandShadow: 'sandShadow',
    sandDeep: 'sandDeep',
    sandDrift: 'sandDrift',
    dirtLit: 'dirtLit',
    dirtMid: 'dirtMid',
    dirtShadow: 'dirtShadow',
    dirtDeep: 'dirtDeep',
    rockLit: 'rockLit',
    rockMid: 'rockMid',
    rockShadow: 'rockShadow',
    rockDeep: 'rockDeep',
    sandstoneLit: 'sandstoneLit',
    sandstoneMid: 'sandstoneMid',
    cactusLit: 'cactusLit',
    cactusMid: 'cactusMid',
    cactusShadow: 'cactusShadow',
    cactusDeep: 'cactusDeep',
    scrubLit: 'scrubLit',
    scrubMid: 'scrubMid',
    scrubShadow: 'scrubShadow',
    scrubDeep: 'scrubDeep',
    road: 'road',
    rut: 'rut',
    shoulder: 'shoulder',
    chequerDark: 'chequerDark',
    chequerLight: 'chequerLight',
    timber: 'timber',
    timberLight: 'timberLight',
    skyTop: 'skyTop',
    skyLow: 'skyLow',
    paper: 'paper',
    carBody: 'carBody',
    carStripe: 'carStripe',
    carAccent: 'carAccent',
    carGlass: 'carGlass',
    carTyre: 'carTyre',
    carShadow: 'carShadow',
    ghost: 'ghost',
    dust: 'dust',
    dustFade: 'dustFade',
    skid: 'skid',
    crowdRed: 'crowdRed',
    crowdYellow: 'crowdYellow',
    crowdBlue: 'crowdBlue',
    crowdPaper: 'crowdPaper',
    signBoard: 'signBoard',
    signStripe: 'signStripe',
    signChevron: 'signChevron',
    signYellow: 'signYellow',
    flower: 'signYellow',
  },
);

const recipe = (role: PrintRoleName): number => roleRecipe(PRINT, role);

const noise = createNoise2D(SEED);
const roadDistance = createRoadDistance(controlPoints);

/**
 * Dune-building wind, straight down +X. That is across the camera's view axis, so
 * every ridge shows a broad sunlit windward slope and a steep lee face that points
 * away from the sun and toward the camera.
 */
const WIND = { x: 1, z: 0 };

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(a: number, b: number, v: number): number {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
}

/**
 * One crescent dune centre every ~60 m along the crest. The horns trail downwind at
 * both ends of each cell and the cell fades out there, so ridges break into discrete
 * barchans instead of running as endless parallel ridges.
 */
const CELL = 52;
/** Metres of ground per dune section along the wind; ~28 m puts several crests in one screen. */
const DUNE_SPAN = 28;

/** The meander has a ~250 m wavelength; a 16 m lattice is indistinguishable and cheap. */
const meanderField = createLatticeField(16, (x, z) => {
  const across = -x * WIND.z + z * WIND.x;
  const along = x * WIND.x + z * WIND.z;
  return fbm(noise, across * 0.004, along * 0.002, 2) * 9;
});

function dunePhase(x: number, z: number): { t: number; taper: number } {
  const along = x * WIND.x + z * WIND.z;
  const across = -x * WIND.z + z * WIND.x;
  const raw = across / CELL;
  const cell = Math.floor(raw);
  const v = (raw - cell - 0.5) * 2;
  // v² is continuous across cell edges, so the crest line never tears.
  const horn = v * v * 18;
  const meander = meanderField(x, z);
  const phase = (along - horn + meander) / DUNE_SPAN;
  return { t: phase - Math.floor(phase), taper: smoothstep(1, 0.42, Math.abs(v)) };
}

/** Asymmetric dune section: long windward rise, sharp crest, fast lee drop. */
function duneProfile(t: number): number {
  const crest = 0.7;
  if (t < crest) {
    const u = t / crest;
    return u * u * (0.4 + 0.6 * u);
  }
  const u = (t - crest) / (1 - crest);
  return Math.pow(1 - u, 1.2);
}

function dunesAt(x: number, z: number): number {
  const { t, taper } = dunePhase(x, z);
  const relief = 0.3 + 0.7 * taper;
  const amplitude = (11.2 + 4.2 * (0.5 + 0.5 * fbm(noise, x * 0.0032, z * 0.0032, 2))) * relief;
  const primary = (duneProfile(t) - 0.42) * amplitude;
  // A second, cross-wound ridge field: smaller dunes riding over the big ones.
  // Crests run across the camera axis: a ridge parallel to the view direction draws a
  // dead-straight vertical seam across the frame.
  const cross = Math.sin((x * 0.35 + z * 0.82) * 0.285 + fbm(noise, x * 0.02, z * 0.02, 2) * 2.4) * 1.9;
  const detail = fbm(noise, x * 0.045, z * 0.045, 2) * 0.8;
  return primary + cross + detail;
};

/** IDW road-elevation cache; the control-point loop is O(n) and used to run per vertex. */
const IDW_CELL = 16;
const idwNodes = new Map<number, number>();

function idwNode(gx: number, gz: number): number {
  const key = (gx + 1024) * 2048 + (gz + 1024);
  const cached = idwNodes.get(key);
  if (cached !== undefined) return cached;
  const x = gx * IDW_CELL;
  const z = gz * IDW_CELL;
  let weight = 0;
  let sum = 0;
  for (const p of controlPoints) {
    const dx = x - p.x;
    const dz = z - p.z;
    const w = 1 / (dx * dx + dz * dz + 1400);
    weight += w;
    sum += w * p.y;
  }
  const height = sum / weight;
  idwNodes.set(key, height);
  return height;
}

function roadElevation(x: number, z: number): number {
  const gx = Math.floor(x / IDW_CELL);
  const gz = Math.floor(z / IDW_CELL);
  const fx = x / IDW_CELL - gx;
  const fz = z / IDW_CELL - gz;
  const h00 = idwNode(gx, gz);
  const h10 = idwNode(gx + 1, gz);
  const h01 = idwNode(gx, gz + 1);
  const h11 = idwNode(gx + 1, gz + 1);
  return h00 * (1 - fx) * (1 - fz) + h10 * fx * (1 - fz) + h01 * (1 - fx) * fz + h11 * fx * fz;
}

function rawBaseHeight(x: number, z: number): number {
  const road = roadElevation(x, z);
  // Dunes ramp up over the first ~24 m off the road so the carved road still reads
  // as a graded cut through the sand.
  const away = smoothstep(5, 24, roadDistance(x, z));
  return road + dunesAt(x, z) * away;
}

/** Dune detail stops at ~11 m, well above the 4 m lattice used by the terrain LOD. */
const baseField = createLatticeField(4, rawBaseHeight);
const baseHeight = (x: number, z: number): number => baseField(x, z);

/** Sand patchiness is a 140 m field and gravel a 100 m one; both are safe on a lattice. */
const gravelField = createLatticeField(12, (x, z) => fbm(noise, x * 0.01, z * 0.01, 2));
const driftField = createLatticeField(6, (x, z) => fbm(noise, x * 0.035 + 41.2, z * 0.035 - 17.9, 2));

/**
 * Terrain writes a family base only. Bright sand and warm amber sand alternate at
 * a dune-scale patch field so neither covers the whole frame; hardpan, verge and
 * steep rock break it up. The material's shade ladder supplies the plum shadow,
 * which keeps broad slopes in the warm lit/mid slots.
 */
function shade(input: TerrainShadeInput, out: TerrainShade): TerrainShade {
  const verge = 1 - clamp01((input.roadEdgeDist - 0.4) / 2.8);
  if (verge > 0.55) {
    out.recipe = recipe('dirtLit');
    out.bias = 0;
    return out;
  }

  if (input.slope > 0.58) {
    out.recipe = recipe('rockLit');
    out.bias = 0;
    return out;
  }

  if (gravelField(input.x, input.z) > 0.42) {
    out.recipe = recipe('dirtLit');
    out.bias = 0;
    return out;
  }

  const { t, taper } = dunePhase(input.x, input.z);
  const rim = smoothstep(0.6, 0.68, t) * (1 - smoothstep(0.7, 0.8, t));
  if (rim > 0.4 && taper > 0.4) {
    out.recipe = recipe('sandLit');
  } else {
    // Drift patches hold solid Y through the turn, so the Y50 turn recipe cannot
    // take over a dune field that mostly faces away from the sun.
    out.recipe = driftField(input.x, input.z) > 0.05 ? recipe('sandDrift') : recipe('sandMid');
  }
  out.bias = 0;
  return out;
}

const palette: DesertPalette = {
  cactus: recipe('cactusLit'),
  cactusDark: recipe('cactusMid'),
  cactusLight: recipe('scrubLit'),
  flower: recipe('flower'),
  shrub: recipe('scrubMid'),
  shrubDry: recipe('scrubLit'),
  rock: recipe('rockLit'),
  rockDark: recipe('rockMid'),
  sandstone: recipe('sandstoneMid'),
  sandstoneLight: recipe('sandstoneLit'),
};

const furniture: FurniturePalette = {
  board: recipe('signBoard'),
  chevron: recipe('signChevron'),
  post: recipe('rockDeep'),
  tape: recipe('signBoard'),
  tyre: recipe('carTyre'),
  tyreMark: recipe('signBoard'),
  jumpBoard: recipe('signYellow'),
  jumpStripe: recipe('signStripe'),
  jackets: [recipe('crowdRed'), recipe('crowdYellow'), recipe('crowdBlue'), recipe('crowdPaper')],
  skin: recipe('dirtLit'),
  trousers: recipe('rockDeep'),
};

function clampArea(bounds: { minX: number; maxX: number; minZ: number; maxZ: number }, pad: number): ScatterArea {
  const area = padBounds(bounds, pad);
  return {
    minX: Math.max(-330, area.minX),
    maxX: Math.min(330, area.maxX),
    minZ: Math.max(-330, area.minZ),
    maxZ: Math.min(330, area.maxZ),
  };
}

function buildProps(ctx: BiomePropContext): THREE.Object3D {
  const group = new THREE.Group();
  group.name = 'desert-props';
  const rng = ctx.rng;
  const area = clampArea(ctx.bounds, 24);
  const heightAt = ctx.heightAt;
  const colliders = colliderSink(ctx);

  const solid = (x: number, z: number, y: number, r: number, height: number): ColliderSpec => ({
    x,
    z,
    r,
    kind: 'solid',
    y,
    height,
  });
  const smash = (x: number, z: number, y: number, r: number): ColliderSpec => ({
    x,
    z,
    r,
    kind: 'smash',
    y,
    height: 1,
  });

  const tallMat = toonMaterial({ vertexColors: true, occluder: { bias: 1 } });
  const smallMat = toonMaterial({ vertexColors: true });

  const saguaros = scatterPoints(ctx.track, {
    rng,
    area,
    cell: 15,
    clearance: 7,
    footprint: 1.5,
    maxEdgeDist: 150,
    density: 0.62,
  });
  const saguaroMatrices: THREE.Matrix4[] = [];
  const saguaroColors: THREE.Color[] = [];
  const saguaroSpecs: (ColliderSpec | null)[] = [];
  const saguaroFarMatrices: THREE.Matrix4[] = [];
  const saguaroFarColors: THREE.Color[] = [];
  const barrelMatrices: THREE.Matrix4[] = [];
  const barrelColors: THREE.Color[] = [];
  const barrelSpecs: (ColliderSpec | null)[] = [];
  for (const point of saguaros) {
    const y = heightAt(point.x, point.z) - 0.15;
    const scale = 0.8 + rng() * 0.45;
    if (point.edgeDist > NEAR_EDGE) {
      saguaroFarMatrices.push(propMatrix(point.x, y, point.z, rng() * 6.28, scale, scale * (0.9 + rng() * 0.3)));
      saguaroFarColors.push(tint(rng, 0xffffff, 0.14));
      continue;
    }
    if (rng() < 0.28) {
      barrelMatrices.push(propMatrix(point.x, y, point.z, rng() * 6.28, scale));
      barrelColors.push(tint(rng, 0xffffff, 0.12));
      barrelSpecs.push(solid(point.x, point.z, y, 0.55 * scale, 1));
    } else {
      saguaroMatrices.push(propMatrix(point.x, y, point.z, rng() * 6.28, scale, scale * (0.9 + rng() * 0.3)));
      saguaroColors.push(tint(rng, 0xffffff, 0.14));
      saguaroSpecs.push(solid(point.x, point.z, y, 0.55 * scale, 3));
    }
  }
  if (saguaroMatrices.length) {
    const geometry = saguaroGeometry(palette, rng);
    // A 7 m saguaro prints over 14 m of ground behind it; keep the road deck out of that
    // band and take its collider with it.
    clearSightLines(
      ctx.track,
      saguaroMatrices,
      saguaroSpecs,
      heightAt,
      propHeight(geometry),
      bodyRadius(geometry, Infinity),
      130,
      {
        colors: saguaroColors,
        farEdge: NEAR_EDGE,
        far: { matrices: saguaroFarMatrices, colors: saguaroFarColors },
      },
    );
    group.add(
      createColliderInstances(colliders, geometry, tallMat, saguaroMatrices, saguaroSpecs, 72, {
        colors: saguaroColors,
        castShadow: true,
        label: 'saguaro',
      }),
    );
  }
  // Background cacti are silhouette only: one 22-tri shape, no shadow, no discard.
  if (saguaroFarMatrices.length) {
    group.add(
      createChunkedInstances(saguaroFarGeometry(palette, rng), smallMat, saguaroFarMatrices, {
        tile: FAR_TILE,
        colors: saguaroFarColors,
        label: 'saguaro-far',
      }),
    );
  }
  if (barrelMatrices.length) {
    group.add(
      createColliderInstances(colliders, barrelCactusGeometry(palette, rng), smallMat, barrelMatrices, barrelSpecs, 72, {
        colors: barrelColors,
        castShadow: true,
        label: 'barrel',
      }),
    );
  }

  const shrubs = scatterPoints(ctx.track, {
    rng,
    area,
    cell: 4.6,
    clearance: 3.6,
    footprint: 0.8,
    maxEdgeDist: 90,
    density: 0.85,
  });
  const shrubMatrices: THREE.Matrix4[] = [];
  const shrubColors: THREE.Color[] = [];
  const shrubSpecs: (ColliderSpec | null)[] = [];
  for (const point of shrubs) {
    const scale = 0.7 + rng() * 0.9;
    const y = heightAt(point.x, point.z) - 0.05;
    shrubMatrices.push(propMatrix(point.x, y, point.z, rng() * 6.28, scale));
    shrubColors.push(tint(rng, 0xffffff, 0.16));
    shrubSpecs.push(point.edgeDist > NEAR_EDGE ? null : smash(point.x, point.z, y, 0.6 * scale));
  }
  if (shrubMatrices.length) {
    group.add(
      createColliderInstances(colliders, dryShrubGeometry(palette, rng), smallMat, shrubMatrices, shrubSpecs, 48, {
        colors: shrubColors,
        label: 'shrub',
      }),
    );
  }

  const pebbles = scatterPoints(ctx.track, {
    rng,
    area,
    cell: 6,
    clearance: 3.2,
    footprint: 1.7,
    maxEdgeDist: 70,
    density: 0.62,
  });
  const pebbleMatrices: THREE.Matrix4[] = [];
  const pebbleColors: THREE.Color[] = [];
  const pebbleFarMatrices: THREE.Matrix4[] = [];
  const pebbleFarColors: THREE.Color[] = [];
  for (const point of pebbles) {
    const scale = 0.8 + rng() * 1.1;
    const target = point.edgeDist > NEAR_EDGE ? pebbleFarMatrices : pebbleMatrices;
    target.push(propMatrix(point.x, heightAt(point.x, point.z) - 0.06, point.z, rng() * 6.28, scale));
    (point.edgeDist > NEAR_EDGE ? pebbleFarColors : pebbleColors).push(tint(rng, 0xffffff, 0.14));
  }
  if (pebbleMatrices.length) {
    group.add(
      createChunkedInstances(pebbleGeometry(palette, rng), smallMat, pebbleMatrices, 96, {
        colors: pebbleColors,
        label: 'pebble',
      }),
    );
  }
  if (pebbleFarMatrices.length) {
    group.add(
      createChunkedInstances(pebbleFarGeometry(palette, rng), smallMat, pebbleFarMatrices, {
        tile: FAR_TILE,
        colors: pebbleFarColors,
        label: 'pebble-far',
      }),
    );
  }

  const rocks = scatterPoints(ctx.track, {
    rng,
    area,
    cell: 12,
    clearance: 6,
    footprint: 3.8,
    maxEdgeDist: 130,
    density: 0.55,
  });
  const rockMatrices: THREE.Matrix4[] = [];
  const rockColors: THREE.Color[] = [];
  const rockSpecs: (ColliderSpec | null)[] = [];
  const rockFarMatrices: THREE.Matrix4[] = [];
  const rockFarColors: THREE.Color[] = [];
  for (const point of rocks) {
    const scale = 0.6 + rng() * 1.1;
    const far = point.edgeDist > NEAR_EDGE;
    const y = heightAt(point.x, point.z) - 0.2;
    const target = far ? rockFarMatrices : rockMatrices;
    target.push(propMatrix(point.x, y, point.z, rng() * 6.28, scale, scale * (0.7 + rng() * 0.5)));
    (far ? rockFarColors : rockColors).push(tint(rng, 0xffffff, 0.12));
    if (!far) rockSpecs.push(solid(point.x, point.z, y, 1.3 * scale, 1));
  }
  if (rockMatrices.length) {
    group.add(
      createColliderInstances(colliders, desertRockGeometry(palette, rng), tallMat, rockMatrices, rockSpecs, 96, {
        colors: rockColors,
        castShadow: true,
        label: 'rock',
      }),
    );
  }
  if (rockFarMatrices.length) {
    group.add(
      createChunkedInstances(desertRockFarGeometry(palette, rng), smallMat, rockFarMatrices, {
        tile: FAR_TILE,
        colors: rockFarColors,
        label: 'rock-far',
      }),
    );
  }

  // Sandstone formations sit on the camera side (+X/+Z) so they can hide the car. Their
  // own body radius comes from the built geometry, so a stack is placed by where its
  // rock actually ends up rather than by where its origin is.
  const stackVariants = [formationGeometry(palette, rng, false), formationGeometry(palette, rng, false)];
  const archVariants = [formationGeometry(palette, rng, true), formationGeometry(palette, rng, true)];
  // Both variants share the placement pass, so reserve the widest body of either.
  const stackFootprint = Math.max(
    ...stackVariants.map((g) => bodyRadius(g)),
    ...archVariants.map((g) => bodyRadius(g)),
  );
  const formationMatrices: THREE.Matrix4[] = [];
  const formationColors: THREE.Color[] = [];
  const formationSpecs: (ColliderSpec | null)[] = [];
  const archMatrices: THREE.Matrix4[] = [];
  const archColors: THREE.Color[] = [];
  const archSpecs: (ColliderSpec | null)[] = [];
  const length = ctx.track.length;
  let nextFormation = 0;
  for (let s = 0; s < length; s += 7) {
    if (s < nextFormation) continue;
    nextFormation = s + 34 + rng() * 40;
    const sample = ctx.track.sample(s);
    if (Math.abs(sample.curvature) > 1 / 26) continue;
    const side = sample.right.x + sample.right.z >= 0 ? 1 : -1;
    const scale = 0.85 + rng() * 0.6;
    const lateral = side * vergeOffset(sample.width, stackFootprint * scale + 0.6, 2 + rng() * 18);
    const x = sample.pos.x + sample.right.x * lateral;
    const z = sample.pos.z + sample.right.z * lateral;
    if (Math.abs(x) > 300 || Math.abs(z) > 300) continue;
    // A stack placed on the outside of a hairpin can reach across to the other leg.
    // Distance is 1-Lipschitz, so clearing the body radius at the origin clears the
    // whole body; otherwise this spot is not usable.
    const clearance = ctx.track.nearest(x, z);
    if (clearance.dist - clearance.width / 2 < stackFootprint * scale + 1.5) continue;
    // Long axis along the road: the arch variant reaches its far pier along local +X,
    // so any other yaw lets the pier swing toward the carriageway.
    const yaw = Math.atan2(-sample.tangent.z, sample.tangent.x);
    const y = heightAt(x, z) - 0.2;
    const matrix = propMatrix(x, y, z, yaw, scale, scale * (0.9 + rng() * 0.4));
    const spec = solid(x, z, y, 0.85 * stackFootprint * scale, 3);
    if (rng() < 0.35) {
      archMatrices.push(matrix);
      archColors.push(tint(rng, 0xffffff, 0.08));
      archSpecs.push(spec);
    } else {
      formationMatrices.push(matrix);
      formationColors.push(tint(rng, 0xffffff, 0.08));
      formationSpecs.push(spec);
    }
  }

  const addFormations = (
    variants: THREE.BufferGeometry[],
    matrices: THREE.Matrix4[],
    colors: THREE.Color[],
    specs: (ColliderSpec | null)[],
    arch: boolean,
  ): void => {
    if (!matrices.length) return;
    const parts = variants.map(() => ({
      matrices: [] as THREE.Matrix4[],
      colors: [] as THREE.Color[],
      specs: [] as (ColliderSpec | null)[],
    }));
    matrices.forEach((matrix, i) => {
      parts[i % 2]!.matrices.push(matrix);
      parts[i % 2]!.colors.push(colors[i]!);
      parts[i % 2]!.specs.push(specs[i] ?? null);
    });
    parts.forEach((part, i) => {
      if (!part.matrices.length) return;
      // A 12 m stack prints over 24 m of ground behind it: keep the road deck out of that
      // band, and keep each stack's collider with the rock.
      clearSightLines(
        ctx.track,
        part.matrices,
        part.specs,
        ctx.heightAt,
        propHeight(variants[i]!),
        bodyRadius(variants[i]!, Infinity),
        130,
        { colors: part.colors, sink: 0.2 },
      );
      // A stack pushed out of the near band keeps its rock but is background scenery:
      // no shadow, no occluder cut-out and no collider, like the far variants.
      const near = {
        matrices: [] as THREE.Matrix4[],
        colors: [] as THREE.Color[],
        specs: [] as (ColliderSpec | null)[],
      };
      const back = { matrices: [] as THREE.Matrix4[], colors: [] as THREE.Color[] };
      part.matrices.forEach((matrix, k) => {
        const q = ctx.track.nearest(matrix.elements[12]!, matrix.elements[14]!);
        if (q.dist - q.width / 2 > NEAR_EDGE) {
          back.matrices.push(matrix);
          back.colors.push(part.colors[k]!);
        } else {
          near.matrices.push(matrix);
          near.colors.push(part.colors[k]!);
          near.specs.push(part.specs[k] ?? null);
        }
      });
      const label = arch ? `arch-${i}` : `formation-${i}`;
      if (near.matrices.length) {
        group.add(
          createColliderInstances(colliders, variants[i]!, tallMat, near.matrices, near.specs, 96, {
            colors: near.colors,
            castShadow: true,
            label,
          }),
        );
      }
      if (back.matrices.length) {
        group.add(
          createChunkedInstances(variants[i]!, smallMat, back.matrices, {
            tile: FAR_TILE,
            colors: back.colors,
            label: `${label}-bg`,
          }),
        );
      }
    });
  };
  addFormations(stackVariants, formationMatrices, formationColors, formationSpecs, false);
  addFormations(archVariants, archMatrices, archColors, archSpecs, true);

  // Tall stacks right at the camera-side verge: these are what regularly cross in
  // front of the car on the road and exercise the dither cut-out.
  const vergeMatrices: THREE.Matrix4[] = [];
  const vergeColors: THREE.Color[] = [];
  const vergeSpecs: (ColliderSpec | null)[] = [];
  let nextVerge = 30;
  for (let s = 0; s < length; s += 5) {
    if (s < nextVerge) continue;
    nextVerge = s + 36 + rng() * 30;
    const sample = ctx.track.sample(s);
    const side = sample.right.x + sample.right.z >= 0 ? 1 : -1;
    const scale = 1.15 + rng() * 0.55;
    const lateral = side * vergeOffset(sample.width, stackFootprint * scale + 0.4, rng() * 1.6);
    const x = sample.pos.x + sample.right.x * lateral;
    const z = sample.pos.z + sample.right.z * lateral;
    if (Math.abs(x) > 300 || Math.abs(z) > 300) continue;
    const clearance = ctx.track.nearest(x, z);
    if (clearance.dist - clearance.width / 2 < stackFootprint * scale + 1.5) continue;
    const yaw = Math.atan2(-sample.tangent.z, sample.tangent.x);
    const y = ctx.heightAt(x, z) - 0.2;
    vergeMatrices.push(propMatrix(x, y, z, yaw, scale, scale * (0.95 + rng() * 0.35)));
    vergeColors.push(tint(rng, 0xffffff, 0.08));
    vergeSpecs.push(solid(x, z, y, 0.85 * stackFootprint * scale, 3));
  }
  addFormations(stackVariants, vergeMatrices, vergeColors, vergeSpecs, false);

  // Three arches span the road; leg centres sit ~3 m outside the road edge and the
  // lintel clears the deck by ~7 m.
  for (const fraction of [0.16, 0.47, 0.78]) {
    const sample = ctx.track.sample(length * fraction);
    const span = sample.width + 8.8;
    const mesh = new THREE.Mesh(roadArchGeometry(palette, rng, span, 5.2), tallMat);
    mesh.name = 'road-arch';
    const baseY = ctx.heightAt(sample.pos.x, sample.pos.z) + 0.1;
    mesh.position.set(sample.pos.x, baseY, sample.pos.z);
    mesh.rotation.y = Math.atan2(-sample.right.z, sample.right.x);
    mesh.castShadow = true;
    group.add(mesh);
    if (colliders) {
      for (const side of [-1, 1]) {
        const px = sample.pos.x + (sample.right.x * side * span) / 2;
        const pz = sample.pos.z + (sample.right.z * side * span) / 2;
        // The widest pier base is 1.5 × the 1.6 m max leg radius; 2.0 keeps the collider
        // inside the visible rock and still more than a shoulder clear of the road edge.
        colliders.add(solid(px, pz, baseY, 2.0, 6));
      }
    }
  }

  const boardMatrices: THREE.Matrix4[] = [];
  const boardSpecs: (ColliderSpec | null)[] = [];
  let nextBoard = 0;
  for (let s = 0; s < length; s += 3) {
    const sample = ctx.track.sample(s);
    if (Math.abs(sample.curvature) < 1 / 30) continue;
    if (s < nextBoard) continue;
    nextBoard = s + 7.5;
    const side = Math.sign(sample.curvature) || 1;
    const lateral = side * vergeOffset(sample.width, 0.85);
    const x = sample.pos.x + sample.right.x * lateral;
    const z = sample.pos.z + sample.right.z * lateral;
    const yaw = Math.atan2(-sample.tangent.x, -sample.tangent.z);
    const y = ctx.heightAt(x, z) - 0.06;
    boardMatrices.push(propMatrix(x, y, z, yaw, 1));
    boardSpecs.push(smash(x, z, y, 0.9));
  }
  if (boardMatrices.length) {
    group.add(
      createColliderInstances(colliders, chevronGeometry(furniture, 5), smallMat, boardMatrices, boardSpecs, 64, {
        castShadow: true,
        label: 'chevron',
      }),
    );
  }

  // Tyres mark the two tightest hairpins so the corners read before the apex. The
  // second is the strongest *local* maximum at least 100 m away, not half a lap later
  // (the track has long sweepers there, not a hairpin).
  const tyreMatrices: THREE.Matrix4[] = [];
  const tyreSpecs: (ColliderSpec | null)[] = [];
  let tightest = 0;
  let tightestCurve = 0;
  for (let s = 0; s < length; s += 4) {
    const k = Math.abs(ctx.track.sample(s).curvature);
    if (k > tightestCurve) {
      tightestCurve = k;
      tightest = s;
    }
  }
  const lapGap = (s: number): number => Math.min(Math.abs(s - tightest), length - Math.abs(s - tightest));
  let second = -1;
  let secondCurve = 0;
  for (let s = 0; s < length; s += 4) {
    if (lapGap(s) < 100) continue;
    const k = Math.abs(ctx.track.sample(s).curvature);
    if (k < secondCurve || k < 1 / 45) continue;
    const before = Math.abs(ctx.track.sample(s - 4).curvature);
    const after = Math.abs(ctx.track.sample(s + 4).curvature);
    if (k >= before && k >= after) {
      second = s;
      secondCurve = k;
    }
  }
  const tyreCentres = second >= 0 ? [tightest, second] : [tightest];
  for (const centre of tyreCentres) {
    for (let i = 0; i < 4; i++) {
      const sample = ctx.track.sample(centre + (i - 1.5) * 6);
      const side = Math.sign(sample.curvature) || 1;
      const lateral = side * vergeOffset(sample.width, 0.55);
      const x = sample.pos.x + sample.right.x * lateral;
      const z = sample.pos.z + sample.right.z * lateral;
      const y = ctx.heightAt(x, z) - 0.05;
      tyreMatrices.push(propMatrix(x, y, z, rng() * 6.28, 1));
      tyreSpecs.push(smash(x, z, y, 0.55));
    }
  }
  group.add(
    createColliderInstances(colliders, tyreStackGeometry(furniture, 3), smallMat, tyreMatrices, tyreSpecs, 64, {
      castShadow: true,
      label: 'tyres',
    }),
  );

  // Weathered timber markers on the approach to each corner.
  const bleachedMatrices: THREE.Matrix4[] = [];
  const bleachedColors: THREE.Color[] = [];
  const bleachedSpecs: (ColliderSpec | null)[] = [];
  let nextBleached = 0;
  for (let s = 0; s < length; s += 4) {
    const sample = ctx.track.sample(s);
    if (Math.abs(sample.curvature) < 1 / 45) continue;
    if (s < nextBleached) continue;
    nextBleached = s + 11 + rng() * 18;
    const side = sample.right.x + sample.right.z >= 0 ? 1 : -1;
    const lateral = side * vergeOffset(sample.width, 0.25, rng() * 1.5);
    const x = sample.pos.x + sample.right.x * lateral;
    const z = sample.pos.z + sample.right.z * lateral;
    const y = ctx.heightAt(x, z) - 0.05;
    bleachedMatrices.push(propMatrix(x, y, z, rng() * 6.28, 1));
    bleachedColors.push(tint(rng, 0xffffff, 0.1));
    bleachedSpecs.push(smash(x, z, y, 0.2));
  }
  if (bleachedMatrices.length) {
    group.add(
      createColliderInstances(
        colliders,
        bleachedPostGeometry(furniture, rng),
        smallMat,
        bleachedMatrices,
        bleachedSpecs,
        64,
        {
          colors: bleachedColors,
          label: 'bleached-post',
        },
      ),
    );
  }

  const fenceMatrices: THREE.Matrix4[] = [];
  const fenceSpecs: (ColliderSpec | null)[] = [];
  for (const [start, count] of [[length * 0.05, 14], [length * 0.63, 12]] as const) {
    for (let i = 0; i < count; i++) {
      const sample = ctx.track.sample(start + i * 7.5);
      const lateral = sample.width / 2 + 2.1;
      const x = sample.pos.x + sample.right.x * lateral;
      const z = sample.pos.z + sample.right.z * lateral;
      const y = ctx.heightAt(x, z) - 0.04;
      fenceMatrices.push(propMatrix(x, y, z, Math.atan2(sample.tangent.x, sample.tangent.z), 1));
      fenceSpecs.push(smash(x, z, y, 0.2));
    }
  }
  group.add(
    createColliderInstances(colliders, fencePostGeometry(furniture), smallMat, fenceMatrices, fenceSpecs, 64, {
      label: 'fence',
    }),
  );

  const spectatorGeometryList = [0, 1, 2, 3].map((v) => spectatorGeometry(furniture, rng, v));
  const crowdByVariant: THREE.Matrix4[][] = [[], [], [], []];
  for (const centre of [length * 0.29, length * 0.7, length * 0.93]) {
    const sample = ctx.track.sample(centre);
    const side = Math.abs(sample.curvature) > 0.002 ? Math.sign(sample.curvature) : 1;
    for (let offset = -14; offset <= 14; offset += 3.5) {
      const frame = ctx.track.sample(centre + offset);
      const people = 2 + Math.floor(rng() * 3);
      for (let p = 0; p < people; p++) {
        const back = side * (frame.width / 2 + 3.4 + rng() * 3.6);
        const px = frame.pos.x + frame.right.x * back + frame.tangent.x * (rng() - 0.5) * 4;
        const pz = frame.pos.z + frame.right.z * back + frame.tangent.z * (rng() - 0.5) * 4;
        const facing = Math.atan2(-side * frame.right.x, -side * frame.right.z);
        crowdByVariant[p % 4]!.push(propMatrix(px, ctx.heightAt(px, pz) - 0.02, pz, facing, 0.95 + rng() * 0.15));
      }
    }
  }
  crowdByVariant.forEach((matrices, variant) => {
    if (!matrices.length) return;
    group.add(
      createChunkedInstances(spectatorGeometryList[variant]!, smallMat, matrices, 96, {
        castShadow: true,
        label: `crowd-${variant}`,
      }),
    );
  });

  group.add(buildJumpFurniture(ctx, jumpSpec, controlPoints, furniture, rng, smallMat));
  return group;
}

export const desert: Biome = {
  id: 'desert',
  name: 'Desert Dunes',
  track,
  parSeconds: 75.62,
  seed: SEED,
  sky: { top: 0x86b1d6, bottom: 0xf2d5ac },
  fog: { color: 0xe4c9a3, near: 55, far: 170 },
  sun: { direction: [-0.5, 0.7, 0.52], color: 0xfff0cb, intensity: 1.55 },
  hemi: { sky: 0xffe2b4, ground: 0x9c6a44, intensity: 0.6 },
  terrain: { baseHeight, shade },
  print: PRINT,
  buildProps,
};
