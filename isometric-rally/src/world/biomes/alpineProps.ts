import * as THREE from 'three';
import type { BiomePropContext, Track } from '../../core/types';
import { createNoise2D, fbm } from '../../core/noise';
import { mulberry32 } from '../../core/rng';
import { toonMaterial } from '../../render/materials';
import { roleRecipe } from '../../render/recipes';
import { ALPINE_TRACK, jumpSpec } from './alpine';
import { ALPINE_PRINT } from './alpinePrint';
import { alpineBaseHeight } from './alpineTerrain';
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
import { pineFarGeometries, pineGeometries, type PinePalette } from '../props/trees';
import {
  chevronGeometry,
  spectatorGeometry,
  tapeGeometry,
  tapePostGeometry,
  type FurniturePalette,
} from '../props/rallyFurniture';
import { bodyRadius, PropBuilder, propHeight, rockGeometry, tint, trs } from '../props/kit';
import { markerPoleGeometry, MARKER_POLE_HEIGHT, snowBankGeometry, type SnowPalette } from '../props/snow';
import { buildJumpFurniture } from '../props/jumpKit';

/** Independent of the terrain and print seeds: only the treeline clumping uses it. */
const CLUMP_SEED = 0xa1c1e5;

/**
 * The verge's own stream. A rock or fir edit that changes how many numbers `ctx.rng`
 * draws must never re-lay every snowbank and marker pole.
 */
const SNOW_SEED = 0xa1b1e5 ^ 0x5e0b5;

const clumpNoise = createNoise2D(CLUMP_SEED);

/** Widest fir canopy below car height, at the largest instance scale. */
const PINE_FOOTPRINT = 2.6;
/** Trunk radius at the largest fir scale; canopies may still overhang. */
const PINE_TRUNK_RADIUS = 0.35;
/** Padding around the boulder body at its largest near scale, so the origin clears the road. */
const BOULDER_FOOTPRINT = 4.2;
/** An outcrop is the same boulder stack at background mass: wider body, further out. */
const OUTCROP_FOOTPRINT = 6.6;

/** Natural ground heights where the fir treeline runs from closed to bare. */
const TREELINE_START = -6;
const TREELINE_END = 12;
/** Natural ground heights where rock starts to outnumber trees. */
const ROCK_START = 0;
const ROCK_END = 14;

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/** Firs fill the valley floor and thin to nothing before the pass. */
function treeChance(height: number): number {
  return clamp01((TREELINE_END - height) / (TREELINE_END - TREELINE_START));
}

/** Boulders and outcrops take over where the treeline gives out. */
function rockChance(height: number): number {
  return 0.12 + 0.88 * clamp01((height - ROCK_START) / (ROCK_END - ROCK_START));
}

const recipe = (role: Parameters<typeof roleRecipe>[1]): number => roleRecipe(ALPINE_PRINT, role);

