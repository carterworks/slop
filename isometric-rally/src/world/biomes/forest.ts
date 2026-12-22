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
import { bushGeometry, fernGeometry, forestTreeDecorGeometries, pineFarGeometries, pineGeometries, type PinePalette } from '../props/trees';
import {
  chevronGeometry,
  spectatorGeometry,
  tapeGeometry,
  tapePostGeometry,
  type FurniturePalette,
} from '../props/rallyFurniture';
import { bodyRadius, propHeight, tint } from '../props/kit';
import { buildJumpFurniture } from '../props/jumpKit';

const SEED = 0x5eed17;

const controlPoints: TrackControlPoint[] = [
  { x: -224.1, z: -159.8, y: 10.51 },
  { x: -208.9, z: -178.9, y: 12.78 },
  { x: -193.6, z: -198.0, y: 14.08 },
  { x: -158.4, z: -218.1, y: 14.40 },
  { x: -126.8, z: -222.5, y: 12.95 },
  { x: -95.3, z: -227.0, y: 11.93 },
  { x: -56.3, z: -232.1, y: 11.17 },
  { x: -28.1, z: -232.5, y: 11.87 },
  { x: -0.0, z: -233.0, y: 9.07 },
  { x: 28.1, z: -233.5, y: 8.91 },
  { x: 63.7, z: -233.6, y: 10.56 },
  { x: 93.8, z: -230.3, y: 11.17 },
  { x: 123.9, z: -227.0, y: 12.06 },
  { x: 154.0, z: -223.7, y: 11.93 },
  { x: 180.3, z: -209.7, y: 11.57 },
  { x: 198.6, z: -187.9, y: 9.59 },
  { x: 224.4, z: -152.3, y: 8.40, jump: true },
  { x: 234.3, z: -120.5, y: 4.47 },
  { x: 244.2, z: -88.8, y: 2.63 },
  { x: 239.3, z: -53.5, y: 2.00 },
  { x: 219.0, z: -22.0, y: 2.85 },
  { x: 218.6, z: 12.2, y: 3.98 },
  { x: 236.7, z: 41.6, y: 3.88 },
  { x: 238.8, z: 79.6, y: 1.83 },
  { x: 227.7, z: 103.0, y: -1.15 },
  { x: 212.5, z: 133.2, y: -3.96 },
  { x: 197.2, z: 153.3, y: -6.32 },
  { x: 181.8, z: 173.3, y: -7.87 },
  { x: 150.8, z: 188.2, y: -8.71 },
  { x: 120.6, z: 171.6, y: -8.91 },
  { x: 104.3, z: 147.5, y: -8.80 },
  { x: 88.0, z: 123.4, y: -8.93 },
  { x: 71.6, z: 99.3, y: -9.76 },
  { x: 55.3, z: 75.2, y: -12.39, width: 7.2 },
  { x: 21.2, z: 101.3, y: -14.56, width: 7.5 },
  { x: 6.7, z: 126.6, y: -16.80 },
  { x: -7.9, z: 151.9, y: -17.32 },
  { x: -22.5, z: 177.2, y: -20.00 },
  { x: -37.1, z: 202.6, y: -20.87 },
  { x: -62.6, z: 207.3, y: -20.70, width: 7.6 },
  { x: -88.0, z: 212.1, y: -19.44 },
  { x: -125.9, z: 224.9, y: -16.52, width: 7.6 },
  { x: -154.1, z: 225.0, y: -13.39 },
  { x: -174.5, z: 209.3, y: -11.59 },
  { x: -194.9, z: 193.7, y: -10.68 },
  { x: -207.3, z: 172.4, y: -10.70 },
  { x: -219.8, z: 151.1, y: -11.34 },
  { x: -225.5, z: 121.8, y: -11.64 },
  { x: -211.7, z: 95.4, y: -10.38 },
  { x: -191.5, z: 76.6, y: -8.50 },
  { x: -171.2, z: 57.8, y: -4.92, jump: true },
  { x: -151.0, z: 38.9, y: -6.79 },
  { x: -133.4, z: 3.7, y: -3.31, width: 7.2 },
  { x: -160.8, z: -9.0, y: 0.95, width: 7.5 },
  { x: -188.1, z: -21.7, y: 2.72 },
  { x: -215.4, z: -34.5, y: 4.38 },
  { x: -238.5, z: -69.9, y: 6.41 },
  { x: -239.5, z: -114.6, y: 7.23 },
  { x: -235.8, z: -138.6, y: 8.38 },
];

const track: TrackDef = { controlPoints, defaultWidth: 8.8 };

/** Jumps in course order: the control point that crests and what launches the car. */
export const jumpSpec: JumpSpec[] = [
  { point: 7, kind: 'crest' },
  { point: 16, kind: 'kicker' },
  { point: 36, kind: 'crest' },
  { point: 50, kind: 'kicker' },
];
registerJumps(track, jumpSpec);

/**
 * "Plunging Purple Evergreen": chartreuse and olive ground built from Y/YB
 * overprints, solid green canopies, brown trunks and a violet-blue shadow
 * accent in the moss and rock families. Red stays the car's alone.
 */
const PRINT = definePrint(
  '#F1E7C9',
  [
    // Shared road furniture: the deck is the classic Y2R2B3 rosette grey.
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

    // Sky: two B tints and paper, the banded Ditko backdrop.
    { name: 'skyTop', c: 2, m: 0, y: 0, hex: '#A0BFC1' },
    { name: 'skyLow', c: 1, m: 0, y: 0, hex: '#CBD3C5' },
    { name: 'paper', c: 0, m: 0, y: 0, hex: '#F1E7C9', steps: climb('paper') },

    // Grass: chartreuse YB2 in sun, B3Y in turn, olive only on the far side of a
    // slope. Every step is one cyan or magenta level, so no slope jumps to dark.
    {
      name: 'grassLit',
      c: 1,
      m: 0,
      y: 3,
      hex: '#CBC800',
      steps: climb('grassLit', 'grassMid', 'grassShadow', 'grassDeep'),
    },
    {
      name: 'grassMid',
      c: 2,
      m: 0,
      y: 3,
      hex: '#A0B500',
      steps: climb('grassMid', 'grassShadow', 'grassShadow', 'grassDeep'),
    },
    { name: 'grassShadow', c: 2, m: 1, y: 3, hex: '#8E9A00', steps: climb('grassShadow', 'grassShadow', 'grassShadow', 'grassDeep') },
    { name: 'grassDeep', c: 3, m: 1, y: 3, hex: '#007D00', steps: climb('grassDeep') },

    // Moss: sea green in sun, B3Y olive on the turn, a violet shadow side. A
    // cyan-solid turn read as water across whole hillsides, and a three-ink 50%
    // turn as grey, so the broad step stays a warm two-ink green.
    {
      name: 'mossLit',
      c: 2,
      m: 0,
      y: 2,
      hex: '#8DBF8A',
      steps: climb('mossLit', 'mossMid', 'mossShadow', 'mossDeep'),
    },
    {
      name: 'mossMid',
      c: 2,
      m: 0,
      y: 3,
      hex: '#A0B500',
      steps: climb('mossMid', 'mossShadow', 'mossShadow', 'mossDeep'),
    },
    { name: 'mossShadow', c: 2, m: 1, y: 2, hex: '#7F8E86', steps: climb('mossShadow', 'mossShadow', 'mossShadow', 'mossDeep') },
    { name: 'mossDeep', c: 3, m: 2, y: 1, hex: '#3F4C8A', steps: climb('mossDeep') },

    // Dirt verge: ochre, not orange, so red stays the car's alone.
    {
      name: 'dirtLit',
      c: 1,
      m: 1,
      y: 3,
      hex: '#C6B000',
      steps: climb('dirtLit', 'dirtMid', 'dirtShadow', 'dirtDeep'),
    },
    {
      name: 'dirtMid',
      c: 2,
      m: 1,
      y: 3,
      hex: '#A09A00',
      steps: climb('dirtMid', 'dirtShadow', 'dirtShadow', 'dirtDeep'),
    },
    { name: 'dirtShadow', c: 2, m: 2, y: 3, hex: '#A06E00', steps: climb('dirtShadow', 'dirtShadow', 'dirtShadow', 'dirtDeep') },
    { name: 'dirtDeep', c: 3, m: 2, y: 2, hex: '#3F4C5A', steps: climb('dirtDeep') },

    // Rock: warm grey that turns plum in shadow.
    {
      name: 'rockLit',
      c: 1,
      m: 1,
      y: 2,
      hex: '#C0A07A',
      steps: climb('rockLit', 'rockMid', 'rockShadow', 'rockDeep'),
    },
    {
      name: 'rockMid',
      c: 2,
      m: 1,
      y: 2,
      hex: '#A08A6A',
      steps: climb('rockMid', 'rockShadow', 'rockShadow', 'rockDeep'),
    },
    {
      name: 'rockShadow',
      c: 2,
      m: 2,
      y: 2,
      hex: '#8C7A72',
      steps: climb('rockShadow', 'rockShadow', 'rockShadow', 'rockDeep'),
    },
    { name: 'rockDeep', c: 3, m: 2, y: 2, hex: '#5E5650', steps: climb('rockDeep') },

    // Canopy: solid YB green, a cooler teal turn, and a blue-violet shadow side.
    // Magenta stays at 25-50% so a pine never prints as a black cone.
    {
      name: 'foliageLit',
      c: 3,
      m: 0,
      y: 3,
      hex: '#009500',
      steps: climb('foliageLit', 'foliageMid', 'foliageShadow', 'foliageDeep'),
    },
    {
      name: 'foliageMid',
      c: 3,
      m: 0,
      y: 2,
      hex: '#00977A',
      steps: climb('foliageMid', 'foliageShadow', 'foliageShadow', 'foliageDeep'),
    },
    { name: 'foliageShadow', c: 3, m: 1, y: 2, hex: '#007F70', steps: climb('foliageShadow', 'foliageShadow', 'foliageShadow', 'foliageDeep') },
    { name: 'foliageDeep', c: 3, m: 2, y: 2, hex: '#1F5A6B', steps: climb('foliageDeep') },
    { name: 'foliageTip', c: 2, m: 0, y: 3, hex: '#A0B500', steps: climb('foliageTip', 'foliageLit', 'foliageMid', 'foliageShadow') },

    {
      name: 'trunkLit',
      c: 1,
      m: 2,
      y: 2,
      hex: '#C28763',
      steps: climb('trunkLit', 'trunkMid', 'trunkShadow', 'trunkDeep'),
    },
    {
      name: 'trunkMid',
      c: 2,
      m: 2,
      y: 2,
      hex: '#A06E4C',
      steps: climb('trunkMid', 'trunkShadow', 'trunkShadow', 'trunkDeep'),
    },
    {
      name: 'trunkShadow',
      c: 2,
      m: 3,
      y: 2,
      hex: '#8A5A36',
      steps: climb('trunkShadow', 'trunkShadow', 'trunkShadow', 'trunkDeep'),
    },
    { name: 'trunkDeep', c: 3, m: 3, y: 2, hex: '#5E3A24', steps: climb('trunkDeep') },

    // Hero: solid RY red, one C level darker per shadow step, K at the deepest.
    {
      name: 'carBody',
      c: 0,
      m: 3,
      y: 3,
      hex: '#DF0000',
      steps: climb('carBody', 'carBodyMid', 'carBodyShadow', 'carBodyDeep'),
    },
    { name: 'carBodyMid', c: 1, m: 3, y: 3, hex: '#B00000', steps: climb('carBodyMid') },
    { name: 'carBodyShadow', c: 1, m: 3, y: 2, hex: '#8A0000', steps: climb('carBodyShadow') },
    { name: 'carBodyDeep', c: 2, m: 3, y: 2, hex: '#6B0000', steps: climb('carBodyDeep') },
    { name: 'carStripe', c: 0, m: 0, y: 0, hex: '#F7F3E8', steps: climb('carStripe') },
    { name: 'carAccent', c: 3, m: 3, y: 1, hex: '#001A66', steps: climb('carAccent') },
    { name: 'carGlass', c: 3, m: 2, y: 1, hex: '#004060', steps: climb('carGlass') },
    { name: 'carTyre', c: 0, m: 0, y: 0, k: true, hex: '#14161A' },
    { name: 'carShadow', c: 2, m: 3, y: 2, hex: '#6B0000', steps: climb('carShadow') },
    // The PB phantom: the astral form, a flat cyan wash inside the hero keyline.
    // 25% cyan printed within a few levels of paper and read unpainted, so the
    // body is 50%; only a real cast shadow darkens it, and the ghost casts none.
    { name: 'ghost', c: 2, m: 0, y: 0, hex: '#B1C7C3', steps: climb('ghost', 'ghost', 'ghost', 'ghostDeep') },
    { name: 'ghostDeep', c: 3, m: 0, y: 0, hex: '#009DBD', steps: climb('ghostDeep') },

    // Dust fades by stepping down a recipe, never by alpha.
    { name: 'dust', c: 1, m: 0, y: 1, hex: '#CBD3C5', steps: climb('dust') },
    { name: 'dustFade', c: 0, m: 0, y: 1, hex: '#F1E3A9', steps: climb('dustFade') },
    { name: 'skid', c: 0, m: 0, y: 0, k: true, hex: '#14100A' },

    // Crowd and signage: solid primaries, no dots, so they pop off the green.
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
    terrainLit: 'grassLit',
    terrainMid: 'grassMid',
    terrainShadow: 'grassShadow',
    terrainDeep: 'grassDeep',
    grassLit: 'grassLit',
    grassMid: 'grassMid',
    grassShadow: 'grassShadow',
    grassDeep: 'grassDeep',
    mossLit: 'mossLit',
    mossMid: 'mossMid',
    mossShadow: 'mossShadow',
    mossDeep: 'mossDeep',
    dirtLit: 'dirtLit',
    dirtMid: 'dirtMid',
    dirtShadow: 'dirtShadow',
    dirtDeep: 'dirtDeep',
    rockLit: 'rockLit',
    rockMid: 'rockMid',
    rockShadow: 'rockShadow',
    rockDeep: 'rockDeep',
    foliageLit: 'foliageLit',
    foliageMid: 'foliageMid',
    foliageShadow: 'foliageShadow',
    foliageDeep: 'foliageDeep',
    foliageTip: 'foliageTip',
    trunkLit: 'trunkLit',
    trunkMid: 'trunkMid',
    trunkShadow: 'trunkShadow',
    trunkDeep: 'trunkDeep',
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
/** Widest pine canopy below car height, at the largest instance scale. */
const PINE_FOOTPRINT = 2.6;
/** Trunk radius at the largest verge-pine scale; canopies may still overhang. */
const PINE_TRUNK_RADIUS = 0.35;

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
    const w = 1 / (dx * dx + dz * dz + 900);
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

/** |v| with a rounded crease, so ridge lines are soft shoulders rather than knife edges. */
function softAbs(v: number, radius: number): number {
  return Math.sqrt(v * v + radius * radius) - radius;
}

/**
 * Ground height: inverse-distance blend of nearby control-point elevations plus rolling
 * fbm hills and softened ridged spurs, faded out near the road so the carve stays gentle.
 * Everything here is band-limited to the 4-8 m terrain LOD grid: no octave shorter than
 * ~8 m, so the drawn mesh can represent it and props are not left floating.
 */
function rawBaseHeight(x: number, z: number): number {
  const road = roadElevation(x, z);
  // Full relief from ~34 m off the road: hills start close to the verge, and the gap
  // between two hairpin legs (which a control-point distance would flatten) still gets
  // its own shape.
  const away = Math.min(1, Math.max(0.06, (roadDistance(x, z) - 4) / 30));
  const rolling = fbm(noise, x * 0.04, z * 0.04, 2) * 16;
  const ridge = (1 - softAbs(fbm(noise, x * 0.05 + 17.3, z * 0.05 - 9.1, 1), 0.12)) * 8.8 - 4.4;
  return road + (rolling + ridge) * away;
}

/** The field's shortest wavelength is ~12 m, so a 4 m lattice loses nothing. */
const baseField = createLatticeField(4, rawBaseHeight);
const baseHeight = (x: number, z: number): number => baseField(x, z);


/**
 * Terrain writes a family base only; the material's shade step walks the family
 * ladder. Large patches pick grass or moss (both warm greens with a violet shadow
 * end), the verge is dirt, and only genuinely steep faces become rock — so no
 * broad slope can land on a drastically dark recipe.
 */
function shade(input: TerrainShadeInput, out: TerrainShade): TerrainShade {
  const verge = 1 - Math.min(1, Math.max(0, (input.roadEdgeDist - 0.3) / 2.8));
  if (verge > 0.55) {
    out.recipe = recipe('dirtLit');
    out.bias = 0;
    return out;
  }

  if (input.slope > 0.66) {
    out.recipe = recipe('rockLit');
    out.bias = 0;
    return out;
  }

  const moss = fbm(noise, input.x * 0.045 + 31.7, input.z * 0.045 - 12.1, 2);
  const outcrop = fbm(noise, input.x * 0.11 - 8.3, input.z * 0.11 + 19.4, 2);
  if (input.slope > 0.5 && outcrop > 0.28) {
    out.recipe = recipe('rockLit');
    out.bias = 0;
  } else if (moss > 0.12) {
    out.recipe = recipe('mossLit');
    out.bias = 0;
  } else {
    out.recipe = recipe('grassLit');
    out.bias = 0;
  }
  return out;
}

// Tiers vary by hue, not darkness: teal skirt, solid green body, chartreuse tip.
// The shade ladder does the modelling, so no tier starts on a shadow recipe.
const treePalette: PinePalette = {
  trunk: recipe('trunkLit'),
  dark: recipe('foliageMid'),
  mid: recipe('foliageLit'),
  light: recipe('foliageTip'),
  rock: recipe('rockLit'),
  rockDark: recipe('rockMid'),
  moss: recipe('mossLit'),
};

const furniture: FurniturePalette = {
  board: recipe('signBoard'),
  chevron: recipe('signChevron'),
  post: recipe('trunkDeep'),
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
  group.name = 'forest-props';
  const rng = ctx.rng;
  const area = clampArea(ctx.bounds, 26);
  const heightAt = ctx.heightAt;
  const colliders = colliderSink(ctx);

  /** Trunk-only obstacle: the camera looks down, so a canopy may overhang the car. */
  const trunk = (x: number, z: number, y: number, r: number): ColliderSpec => ({
    x,
    z,
    r,
    kind: 'solid',
    y,
    height: 3,
  });
  const smash = (x: number, z: number, y: number, r: number): ColliderSpec => ({
    x,
    z,
    r,
    kind: 'smash',
    y,
    height: 1,
  });

  const pineGeometryList = pineGeometries(treePalette);
  const farGeometryList = pineFarGeometries(treePalette);
  const pineMatrices: THREE.Matrix4[][] = [[], [], []];
  const pineColors: THREE.Color[][] = [[], [], []];
  const pineSpecs: (ColliderSpec | null)[][] = [[], [], []];
  const farMatrices: THREE.Matrix4[][] = [[], []];
  const farColors: THREE.Color[][] = [[], []];
  const decor = forestTreeDecorGeometries(rng, treePalette);
  const snagMatrices: THREE.Matrix4[] = [];
  const snagColors: THREE.Color[] = [];
  const snagSpecs: (ColliderSpec | null)[] = [];

  const tallMat = toonMaterial({ vertexColors: true, occluder: { bias: 1 } });
  // Small props and the crowd never hide the car; keeping them off the discard
  // material preserves early-Z on tile-based GPUs.
  const smallMat = toonMaterial({ vertexColors: true });

  const belt = (edge: number): number => {
    if (edge < 7) return 0.97;
    if (edge < 22) return 0.78;
    if (edge < 55) return 0.5;
    if (edge < 85) return 0.32;
    return 0.2;
  };

  const trees = scatterPoints(ctx.track, {
    rng,
    area,
    cell: 4,
    clearance: 3,
    footprint: PINE_FOOTPRINT,
    maxEdgeDist: 112,
    falloff: (edge) => rng() < belt(edge),
  });

  for (const point of trees) {
    const y = heightAt(point.x, point.z) - 0.15;
    const yaw = rng() * Math.PI * 2;
    const scale = 0.8 + rng() * 0.4;
    if (point.edgeDist > NEAR_EDGE) {
      const variant = rng() < 0.5 ? 0 : 1;
      farMatrices[variant]!.push(propMatrix(point.x, y, point.z, yaw, scale, scale * (0.9 + rng() * 0.25)));
      farColors[variant]!.push(tint(rng, 0xffffff, 0.14));
      continue;
    }
    if (rng() < 0.045) {
      snagMatrices.push(propMatrix(point.x, y, point.z, yaw, scale * 0.9, scale));
      snagColors.push(tint(rng, 0xffffff, 0.1));
      snagSpecs.push(trunk(point.x, point.z, y, 0.3));
      continue;
    }
    const roll = rng();
    const variant = roll < 0.45 ? 0 : roll < 0.8 ? 1 : 2;
    pineMatrices[variant]!.push(propMatrix(point.x, y, point.z, yaw, scale, scale * (0.9 + rng() * 0.25)));
    pineColors[variant]!.push(tint(rng, 0xffffff, 0.14));
    pineSpecs[variant]!.push(trunk(point.x, point.z, y, PINE_TRUNK_RADIUS));
  }

  const length = ctx.track.length;

  // Camera-side verge pines: trunks sit outside the shoulder while the canopy still
  // leans over the road, so the dither cut-out fires regularly during a lap.
  const vergeMatrices: THREE.Matrix4[][] = [[], []];
  const vergeColors: THREE.Color[][] = [[], []];
  const vergeSpecs: (ColliderSpec | null)[][] = [[], []];
  let nextVerge = 30;
  for (let s = 0; s < length; s += 4) {
    if (s < nextVerge) continue;
    nextVerge = s + 17 + rng() * 19;
    const sample = ctx.track.sample(s);
    const cameraSide = sample.right.x + sample.right.z >= 0 ? 1 : -1;
    const overhang = rng() < 0.3;
    const lateral =
      cameraSide * vergeOffset(sample.width, PINE_TRUNK_RADIUS, overhang ? 0 : 0.4 + rng() * 2.6);
    const x = sample.pos.x + sample.right.x * lateral;
    const z = sample.pos.z + sample.right.z * lateral;
    if (Math.abs(x) > 300 || Math.abs(z) > 300) continue;
    const scale = overhang ? 1.05 + rng() * 0.25 : 0.95 + rng() * 0.3;
    const variant = rng() < 0.5 ? 0 : 1;
    const y = heightAt(x, z) - 0.15;
    const yaw = rng() * Math.PI * 2;
    vergeMatrices[variant]!.push(propMatrix(x, y, z, yaw, scale, scale * (0.95 + rng() * 0.2)));
    vergeColors[variant]!.push(tint(rng, 0xffffff, 0.14));
    // Under the 0.35 m trunk radius the placement reserves, so the collider can never
    // reach the shoulder even on the deliberate overhang pines.
    vergeSpecs[variant]!.push(trunk(x, z, y, 0.3));
  }

  // The camera looks down 2:1, so a tall pine prints over ~2× its height of ground behind
  // it and a camera-side verge pine can hide 20 m of road. Push those out of the sight
  // line (their trunk collider follows) instead of thinning the forest everywhere. A pine
  // that lands outside the near band is background scenery from then on: it joins a far
  // variant, so it loses its shadow, its occluder cut-out and its collider.
  const pineHeight = pineGeometryList.map(propHeight);
  const pineRadius = pineGeometryList.map((geometry) => bodyRadius(geometry, Infinity));
  for (let i = 0; i < 3; i++) {
    // Three near pine models share two far variants, so variant 2 folds onto 0.
    const far = i % 2;
    clearSightLines(ctx.track, pineMatrices[i]!, pineSpecs[i]!, heightAt, pineHeight[i]!, pineRadius[i]!, 112, {
      colors: pineColors[i]!,
      farEdge: NEAR_EDGE,
      far: { matrices: farMatrices[far]!, colors: farColors[far]! },
    });
  }
  for (let i = 0; i < 2; i++) {
    clearSightLines(ctx.track, vergeMatrices[i]!, vergeSpecs[i]!, heightAt, pineHeight[i]!, pineRadius[i]!, 112, {
      colors: vergeColors[i]!,
      farEdge: NEAR_EDGE,
      far: { matrices: farMatrices[i]!, colors: farColors[i]! },
    });
  }
  // There is no far snag model, so a pushed snag stands in as a distant pine silhouette.
  clearSightLines(
    ctx.track,
    snagMatrices,
    snagSpecs,
    heightAt,
    propHeight(decor.snag),
    bodyRadius(decor.snag, Infinity),
    112,
    {
      colors: snagColors,
      farEdge: NEAR_EDGE,
      far: { matrices: farMatrices[0]!, colors: farColors[0]! },
    },
  );

  for (let i = 0; i < 3; i++) {
    if (!pineMatrices[i]!.length) continue;
    group.add(
      // 160 m here: at 48 m the diagonal ground footprint touched ~10 chunks per family,
      // and the draw budget is the binding constraint now that the far variants exist.
      createColliderInstances(colliders, pineGeometryList[i]!, tallMat, pineMatrices[i]!, pineSpecs[i]!, 160, {
        colors: pineColors[i]!,
        castShadow: true,
        label: `pine-${i}`,
      }),
    );
  }
  for (let i = 0; i < 2; i++) {
    if (!vergeMatrices[i]!.length) continue;
    group.add(
      createColliderInstances(colliders, pineGeometryList[i]!, tallMat, vergeMatrices[i]!, vergeSpecs[i]!, 48, {
        colors: vergeColors[i]!,
        castShadow: true,
        label: `pine-verge-${i}`,
      }),
    );
  }
  // Background trees: ~18 tris, no shadow, and no occluder discard so the tile's
  // early-Z survives. Two far silhouettes cost two draws per tile for scenery that prints
  // ~20 px tall, and the forest portrait frame is draw-bound (M3a), so fold the shorter
  // variant into the taller one: instance scale and colour still vary every tree.
  farMatrices[0]!.push(...farMatrices[1]!);
  farColors[0]!.push(...farColors[1]!);
  farMatrices[1]!.length = 0;
  farColors[1]!.length = 0;
  // Background pines stand on the same banks as the near ones, and a silhouette on a 12 m
  // bank still reaches ~44 m of road. Give the far belt the same sight-line pass: it has no
  // colliders, so only the matrices and colours have to move together.
  if (farMatrices[0]!.length) {
    const farAnchors: null[] = farMatrices[0]!.map(() => null);
    clearSightLines(
      ctx.track,
      farMatrices[0]!,
      farAnchors,
      heightAt,
      propHeight(farGeometryList[0]!),
      bodyRadius(farGeometryList[0]!, Infinity),
      140,
      { colors: farColors[0]! },
    );
  }
  if (farMatrices[0]!.length) {
    group.add(
      createChunkedInstances(farGeometryList[0]!, smallMat, farMatrices[0]!, {
        tile: FAR_TILE,
        colors: farColors[0]!,
        label: 'pine-far-0',
      }),
    );
  }
  if (snagMatrices.length) {
    group.add(
      createColliderInstances(colliders, decor.snag, tallMat, snagMatrices, snagSpecs, 96, {
        colors: snagColors,
        castShadow: true,
        label: 'snag',
      }),
    );
  }

  const boulders = scatterPoints(ctx.track, {
    rng,
    area,
    cell: 9,
    clearance: 5,
    footprint: 3.4,
    maxEdgeDist: 90,
    density: 0.62,
  });
  const boulderMatrices: THREE.Matrix4[] = [];
  const boulderColors: THREE.Color[] = [];
  const boulderSpecs: (ColliderSpec | null)[] = [];
  const boulderFarMatrices: THREE.Matrix4[] = [];
  const boulderFarColors: THREE.Color[] = [];
  for (const point of boulders) {
    const scale = 0.55 + rng() * 0.9;
    const y = heightAt(point.x, point.z) - 0.15;
    const matrix = propMatrix(point.x, y, point.z, rng() * 6.28, scale, scale);
    if (point.edgeDist > NEAR_EDGE) {
      boulderFarMatrices.push(matrix);
      boulderFarColors.push(tint(rng, 0xffffff, 0.12));
    } else {
      boulderMatrices.push(matrix);
      boulderColors.push(tint(rng, 0xffffff, 0.12));
      boulderSpecs.push({ x: point.x, z: point.z, r: 1.4 * scale, kind: 'solid', y, height: 1 });
    }
  }
  if (boulderMatrices.length) {
    clearSightLines(
      ctx.track,
      boulderMatrices,
      boulderSpecs,
      heightAt,
      propHeight(decor.boulder),
      bodyRadius(decor.boulder, Infinity),
      90,
      {
        colors: boulderColors,
        farEdge: NEAR_EDGE,
        far: { matrices: boulderFarMatrices, colors: boulderFarColors },
      },
    );
    group.add(
      createColliderInstances(colliders, decor.boulder, tallMat, boulderMatrices, boulderSpecs, 48, {
        colors: boulderColors,
        castShadow: true,
        label: 'boulder',
      }),
    );
  }
  if (boulderFarMatrices.length) {
    // Background boulders use 96 m chunks like the other far families: at 48 m the
    // widened portrait view crossed 15 chunks and paid 15 draws for 3.7k triangles.
    group.add(
      createChunkedInstances(decor.boulderFar, smallMat, boulderFarMatrices, 96, {
        colors: boulderFarColors,
        label: 'boulder-far',
      }),
    );
  }

  const deadwood = scatterPoints(ctx.track, {
    rng,
    area,
    cell: 12,
    clearance: 5,
    footprint: 3.3,
    maxEdgeDist: 70,
    density: 0.45,
  });
  const logMatrices: THREE.Matrix4[] = [];
  const stumpMatrices: THREE.Matrix4[] = [];
  const logFarMatrices: THREE.Matrix4[] = [];
  const stumpFarMatrices: THREE.Matrix4[] = [];
  for (let i = 0; i < deadwood.length; i++) {
    const point = deadwood[i]!;
    const y = heightAt(point.x, point.z) - 0.1;
    const scale = 0.7 + rng() * 0.6;
    const isLog = rng() < 0.5;
    const matrix = propMatrix(point.x, y, point.z, rng() * 6.28, scale, scale);
    if (point.edgeDist > NEAR_EDGE) (isLog ? logFarMatrices : stumpFarMatrices).push(matrix);
    else (isLog ? logMatrices : stumpMatrices).push(matrix);
  }
  if (logMatrices.length) {
    group.add(createChunkedInstances(decor.log, smallMat, logMatrices, 96, { castShadow: true, label: 'log' }));
  }
  if (stumpMatrices.length) {
    group.add(createChunkedInstances(decor.stump, smallMat, stumpMatrices, 96, { castShadow: true, label: 'stump' }));
  }
  if (logFarMatrices.length) {
    group.add(
      createChunkedInstances(decor.logFar, smallMat, logFarMatrices, { tile: FAR_TILE, label: 'log-far' }),
    );
  }
  if (stumpFarMatrices.length) {
    group.add(
      createChunkedInstances(decor.stumpFar, smallMat, stumpFarMatrices, { tile: FAR_TILE, label: 'stump-far' }),
    );
  }

  const ferns = scatterPoints(ctx.track, {
    rng,
    area,
    cell: 4.4,
    clearance: 3.2,
    footprint: 1,
    maxEdgeDist: 34,
    density: 0.9,
  });
  const fernMatrices: THREE.Matrix4[] = [];
  const fernColors: THREE.Color[] = [];
  const bushMatrices: THREE.Matrix4[] = [];
  const bushColors: THREE.Color[] = [];
  const bushSpecs: (ColliderSpec | null)[] = [];
  for (const point of ferns) {
    const y = heightAt(point.x, point.z) - 0.05;
    const scale = 0.7 + rng() * 0.7;
    const matrix = propMatrix(point.x, y, point.z, rng() * 6.28, scale, scale * (0.8 + rng() * 0.4));
    if (rng() < 0.72) {
      fernMatrices.push(matrix);
      fernColors.push(tint(rng, 0xffffff, 0.16));
    } else {
      bushMatrices.push(matrix);
      bushColors.push(tint(rng, 0xffffff, 0.14));
      if (point.edgeDist <= NEAR_EDGE) bushSpecs.push(smash(point.x, point.z, y, 0.6 * scale));
      else bushSpecs.push(null);
    }
  }
  if (fernMatrices.length) {
    group.add(
      createChunkedInstances(fernGeometry(treePalette, rng), smallMat, fernMatrices, 96, {
        colors: fernColors,
        label: 'fern',
      }),
    );
  }
  if (bushMatrices.length) {
    group.add(
      createColliderInstances(colliders, bushGeometry(treePalette, rng), smallMat, bushMatrices, bushSpecs, 96, {
        colors: bushColors,
        label: 'bush',
      }),
    );
  }

  const chevronMatrices: THREE.Matrix4[] = [];
  const chevronSpecs: (ColliderSpec | null)[] = [];
  const board = chevronGeometry(furniture, 5);
  let nextBoard = 0;
  for (let s = 0; s < length; s += 3) {
    const sample = ctx.track.sample(s);
    const curvature = sample.curvature;
    if (Math.abs(curvature) < 1 / 35) continue;
    if (s < nextBoard) continue;
    nextBoard = s + 6.5;
    const side = Math.sign(curvature) || 1;
    const lateral = side * vergeOffset(sample.width, 0.85);
    const x = sample.pos.x + sample.right.x * lateral;
    const z = sample.pos.z + sample.right.z * lateral;
    const yaw = Math.atan2(-sample.tangent.x, -sample.tangent.z);
    const y = ctx.heightAt(x, z) - 0.06;
    chevronMatrices.push(propMatrix(x, y, z, yaw, 1));
    chevronSpecs.push(smash(x, z, y, 0.9));
  }
  if (chevronMatrices.length) {
    group.add(
      createColliderInstances(colliders, board, smallMat, chevronMatrices, chevronSpecs, 64, {
        castShadow: true,
        label: 'chevron',
      }),
    );
  }

  const postGeometry = tapePostGeometry(furniture);
  const tapePiece = tapeGeometry(furniture, 3.4);
  const spectatorGeometryList = [0, 1, 2, 3].map((v) => spectatorGeometry(furniture, rng, v));
  const postMatrices: THREE.Matrix4[] = [];
  const postSpecs: (ColliderSpec | null)[] = [];
  const tapeMatrices: THREE.Matrix4[] = [];
  const crowdByVariant: THREE.Matrix4[][] = [[], [], [], []];
  const postStep = 3.2;

  const crowdCentres = [length * 0.19, length * 0.47, length * 0.76];
  for (const centre of crowdCentres) {
    const sample = ctx.track.sample(centre);
    const side = Math.abs(sample.curvature) > 0.001 ? Math.sign(sample.curvature) : 1;
    const lateral = side * (sample.width / 2 + 2.4);
    for (let index = 0, offset = -18; offset <= 18; index++, offset += postStep) {
      const frame = ctx.track.sample(centre + offset);
      const x = frame.pos.x + frame.right.x * lateral;
      const z = frame.pos.z + frame.right.z * lateral;
      // Local +X along the tangent: the tape ribbon lies along the verge, not across it.
      const yaw = Math.atan2(-frame.tangent.z, frame.tangent.x);
      const y = ctx.heightAt(x, z) - 0.05;
      postMatrices.push(propMatrix(x, y, z, yaw, 1));
      postSpecs.push(smash(x, z, y, 0.15));
      if (offset + postStep <= 18) {
        const nextFrame = ctx.track.sample(centre + offset + postStep);
        const nx = nextFrame.pos.x + nextFrame.right.x * lateral;
        const nz = nextFrame.pos.z + nextFrame.right.z * lateral;
        const mx = (x + nx) / 2;
        const mz = (z + nz) / 2;
        tapeMatrices.push(propMatrix(mx, ctx.heightAt(mx, mz), mz, yaw, 1));
      }
      if (index % 2 === 0) {
        const people = 2 + Math.floor(rng() * 3);
        for (let p = 0; p < people; p++) {
          const back = lateral + side * (2.2 + rng() * 3.4);
          const px = frame.pos.x + frame.right.x * back + frame.tangent.x * (rng() - 0.5) * 5;
          const pz = frame.pos.z + frame.right.z * back + frame.tangent.z * (rng() - 0.5) * 5;
          const facing = Math.atan2(-side * frame.right.x, -side * frame.right.z);
          crowdByVariant[p % 4]!.push(propMatrix(px, ctx.heightAt(px, pz) - 0.02, pz, facing, 0.95 + rng() * 0.15));
        }
      }
    }
  }
  if (postMatrices.length) {
    group.add(
      createColliderInstances(colliders, postGeometry, smallMat, postMatrices, postSpecs, 64, {
        label: 'tape-post',
      }),
    );
  }
  if (tapeMatrices.length) {
    group.add(createChunkedInstances(tapePiece, smallMat, tapeMatrices, 64, { label: 'tape' }));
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

export const forest: Biome = {
  id: 'forest',
  name: 'Evergreen Forest',
  track,
  parSeconds: 77.7,
  seed: SEED,
  sky: { top: 0x2d6470, bottom: 0xa9c6c1 },
  fog: { color: 0x9ab9b6, near: 45, far: 150 },
  sun: { direction: [-0.42, 0.86, 0.44], color: 0xffe2ba, intensity: 1.75 },
  hemi: { sky: 0x8fb7c0, ground: 0x2c3a30, intensity: 0.7 },
  terrain: { baseHeight, shade },
  print: PRINT,
  buildProps,
};