// The treeline keeps forest's ladder: a teal skirt, solid green body and no
// chartreuse tip, so the firs read colder against the snow.
const treePalette: PinePalette = {
  trunk: recipe('trunkLit'),
  dark: recipe('foliageMid'),
  mid: recipe('foliageLit'),
  light: recipe('foliageMid'),
  rock: recipe('rockLit'),
  rockDark: recipe('rockMid'),
  // The boulders paint this on the upward facets of every stone: the snow cap.
  moss: recipe('paper'),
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

const snow: SnowPalette = {
  lit: recipe('snowLit'),
  mid: recipe('snowMid'),
  glint: recipe('snowGlint'),
  // The table's only orange; a 55 mm pole never competes with the keylined hero.
  orange: recipe('carBody'),
  dark: recipe('signStripe'),
  cap: recipe('signBoard'),
};

/** Fractions of the lap where the crowd and tape line the verge. */
const CROWD_CENTRES = [0.19, 0.47, 0.76] as const;
const CROWD_HALF = 22;

/** Control points where the climb folds back on itself: flat-out runs wide at every one. */
const SWITCHBACK_POINTS = [19, 27, 35, 46] as const;
/** Arc either side of a switchback apex where the outside bank line opens. */
const SWITCHBACK_HALF = 25;
/** The last of the three ess flicks, which flat-out carries a slide through. */
const ESS_POINTS = [15, 17] as const;

/**
 * How far past the verge a chevron board stands inside an open run-off window. A board
 * on the ordinary verge catches a car running wide; set back, it still marks the corner
 * without becoming the barrier the snowbanks no longer are.
 */
const CHEVRON_OPEN_PUSH = 6;

/** The control point that leaves the final sweeper; the run-off ends where it does. */
const RUN_OFF_EXIT_POINT = 60;
/** Arc past that exit where a car off the cornice still slides across the verge. */
const RUN_OFF_SLIDE = 25;

/** A stretch of road, measured in metres from `from` and allowed to wrap the line. */
interface RoadSpan {
  from: number;
  span: number;
}

const wrap = (value: number, length: number): number => ((value % length) + length) % length;

/** Resolve a control point through the track, so a reshaped course still finds it. */
function arcAt(track: Track, index: number): number | null {
  const point = ALPINE_TRACK.controlPoints[index];
  return point ? track.nearest(point.x, point.z).s : null;
}

function spanBetween(track: Track, fromIndex: number, toIndex: number): RoadSpan {
  const from = arcAt(track, fromIndex);
  const to = arcAt(track, toIndex);
  if (from === null || to === null) return { from: 0, span: 0 };
  return { from, span: wrap(to - from, track.length) };
}

function centredSpan(track: Track, index: number, half: number): RoadSpan {
  const centre = arcAt(track, index);
  if (centre === null) return { from: 0, span: 0 };
  return { from: wrap(centre - half, track.length), span: half * 2 };
}

/**
 * The run-off after the last cornice: the road from the final crest to the end of the
 * sweeper it lands in, resolved through the track so a reshaped course still finds it.
 */
function runOffSpan(track: Track): RoadSpan {
  const crest = [...jumpSpec].reverse().find((spec) => spec.kind === 'crest');
  if (!crest) return { from: 0, span: 0 };
  const road = spanBetween(track, crest.point, RUN_OFF_EXIT_POINT);
  return { from: road.from, span: Math.min(road.span + RUN_OFF_SLIDE, track.length) };
}

/**
 * Where the outside bank line stops, so a car running wide slides into deep snow
 * instead of smashing a wall and carrying on. The banks are what let flat-out brake
 * for nothing, so a clean line has to be faster here than a banked one.
 */
function openSpans(track: Track): RoadSpan[] {
  return [
    ...SWITCHBACK_POINTS.map((index) => centredSpan(track, index, SWITCHBACK_HALF)),
    spanBetween(track, ESS_POINTS[0], ESS_POINTS[1]),
    runOffSpan(track),
  ];
}

function withinSpan(s: number, road: RoadSpan, length: number): boolean {
  if (road.span <= 0) return false;
  return (s >= road.from ? s - road.from : s - road.from + length) <= road.span;
}

/** Banks stay out of the crowd windows, where they would swallow the spectators' feet. */
function inCrowdWindow(s: number, length: number): boolean {
  for (const fraction of CROWD_CENTRES) {
    const offset = Math.abs(s - fraction * length);
    if (Math.min(offset, length - offset) < CROWD_HALF) return true;
  }
  return false;
}

function clampArea(bounds: { minX: number; maxX: number; minZ: number; maxZ: number }, pad: number): ScatterArea {
  const area = padBounds(bounds, pad);
  return {
    minX: Math.max(-330, area.minX),
    maxX: Math.min(330, area.maxX),
    minZ: Math.max(-330, area.minZ),
    maxZ: Math.min(330, area.maxZ),
  };
}

function placeFirs(
  ctx: BiomePropContext,
  group: THREE.Group,
  colliders: ReturnType<typeof colliderSink>,
  material: THREE.Material,
  area: ScatterArea,
): void {
  const { rng, heightAt, track } = ctx;
  const trunk = (x: number, z: number, y: number): ColliderSpec => ({
    x,
    z,
    r: 0.3,
    kind: 'solid',
    y,
    height: 3,
  });

  const pineGeometryList = pineGeometries(treePalette);
  const farGeometryList = pineFarGeometries(treePalette);
  const pineMatrices: THREE.Matrix4[][] = [[], [], []];
  const pineColors: THREE.Color[][] = [[], [], []];
  const pineSpecs: (ColliderSpec | null)[][] = [[], [], []];
  const farMatrices: THREE.Matrix4[][] = [[], []];
  const farColors: THREE.Color[][] = [[], []];

  const belt = (edge: number): number => {
    if (edge < 8) return 0.95;
    if (edge < 25) return 0.75;
    if (edge < 60) return 0.5;
    if (edge < 95) return 0.3;
    return 0.15;
  };

  const trees = scatterPoints(track, {
    rng,
    area,
    cell: 5.4,
    clearance: 4,
    footprint: PINE_FOOTPRINT,
    maxEdgeDist: 120,
    density: 1,
    falloff: (edge) => rng() < belt(edge),
  });

  for (const point of trees) {
    // Natural ground, not the carved road shelf, decides where the treeline stops.
    const natural = alpineBaseHeight(point.x, point.z);
    const clump = 0.3 + 0.95 * (fbm(clumpNoise, point.x * 0.032, point.z * 0.032, 2) * 0.5 + 0.5);
    if (rng() > Math.min(1, treeChance(natural) * clump)) continue;

    const y = heightAt(point.x, point.z) - 0.15;
    const yaw = rng() * Math.PI * 2;
    const scale = 0.8 + rng() * 0.4;
    if (point.edgeDist > NEAR_EDGE) {
      const variant = rng() < 0.5 ? 0 : 1;
      farMatrices[variant]!.push(propMatrix(point.x, y, point.z, yaw, scale, scale * (0.9 + rng() * 0.25)));
      farColors[variant]!.push(tint(rng, 0xffffff, 0.14));
      continue;
    }
    const roll = rng();
    const variant = roll < 0.45 ? 0 : roll < 0.8 ? 1 : 2;
    pineMatrices[variant]!.push(propMatrix(point.x, y, point.z, yaw, scale, scale * (0.9 + rng() * 0.25)));
    pineColors[variant]!.push(tint(rng, 0xffffff, 0.14));
    pineSpecs[variant]!.push(trunk(point.x, point.z, y));
  }

  const length = track.length;

  // Sparse verge firs: only where the natural slope is still below the treeline,
  // and only some lean over the shoulder for the occluder cut-out.
  const vergeMatrices: THREE.Matrix4[][] = [[], []];
  const vergeColors: THREE.Color[][] = [[], []];
  const vergeSpecs: (ColliderSpec | null)[][] = [[], []];
  let nextVerge = 16;
  for (let s = 0; s < length; s += 3) {
    if (s < nextVerge) continue;
    nextVerge = s + 20 + rng() * 18;
    const sample = track.sample(s);
    const cameraSide = sample.right.x + sample.right.z >= 0 ? 1 : -1;
    const overhang = rng() < 0.22;
    const lateral =
      cameraSide * vergeOffset(sample.width, PINE_TRUNK_RADIUS, overhang ? 0 : 0.5 + rng() * 2.4);
    const x = sample.pos.x + sample.right.x * lateral;
    const z = sample.pos.z + sample.right.z * lateral;
    if (Math.abs(x) > 300 || Math.abs(z) > 300) continue;
    if (rng() > 0.25 + 0.75 * treeChance(alpineBaseHeight(x, z))) continue;
    const scale = overhang ? 1.05 + rng() * 0.2 : 0.9 + rng() * 0.3;
    const variant = rng() < 0.5 ? 0 : 1;
    const y = heightAt(x, z) - 0.15;
    const yaw = rng() * Math.PI * 2;
    vergeMatrices[variant]!.push(propMatrix(x, y, z, yaw, scale, scale * (0.95 + rng() * 0.2)));
    vergeColors[variant]!.push(tint(rng, 0xffffff, 0.14));
    // The reserved 0.35 m trunk radius keeps the collider clear of the shoulder even
    // on the deliberate overhang firs.
    vergeSpecs[variant]!.push(trunk(x, z, y));
  }

  const pineHeight = pineGeometryList.map(propHeight);
  const pineRadius = pineGeometryList.map((geometry) => bodyRadius(geometry, Infinity));
  for (let i = 0; i < 3; i++) {
    // Three near models share two far variants, so variant 2 folds onto 0.
    const far = i % 2;
    clearSightLines(track, pineMatrices[i]!, pineSpecs[i]!, heightAt, pineHeight[i]!, pineRadius[i]!, 120, {
      colors: pineColors[i]!,
      farEdge: NEAR_EDGE,
      far: { matrices: farMatrices[far]!, colors: farColors[far]! },
    });
  }
  for (let i = 0; i < 2; i++) {
    clearSightLines(track, vergeMatrices[i]!, vergeSpecs[i]!, heightAt, pineHeight[i]!, pineRadius[i]!, 120, {
      colors: vergeColors[i]!,
      farEdge: NEAR_EDGE,
      far: { matrices: farMatrices[i]!, colors: farColors[i]! },
    });
  }

  for (let i = 0; i < 3; i++) {
    if (!pineMatrices[i]!.length) continue;
    group.add(
      createColliderInstances(colliders, pineGeometryList[i]!, material, pineMatrices[i]!, pineSpecs[i]!, 160, {
        colors: pineColors[i]!,
        castShadow: true,
        label: `pine-${i}`,
      }),
    );
  }
  for (let i = 0; i < 2; i++) {
    if (!vergeMatrices[i]!.length) continue;
    group.add(
      createColliderInstances(colliders, pineGeometryList[i]!, material, vergeMatrices[i]!, vergeSpecs[i]!, 48, {
        colors: vergeColors[i]!,
        castShadow: true,
        label: `pine-verge-${i}`,
      }),
    );
  }

  // Two far silhouettes cost two draws per tile, so fold the shorter variant into the
  // taller one; scale and colour still vary every tree.
  farMatrices[0]!.push(...farMatrices[1]!);
  farColors[0]!.push(...farColors[1]!);
  farMatrices[1]!.length = 0;
  farColors[1]!.length = 0;
  if (farMatrices[0]!.length) {
    // Background firs stand on the same banks, so the same sight-line pass applies.
    const farAnchors: null[] = farMatrices[0]!.map(() => null);
    clearSightLines(
      track,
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
      createChunkedInstances(farGeometryList[0]!, material, farMatrices[0]!, {
        tile: FAR_TILE,
        colors: farColors[0]!,
        label: 'pine-far-0',
      }),
    );
  }
}

/** Facets with N.y above this catch snow; the rest of the lump stays bare stone. */
const CROWN_NORMAL = 0.8;

/**
 * Split a lump into its snow-catching crown and its bare body. The prop kit paints one
 * recipe per part, so a cap on the top face means cutting the upward triangles into
 * their own part rather than hanging a second blob off the stone's shoulder.
 */
function splitCrown(lump: THREE.BufferGeometry): { crown: THREE.BufferGeometry; body: THREE.BufferGeometry } {
  const position = lump.getAttribute('position') as THREE.BufferAttribute;
  const normal = lump.getAttribute('normal') as THREE.BufferAttribute;
  const up: number[] = [];
  const down: number[] = [];
  for (let i = 0; i < position.count; i += 3) {
    const target = normal.getY(i) > CROWN_NORMAL ? up : down;
    for (let k = 0; k < 3; k++) {
      target.push(position.getX(i + k), position.getY(i + k), position.getZ(i + k));
    }
  }
  const part = (points: number[]): THREE.BufferGeometry => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    return geometry;
  };
  return { crown: part(up), body: part(down) };
}

/** One stone of the boulder stack, its top facets wearing the snow recipe. */
function cappedRock(
  builder: PropBuilder,
  rng: () => number,
  radius: number,
  squash: number,
  rough: number,
  matrix: THREE.Matrix4,
  stone: number,
  snow: number,
): void {
  const { crown, body } = splitCrown(rockGeometry(rng, radius, squash, rough, 0));
  builder.add(body, stone, matrix);
  builder.add(crown, snow, matrix);
}

/** Near boulder: the forest stack, capped on every stone, at no extra triangles. */
function alpineBoulderGeometry(palette: PinePalette, rng: () => number): THREE.BufferGeometry {
  const builder = new PropBuilder();
  const radius = 0.8 + rng() * 0.9;
  cappedRock(builder, rng, radius, 0.72, 0.32, trs(0, radius * 0.4, 0), palette.rock, palette.moss);
  cappedRock(
    builder,
    rng,
    radius * 0.62,
    0.7,
    0.3,
    trs(radius * 0.75, radius * 0.25, -radius * 0.4, 0, rng() * 3, 0.2),
    palette.rockDark,
    palette.moss,
  );
  cappedRock(
    builder,
    rng,
    radius * 0.4,
    0.6,
    0.3,
    trs(-radius * 0.7, radius * 0.5, radius * 0.3),
    palette.rockDark,
    palette.moss,
  );
  return builder.build();
}

/** Background boulder: one capped lump, 20 triangles like the forest original. */
function alpineBoulderFarGeometry(palette: PinePalette, rng: () => number): THREE.BufferGeometry {
  const builder = new PropBuilder();
  const radius = 0.8 + rng() * 0.9;
  cappedRock(builder, rng, radius, 0.72, 0.32, trs(0, radius * 0.4, 0), palette.rock, palette.moss);
  return builder.build();
}

function placeRock(
  ctx: BiomePropContext,
  group: THREE.Group,
  colliders: ReturnType<typeof colliderSink>,
  material: THREE.Material,
  area: ScatterArea,
): void {
  const { rng, heightAt, track } = ctx;
  const boulder = alpineBoulderGeometry(treePalette, rng);
  const boulderFar = alpineBoulderFarGeometry(treePalette, rng);
  const boulderRadius = bodyRadius(boulder, Infinity);
  const farRadius = bodyRadius(boulderFar, Infinity);
  const solid = (x: number, z: number, y: number, r: number): ColliderSpec => ({
    x,
    z,
    r,
    kind: 'solid',
    y,
    height: 1,
  });

  const place = (
    points: ReturnType<typeof scatterPoints>,
    min: number,
    spread: number,
    near: { matrices: THREE.Matrix4[]; colors: THREE.Color[]; specs: (ColliderSpec | null)[] },
    far: { matrices: THREE.Matrix4[]; colors: THREE.Color[] },
  ): void => {
    for (const point of points) {
      if (rng() > rockChance(alpineBaseHeight(point.x, point.z))) continue;
      const scale = min + rng() * spread;
      const y = heightAt(point.x, point.z) - 0.18;
      const matrix = propMatrix(point.x, y, point.z, rng() * 6.28, scale, scale);
      if (point.edgeDist > NEAR_EDGE) {
        far.matrices.push(matrix);
        far.colors.push(tint(rng, 0xffffff, 0.12));
        continue;
      }
      near.matrices.push(matrix);
      near.colors.push(tint(rng, 0xffffff, 0.12));
      near.specs.push(solid(point.x, point.z, y, Math.min(boulderRadius * scale * 0.9, 4)));
    }
  };

  const boulders = scatterPoints(track, {
    rng,
    area,
    cell: 8,
    clearance: 5.5,
    footprint: BOULDER_FOOTPRINT,
    maxEdgeDist: 120,
    density: 0.62,
  });
  const boulderMatrices: THREE.Matrix4[] = [];
  const boulderColors: THREE.Color[] = [];
  const boulderSpecs: (ColliderSpec | null)[] = [];
  const boulderFarMatrices: THREE.Matrix4[] = [];
  const boulderFarColors: THREE.Color[] = [];
  place(
    boulders,
    0.55,
    1.5,
    { matrices: boulderMatrices, colors: boulderColors, specs: boulderSpecs },
    { matrices: boulderFarMatrices, colors: boulderFarColors },
  );
  if (boulderMatrices.length) {
    clearSightLines(
      track,
      boulderMatrices,
      boulderSpecs,
      heightAt,
      propHeight(boulder),
      bodyRadius(boulder, Infinity),
      120,
      {
        colors: boulderColors,
        farEdge: NEAR_EDGE,
        far: { matrices: boulderFarMatrices, colors: boulderFarColors },
      },
    );
    group.add(
      createColliderInstances(colliders, boulder, material, boulderMatrices, boulderSpecs, 48, {
        colors: boulderColors,
        castShadow: true,
        label: 'boulder',
      }),
    );
  }

  // Outcrops are the same stack scaled up: mountain mass on the slopes without new
  // geometry. They sit well clear of the carriageway, so they only ever read as skyline.
  const outcrops = scatterPoints(track, {
    rng,
    area,
    cell: 12,
    clearance: 10,
    footprint: OUTCROP_FOOTPRINT,
    maxEdgeDist: 150,
    density: 0.68,
  });
  const outcropMatrices: THREE.Matrix4[] = [];
  const outcropColors: THREE.Color[] = [];
  const outcropSpecs: (ColliderSpec | null)[] = [];
  const outcropFarMatrices: THREE.Matrix4[] = [];
  const outcropFarColors: THREE.Color[] = [];
  place(
    outcrops,
    1.6,
    1.5,
    { matrices: outcropMatrices, colors: outcropColors, specs: outcropSpecs },
    { matrices: outcropFarMatrices, colors: outcropFarColors },
  );
  if (outcropMatrices.length) {
    clearSightLines(
      track,
      outcropMatrices,
      outcropSpecs,
      heightAt,
      propHeight(boulder),
      bodyRadius(boulder, Infinity),
      150,
      {
        colors: outcropColors,
        farEdge: NEAR_EDGE,
        far: { matrices: outcropFarMatrices, colors: outcropFarColors },
      },
    );
    group.add(
      createColliderInstances(colliders, boulder, material, outcropMatrices, outcropSpecs, 96, {
        colors: outcropColors,
        castShadow: true,
        label: 'outcrop',
      }),
    );
  }

  // Far boulders and outcrops can still stand on a high bank, so they get the same
  // sight-line check as the near ones; anything that cannot clear is dropped.
  const farGroups: { matrices: THREE.Matrix4[]; colors: THREE.Color[]; label: string }[] = [
    { matrices: boulderFarMatrices, colors: boulderFarColors, label: 'boulder-far' },
    { matrices: outcropFarMatrices, colors: outcropFarColors, label: 'outcrop-far' },
  ];
  for (const group_ of farGroups) {
    if (!group_.matrices.length) continue;
    const anchors: null[] = group_.matrices.map(() => null);
    clearSightLines(
      track,
      group_.matrices,
      anchors,
      heightAt,
      propHeight(boulderFar),
      farRadius,
      160,
      { colors: group_.colors },
    );
    if (!group_.matrices.length) continue;
    group.add(
      createChunkedInstances(boulderFar, material, group_.matrices, {
        tile: FAR_TILE,
        colors: group_.colors,
        label: group_.label,
      }),
    );
  }
}

function placeFurniture(
  ctx: BiomePropContext,
  group: THREE.Group,
  colliders: ReturnType<typeof colliderSink>,
  material: THREE.Material,
): void {
  const { rng, heightAt, track } = ctx;
  const length = track.length;
  const smash = (x: number, z: number, y: number, r: number): ColliderSpec => ({
    x,
    z,
    r,
    kind: 'smash',
    y,
    height: 1,
  });

  const chevronMatrices: THREE.Matrix4[] = [];
  const chevronSpecs: (ColliderSpec | null)[] = [];
  const open = openSpans(track);
  let nextBoard = 0;
  for (let s = 0; s < length; s += 3) {
    const sample = track.sample(s);
    if (Math.abs(sample.curvature) < 1 / 35) continue;
    if (s < nextBoard) continue;
    nextBoard = s + 6.5;
    const side = Math.sign(sample.curvature) || 1;
    // Chevrons already stand on the outside of the bend, so an open window sets them back
    // rather than removing them: the corner keeps its warning boards.
    const push = open.some((road) => withinSpan(sample.s, road, length)) ? CHEVRON_OPEN_PUSH : 0;
    const lateral = side * vergeOffset(sample.width, 0.85, push);
    const x = sample.pos.x + sample.right.x * lateral;
    const z = sample.pos.z + sample.right.z * lateral;
    const yaw = Math.atan2(-sample.tangent.x, -sample.tangent.z);
    const y = heightAt(x, z) - 0.06;
    chevronMatrices.push(propMatrix(x, y, z, yaw, 1));
    chevronSpecs.push(smash(x, z, y, 0.9));
  }
  if (chevronMatrices.length) {
    group.add(
      createColliderInstances(colliders, chevronGeometry(furniture, 5), material, chevronMatrices, chevronSpecs, 64, {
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

  // Crowd the switchback ladder and the finish straight.
  const crowdCentres = CROWD_CENTRES.map((fraction) => fraction * length);
  for (const centre of crowdCentres) {
    const sample = track.sample(centre);
    const side = Math.abs(sample.curvature) > 0.001 ? Math.sign(sample.curvature) : 1;
    const lateral = side * (sample.width / 2 + 2.4);
    for (let index = 0, offset = -18; offset <= 18; index++, offset += postStep) {
      const frame = track.sample(centre + offset);
      const x = frame.pos.x + frame.right.x * lateral;
      const z = frame.pos.z + frame.right.z * lateral;
      const yaw = Math.atan2(-frame.tangent.z, frame.tangent.x);
      const y = heightAt(x, z) - 0.05;
      postMatrices.push(propMatrix(x, y, z, yaw, 1));
      postSpecs.push(smash(x, z, y, 0.15));
      if (offset + postStep <= 18) {
        const nextFrame = track.sample(centre + offset + postStep);
        const nx = nextFrame.pos.x + nextFrame.right.x * lateral;
        const nz = nextFrame.pos.z + nextFrame.right.z * lateral;
        const mx = (x + nx) / 2;
        const mz = (z + nz) / 2;
        tapeMatrices.push(propMatrix(mx, heightAt(mx, mz), mz, yaw, 1));
      }
      if (index % 2 === 0) {
        const people = 2 + Math.floor(rng() * 3);
        for (let p = 0; p < people; p++) {
          const back = lateral + side * (2.2 + rng() * 3.4);
          const px = frame.pos.x + frame.right.x * back + frame.tangent.x * (rng() - 0.5) * 5;
          const pz = frame.pos.z + frame.right.z * back + frame.tangent.z * (rng() - 0.5) * 5;
          const facing = Math.atan2(-side * frame.right.x, -side * frame.right.z);
          crowdByVariant[p % 4]!.push(propMatrix(px, heightAt(px, pz) - 0.02, pz, facing, 0.95 + rng() * 0.15));
        }
      }
    }
  }
  if (postMatrices.length) {
    group.add(
      createColliderInstances(colliders, postGeometry, material, postMatrices, postSpecs, 64, {
        label: 'tape-post',
      }),
    );
  }
  if (tapeMatrices.length) {
    group.add(createChunkedInstances(tapePiece, material, tapeMatrices, 64, { label: 'tape' }));
  }
  crowdByVariant.forEach((matrices, variant) => {
    if (!matrices.length) return;
    group.add(
      createChunkedInstances(spectatorGeometryList[variant]!, material, matrices, 96, {
        castShadow: true,
        label: `crowd-${variant}`,
      }),
    );
  });

  group.add(buildJumpFurniture(ctx, jumpSpec, ALPINE_TRACK.controlPoints, furniture, rng, material));
}

function placeSnow(
  ctx: BiomePropContext,
  group: THREE.Group,
  colliders: ReturnType<typeof colliderSink>,
  material: THREE.Material,
): void {
  const { heightAt, track } = ctx;
  const rng = mulberry32(SNOW_SEED);
  const length = track.length;
  const open = openSpans(track);
  const runOff = runOffSpan(track);

  const bankGeometries = [snowBankGeometry(snow, rng, 0), snowBankGeometry(snow, rng, 1)];
  // Conservative: the widest vertex in any direction, so a bank clears the shoulder
  // ribbon at every yaw, not just when it lies parallel to the verge.
  const bankFootprint = Math.max(...bankGeometries.map((geometry) => bodyRadius(geometry, Infinity)));
  const bankMatrices: THREE.Matrix4[][] = [[], []];
  const bankColors: THREE.Color[][] = [[], []];
  const bankSpecs: (ColliderSpec | null)[][] = [[], []];
  // Furniture is placed first, so its colliders keep a pole or tape post out of a bank.
  const occupied = colliders?.list ?? [];

  for (const side of [-1, 1] as const) {
    let s = 2 + rng() * 8;
    while (s < length) {
      const cluster = rng() < 0.3 ? 1 : rng() < 0.75 ? 2 : 3;
      const variant = cluster > 1 ? 0 : 1;
      const step = 1.2 + rng() * 0.8;
      for (let i = 0; i < cluster; i++) {
        const frame = track.sample(s + (i - (cluster - 1) / 2) * step);
        if (inCrowdWindow(frame.s, length)) continue;
        const lateral = side * vergeOffset(frame.width, bankFootprint, 0.1 + rng() * 0.8);
        const x = frame.pos.x + frame.right.x * lateral;
        const z = frame.pos.z + frame.right.z * lateral;
        if (Math.abs(x) > 300 || Math.abs(z) > 300) continue;
        const blocked = occupied.some((collider) => {
          const dx = collider.x - x;
          const dz = collider.z - z;
          const reach = collider.r + 0.8;
          return dx * dx + dz * dz < reach * reach;
        });
        if (blocked) continue;
        const scale = 0.82 + rng() * 0.18;
        const tilt = 0.85 + rng() * 0.3;
        const colour = tint(rng, 0xffffff, 0.1);
        // The outside of a bend is where a wide car lands, so the bank line stops and it
        // spins into deep snow instead of smashing a wall and carrying on. Skipped this
        // late so every other bank and pole still draws the same random numbers.
        const outside = Math.abs(frame.curvature) > 1e-4 && Math.sign(frame.curvature) === side;
        if (outside && open.some((road) => withinSpan(frame.s, road, length))) continue;
        const y = heightAt(x, z) - 0.08;
        bankMatrices[variant]!.push(
          propMatrix(x, y, z, Math.atan2(-frame.tangent.z, frame.tangent.x), scale, scale * tilt),
        );
        bankColors[variant]!.push(colour);
        bankSpecs[variant]!.push({ x, z, r: 0.7 * scale, kind: 'smash', y, height: 1, keep: 0.75 });
      }
      s += 6 + rng() * 9;
    }
  }
  bankMatrices.forEach((matrices, variant) => {
    if (!matrices.length) return;
    group.add(
      createColliderInstances(colliders, bankGeometries[variant]!, material, matrices, bankSpecs[variant]!, 96, {
        colors: bankColors[variant]!,
        label: `snowbank-${variant}`,
      }),
    );
  });

  const poleGeometry = markerPoleGeometry(snow);
  const poleRadius = bodyRadius(poleGeometry, MARKER_POLE_HEIGHT);
  const poleMatrices: THREE.Matrix4[] = [];
  const poleSpecs: (ColliderSpec | null)[] = [];
  for (const side of [-1, 1] as const) {
    let s = 4 + rng() * 14;
    while (s < length) {
      const frame = track.sample(s);
      const lateral = side * vergeOffset(frame.width, poleRadius, 0.1);
      const x = frame.pos.x + frame.right.x * lateral;
      const z = frame.pos.z + frame.right.z * lateral;
      const yaw = rng() * Math.PI * 0.5;
      const gap = 10 + rng() * 8;
      // The pole line is what the car actually clips once it is sliding across the
      // shoulder in the run-off, so leave the whole window unmarked.
      if (!withinSpan(frame.s, runOff, length)) {
        const y = heightAt(x, z) - 0.06;
        poleMatrices.push(propMatrix(x, y, z, yaw, 1));
        poleSpecs.push({ x, z, r: 0.09, kind: 'smash', y, height: 1.6 });
      }
      s += gap;
    }
  }
  if (poleMatrices.length) {
    group.add(
      createColliderInstances(colliders, poleGeometry, material, poleMatrices, poleSpecs, 96, {
        label: 'marker-pole',
      }),
    );
  }
}

/**
 * Alpine Pass scenery: a sparse fir treeline in the valley, boulders and rock
 * outcrops where the trees give out, the shared rally furniture, and plowed
 * snowbanks with orange marker poles marking the carriageway edge.
 */
export function buildAlpineProps(ctx: BiomePropContext): THREE.Object3D {
  const group = new THREE.Group();
  group.name = 'alpine-props';
  const area = clampArea(ctx.bounds, 26);
  const colliders = colliderSink(ctx);
  const tallMat = toonMaterial({ vertexColors: true, occluder: { bias: 1 } });
  const smallMat = toonMaterial({ vertexColors: true });

  placeFirs(ctx, group, colliders, tallMat, area);
  placeRock(ctx, group, colliders, tallMat, area);
  placeFurniture(ctx, group, colliders, smallMat);
  placeSnow(ctx, group, colliders, smallMat);

  return group;
}
