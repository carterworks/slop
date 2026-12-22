import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import type {
  Biome,
  BiomePropContext,
  TerrainShade,
  TerrainShadeInput,
  Track,
  TrackDef,
  TrackQuery,
} from '../../core/types';
import { createTrack } from '../../track/track';
import { createGround } from '../../track/ground';
import { propContext, colliderSink } from '../propContext';
import { bodyRadius, propHeight } from '../props/kit';
import { coversRoad, NEAR_EDGE, SHORT_PROP_HEIGHT, VIEW_AWAY } from '../scatter';
import { buildAlpineProps } from './alpineProps';
import { ALPINE_TRACK, jumpSpec } from './alpine';
import { alpineBaseHeight } from './alpineTerrain';
import { ALPINE_PRINT } from './alpinePrint';

/** The shade pass belongs to another module; prop placement only needs heights. */
function stubShade(_input: TerrainShadeInput, out: TerrainShade): TerrainShade {
  out.recipe = 0;
  out.bias = 0;
  return out;
}

/** Registration lands later; propContext only reads track, terrain and seed. */
const alpine = {
  id: 'alpine',
  name: 'Alpine Pass',
  track: ALPINE_TRACK,
  seed: 0xa1b1e5,
  terrain: { baseHeight: alpineBaseHeight, shade: stubShade },
  print: ALPINE_PRINT,
  buildProps: buildAlpineProps,
} as unknown as Biome;

interface Built {
  ctx: BiomePropContext;
  root: THREE.Object3D;
  track: Track;
}

/**
 * Same construction path as `buildWorld`: the drawn terrain's `heightAt`, the wide
 * scatter bounds and the seed-derived rng.
 */
function buildAlpine(): Built {
  const track = createTrack(ALPINE_TRACK);
  const ground = createGround(alpine.terrain, track);
  const ctx = propContext(alpine, track, ground);
  return { ctx, root: buildAlpineProps(ctx), track };
}

const built = buildAlpine();

/** The same build after burning draws on the shared stream, as a rock or fir edit would. */
function buildAlpineShifted(draws: number): Built {
  const track = createTrack(ALPINE_TRACK);
  const ground = createGround(alpine.terrain, track);
  const ctx = propContext(alpine, track, ground);
  for (let i = 0; i < draws; i++) ctx.rng();
  return { ctx, root: buildAlpineProps(ctx), track };
}

const SHOULDER = 1.5;
const VERGE_CANOPY = 1.2;
const BODY_HEIGHT = 3;

/**
 * Widest vertex of a prop in each of 16 angular sectors below `belowY`, i.e. the
 * outline a car could actually hit. Sector extremes rather than a bounding circle so a
 * long thin ribbon laid along the road is not judged as a 3 m-wide obstacle.
 */
function bodyOutline(geometry: THREE.BufferGeometry, belowY: number): { x: number; z: number; r: number }[] {
  const position = geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!position) return [];
  const sectors: ({ x: number; z: number; r: number } | undefined)[] = new Array(16);
  for (let i = 0; i < position.count; i++) {
    if (position.getY(i) >= belowY) continue;
    const x = position.getX(i);
    const z = position.getZ(i);
    const r = Math.hypot(x, z);
    const sector = Math.floor(((Math.atan2(z, x) + Math.PI) / (Math.PI * 2)) * 16) % 16;
    const current = sectors[sector];
    if (!current || r > current.r) sectors[sector] = { x, z, r };
  }
  return sectors.filter((p): p is { x: number; z: number; r: number } => p !== undefined);
}

interface WorstBody {
  name: string;
  x: number;
  z: number;
  clearance: number;
  radius: number;
}

/** Signed clearance of every prop body from the road ribbon; negative means on the deck. */
function worstBodyClearance(root: THREE.Object3D, track: Track): WorstBody {
  const query: TrackQuery = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const local = new THREE.Vector3();
  let worst: WorstBody = { name: '', x: 0, z: 0, clearance: Infinity, radius: 0 };

  const check = (name: string, x: number, z: number, radius: number): void => {
    const q = track.nearestInto(x, z, query);
    const clearance = q.dist - q.width / 2 - SHOULDER;
    if (clearance < worst.clearance) worst = { name, x, z, clearance, radius };
  };

  root.updateMatrixWorld(true);
  root.traverse((object) => {
    const mesh = object as THREE.Mesh & { isInstancedMesh?: boolean; count?: number };
    if (!mesh.isMesh && !mesh.isInstancedMesh) return;
    const family = mesh.name.split(':')[0] ?? '';
    const verge = family.startsWith('pine-verge');
    const outline = bodyOutline(mesh.geometry, verge ? VERGE_CANOPY : BODY_HEIGHT);
    if (!outline.length) return;

    if (mesh.isInstancedMesh) {
      const instanced = mesh as THREE.InstancedMesh;
      for (let i = 0; i < instanced.count; i++) {
        instanced.getMatrixAt(i, matrix);
        matrix.decompose(position, quaternion, scale);
        const spread = Math.max(Math.abs(scale.x), Math.abs(scale.z));
        for (const point of outline) {
          local.set(point.x * scale.x, 0, point.z * scale.z).applyQuaternion(quaternion);
          check(family, position.x + local.x, position.z + local.z, point.r * spread);
        }
      }
    } else {
      const vertex = new THREE.Vector3();
      for (const point of outline) {
        vertex.set(point.x, 0, point.z).applyMatrix4(mesh.matrixWorld);
        check(family, vertex.x, vertex.z, 0);
      }
    }
  });
  return worst;
}

interface Instance {
  family: string;
  x: number;
  y: number;
  z: number;
  scaleY: number;
  spread: number;
  geometry: THREE.BufferGeometry;
}

function instancesOf(root: THREE.Object3D): Instance[] {
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const out: Instance[] = [];
  root.updateMatrixWorld(true);
  root.traverse((object) => {
    const mesh = object as THREE.InstancedMesh;
    if (!mesh.isInstancedMesh) return;
    const family = mesh.name.split(':')[0] ?? '';
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, matrix);
      matrix.decompose(position, quaternion, scale);
      out.push({
        family,
        x: position.x,
        y: position.y,
        z: position.z,
        scaleY: Math.abs(scale.y),
        spread: Math.max(Math.abs(scale.x), Math.abs(scale.z)),
        geometry: mesh.geometry,
      });
    }
  });
  return out;
}

const farFamily = (family: string): boolean => family.endsWith('-far');

/** A "fir" family is the treeline, near or background. */
const firFamily = (family: string): boolean => family.startsWith('pine-');

/** The alpine verge families: plowed snowbanks and orange edge poles. */
const vergeFamily = (family: string): boolean =>
  family.startsWith('snowbank') || family.startsWith('marker-pole');

interface VergeSpec {
  x: number;
  y: number;
  z: number;
  r: number;
  kind: string;
  height: number;
  keep?: number;
}

/** The bank and pole colliders, in placement order, matched from their instances. */
function vergeColliders(item: Built): VergeSpec[] {
  const colliders = colliderSink(item.ctx);
  expect(colliders).not.toBeNull();
  return instancesOf(item.root)
    .filter((instance) => vergeFamily(instance.family))
    .map((instance) => {
      // Instance matrices live in a float32 buffer, so match with centimetre slack.
      const match = colliders!.list.find(
        (collider) => Math.abs(collider.x - instance.x) < 1e-2 && Math.abs(collider.z - instance.z) < 1e-2,
      );
      expect(match, `${instance.family} at (${instance.x.toFixed(1)}, ${instance.z.toFixed(1)})`).toBeDefined();
      const { x, y, z, r, kind, height, keep } = match!;
      return { x, y, z, r, kind, height, ...(keep === undefined ? {} : { keep }) };
    });
}

interface Window {
  from: number;
  span: number;
}

function arcAt(index: number): number {
  const point = ALPINE_TRACK.controlPoints[index];
  expect(point, `control point ${index}`).toBeDefined();
  return built.track.nearest(point!.x, point!.z).s;
}

function spanBetween(fromIndex: number, toIndex: number): Window {
  const from = arcAt(fromIndex);
  const to = arcAt(toIndex);
  return { from, span: (((to - from) % built.track.length) + built.track.length) % built.track.length };
}

function inWindow(s: number, window: Window): boolean {
  if (window.span <= 0) return false;
  const offset = (((s - window.from) % built.track.length) + built.track.length) % built.track.length;
  return offset <= window.span;
}

/** Arc distance from the nearest edge of a window; negative outside it. */
function insetFromEdge(s: number, window: Window): number {
  const offset = (((s - window.from) % built.track.length) + built.track.length) % built.track.length;
  return Math.min(offset, window.span - offset);
}

const SWITCHBACK_POINTS = [19, 27, 35, 46] as const;
const SWITCHBACK_HALF = 25;
const RUN_OFF_SLIDE = 25;

function centredWindow(index: number): Window {
  const from = (((arcAt(index) - SWITCHBACK_HALF) % built.track.length) + built.track.length) % built.track.length;
  return { from, span: SWITCHBACK_HALF * 2 };
}

function runOffWindow(): Window {
  const crest = [...jumpSpec].reverse().find((spec) => spec.kind === 'crest');
  expect(crest, 'alpine has cornice crests').toBeDefined();
  const road = spanBetween(crest!.point, 60);
  return { from: road.from, span: road.span + RUN_OFF_SLIDE };
}

/** Where the outside bank line opens: every switchback apex, the last ess flick, the run-off. */
function openWindows(): Window[] {
  return [...SWITCHBACK_POINTS.map((index) => centredWindow(index)), spanBetween(15, 17), runOffWindow()];
}

/**
 * The run-off the car lands in off the last cornice: from that crest through the
 * control point that leaves the final sweeper, plus the car's slide-out, resolved
 * through the track like the props do.
 */
function runOff(): (s: number) => boolean {
  const window = runOffWindow();
  // Two bends long, so an empty or reversed window is a bug in the derivation.
  expect(window.span).toBeGreaterThan(40);
  return (s) => inWindow(s, window);
}

/** Positive curvature turns left, so the outside of the bend is the right verge. */
function outsideOf(s: number): number {
  const curvature = built.track.sample(s).curvature;
  return Math.abs(curvature) < 1e-4 ? 0 : Math.sign(curvature);
}

function mean(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

describe('alpine props', () => {
  it('reports its budget and families', () => {
    const instances = instancesOf(built.root);
    const families = new Map<string, number>();
    let triangles = 0;
    let nearTriangles = 0;
    let meshes = 0;
    const query: TrackQuery = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const scale = new THREE.Vector3();

    built.root.traverse((object) => {
      const mesh = object as THREE.InstancedMesh;
      if (!mesh.isInstancedMesh) return;
      meshes += 1;
      const family = mesh.name.split(':')[0] ?? '';
      families.set(family, (families.get(family) ?? 0) + mesh.count);
      const perInstance = (mesh.geometry.getAttribute('position')?.count ?? 0) / 3;
      triangles += perInstance * mesh.count;
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix);
        matrix.decompose(position, quaternion, scale);
        const q = built.track.nearestInto(position.x, position.z, query);
        if (q.dist - q.width / 2 < 45) nearTriangles += perInstance;
      }
    });

    const screenTriangles = nearTriangles / (built.track.length / 70);
    console.log(
      `alpine: ${Math.round(triangles)} triangles (${Math.round(nearTriangles)} near-band, ` +
        `~${Math.round(screenTriangles)} per screen), ${instances.length} instances, ${meshes} tile meshes`,
    );
    console.log(`alpine families: ${[...families].map(([name, count]) => `${name}×${count}`).join(', ')}`);

    expect(instances.length, 'enough scenery for the fifth map').toBeGreaterThanOrEqual(1200);
    expect(triangles).toBeLessThanOrEqual(600_000);
    // The registration task's props budget is 40k visible triangles per screen.
    expect(screenTriangles).toBeLessThanOrEqual(40_000);
    expect(meshes).toBeLessThanOrEqual(450);

    // Every reused family is represented.
    for (const family of ['pine-0', 'pine-far-0', 'boulder', 'boulder-far', 'outcrop']) {
      expect(families.get(family) ?? 0, family).toBeGreaterThan(0);
    }
    expect(families.get('chevron') ?? 0).toBeGreaterThan(0);
    expect(families.get('crowd-0') ?? 0).toBeGreaterThan(0);
    expect(families.get('jump-board') ?? 0).toBeGreaterThan(0);
    // Both new verge families, and both bank shapes, make it into the world.
    for (const family of ['snowbank-0', 'snowbank-1', 'marker-pole']) {
      expect(families.get(family) ?? 0, family).toBeGreaterThan(0);
    }
  });

  it('keeps the treeline in the valley and the rock up the slopes', () => {
    const instances = instancesOf(built.root);
    const firs = instances.filter((instance) => firFamily(instance.family));
    const rock = instances.filter(
      (instance) => instance.family.startsWith('boulder') || instance.family.startsWith('outcrop'),
    );

    const firHeights = firs.map((instance) => alpineBaseHeight(instance.x, instance.z));
    const rockHeights = rock.map((instance) => alpineBaseHeight(instance.x, instance.z));

    expect(firs.length).toBeGreaterThan(250);
    expect(rock.length).toBeGreaterThan(100);
    // Character: trees hold the low ground, boulders and outcrops take over higher up.
    expect(mean(firHeights)).toBeLessThan(mean(rockHeights) - 2);
    const aboveTreeline = firHeights.filter((height) => height > 12).length;
    // A handful of firs are pushed onto the bank by the sight-line pass.
    expect(aboveTreeline / firs.length).toBeLessThan(0.03);
  });

  it('leaves the road and its shoulder clear of prop bodies', () => {
    const worst = worstBodyClearance(built.root, built.track);
    expect(
      worst.clearance,
      `${worst.name} body at (${worst.x.toFixed(1)}, ${worst.z.toFixed(1)}), ` +
        `widest part ${worst.radius.toFixed(2)} m`,
    ).toBeGreaterThanOrEqual(-1e-2);
  });

  it('keeps every solid collider outside the road + shoulder', () => {
    const sink = colliderSink(built.ctx);
    expect(sink).not.toBeNull();
    const solids = sink!.list.filter((collider) => collider.kind === 'solid');
    expect(solids.length).toBeGreaterThan(0);

    const query: TrackQuery = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };
    let worst = { edge: Infinity, x: 0, z: 0, r: 0 };
    for (const collider of solids) {
      const q = built.track.nearestInto(collider.x, collider.z, query);
      const edge = q.dist - q.width / 2 - collider.r;
      if (edge < worst.edge) worst = { edge, x: collider.x, z: collider.z, r: collider.r };
    }
    expect(
      worst.edge,
      `solid collider (r ${worst.r.toFixed(2)}) at (${worst.x.toFixed(1)}, ${worst.z.toFixed(1)}) ` +
        `reaches within ${worst.edge.toFixed(2)} m of the road edge`,
    ).toBeGreaterThanOrEqual(SHOULDER - 1e-2);
  });

  it('never lets a tall prop cover the road deck', () => {
    const query: TrackQuery = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };
    const offenders: string[] = [];
    let checked = 0;

    for (const instance of instancesOf(built.root)) {
      const top = propHeight(instance.geometry) * instance.scaleY;
      if (top <= SHORT_PROP_HEIGHT) continue;
      checked++;
      const spread = bodyRadius(instance.geometry, Infinity) * instance.spread;
      const q = built.track.nearestInto(instance.x, instance.z, query);
      if (q.dist - q.width / 2 > 200) continue;
      if (!coversRoad(instance.x, instance.z, top, built.track, VIEW_AWAY, spread, built.ctx.heightAt)) continue;
      offenders.push(
        `${instance.family} at (${instance.x.toFixed(1)}, ${instance.z.toFixed(1)}), ${top.toFixed(1)} m tall`,
      );
    }

    expect(checked).toBeGreaterThan(100);
    expect(
      offenders.length,
      `${offenders.length} tall props hide the deck: ${offenders.slice(0, 8).join('; ')}`,
    ).toBe(0);
  });

  it('keeps background props at 24 triangles or fewer with no shadow', () => {
    let seen = 0;
    built.root.traverse((object) => {
      const mesh = object as THREE.InstancedMesh;
      if (!mesh.isInstancedMesh) return;
      const family = mesh.name.split(':')[0] ?? '';
      if (!farFamily(family)) return;
      seen++;
      const triangles = (mesh.geometry.getAttribute('position')?.count ?? 0) / 3;
      expect(triangles, family).toBeLessThanOrEqual(24);
      expect(mesh.castShadow, family).toBe(false);
    });
    expect(seen).toBeGreaterThan(0);
  });

  it('keeps the near treatment inside the near band', () => {
    const query: TrackQuery = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };
    const offenders: string[] = [];
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const nearFamilies = new Set(['pine-0', 'pine-1', 'pine-2', 'pine-verge-0', 'pine-verge-1', 'boulder', 'outcrop']);
    built.root.traverse((object) => {
      const mesh = object as THREE.InstancedMesh;
      if (!mesh.isInstancedMesh) return;
      const family = mesh.name.split(':')[0] ?? '';
      if (!mesh.castShadow && !nearFamilies.has(family)) return;
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix);
        matrix.decompose(position, quaternion, scale);
        const q = built.track.nearestInto(position.x, position.z, query);
        const edge = q.dist - q.width / 2;
        if (edge <= NEAR_EDGE + 1) continue;
        if (mesh.castShadow) offenders.push(`${family} casts a shadow ${edge.toFixed(1)} m out`);
        else offenders.push(`${family} keeps its full model ${edge.toFixed(1)} m out`);
      }
    });
    expect(offenders).toEqual([]);
  });

  it('lines the verge with smashable snowbanks and marker poles', () => {
    const instances = instancesOf(built.root);
    const banks = instances.filter((instance) => instance.family.startsWith('snowbank'));
    const poles = instances.filter((instance) => instance.family.startsWith('marker-pole'));
    // "Be generous along the verge": banks, not a rare decoration.
    expect(banks.length).toBeGreaterThan(250);
    expect(poles.length).toBeGreaterThan(100);

    const query: TrackQuery = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };
    for (const instance of instances.filter((item) => vergeFamily(item.family))) {
      const q = built.track.nearestInto(instance.x, instance.z, query);
      const edge = q.dist - q.width / 2;
      // Near enough for the car to hit, and the origin is past the shoulder ribbon.
      expect(edge, instance.family).toBeLessThan(9);
      expect(edge, instance.family).toBeGreaterThan(SHOULDER);
      // Ground cover by design, so no sight-line pass has to move a marker off the edge.
      const top = propHeight(instance.geometry) * instance.scaleY;
      expect(top, `${instance.family} at ${top.toFixed(2)} m`).toBeLessThanOrEqual(SHORT_PROP_HEIGHT);
    }
  });

  it('leaves the outside verge open through the run-off after the last cornice', () => {
    const inWindow = runOff();

    const query: TrackQuery = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };
    let inside = 0;
    const offenders: string[] = [];
    for (const instance of instancesOf(built.root).filter((item) => item.family.startsWith('snowbank'))) {
      const q = built.track.nearestInto(instance.x, instance.z, query);
      if (!inWindow(q.s)) continue;
      const side = Math.sign(q.lateral);
      if (side === 0) continue;
      if (side === outsideOf(q.s)) {
        offenders.push(
          `${instance.family} on the outside at s ${q.s.toFixed(1)}, lateral ${q.lateral.toFixed(2)}`,
        );
      } else {
        inside++;
      }
    }
    expect(offenders, `banks still close the run-off: ${offenders.slice(0, 8).join('; ')}`).toEqual([]);
    // The inside of the sweeper still gets its banks, so this is a run-off, not a gap.
    expect(inside).toBeGreaterThan(0);
  });

  it('lets flat-out fall off the switchbacks', () => {
    const windows = openWindows();
    // A mis-indexed control point would leave a window short, and the pass below vacuous.
    for (const window of windows) expect(window.span).toBeGreaterThan(30);
    for (const index of SWITCHBACK_POINTS) {
      const blur = Math.abs(built.track.sample(arcAt(index)).curvature);
      expect(blur, `control point ${index} is a bend`).toBeGreaterThan(1 / 40);
    }

    const query: TrackQuery = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };
    const outside: string[] = [];
    let inside = 0;
    for (const instance of instancesOf(built.root).filter((item) => item.family.startsWith('snowbank'))) {
      const q = built.track.nearestInto(instance.x, instance.z, query);
      if (!windows.some((window) => inWindow(q.s, window))) continue;
      const side = Math.sign(q.lateral);
      if (side === 0) continue;
      if (side === outsideOf(q.s)) {
        outside.push(`${instance.family} on the outside at s ${q.s.toFixed(1)}, lateral ${q.lateral.toFixed(2)}`);
      } else {
        inside++;
      }
    }
    expect(outside, `banks still close the outside: ${outside.slice(0, 8).join('; ')}`).toEqual([]);
    // The inside of each bend still gets its banks, so these are openings, not voids.
    expect(inside).toBeGreaterThan(0);
  });

  it('sets the chevrons in the open windows back past the verge', () => {
    const windows = openWindows();
    const query: TrackQuery = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };
    const offences: string[] = [];
    let checked = 0;
    for (const instance of instancesOf(built.root).filter((item) => item.family === 'chevron')) {
      const q = built.track.nearestInto(instance.x, instance.z, query);
      // A board within 12 m of a window edge may still belong to the ordinary verge.
      if (!windows.some((window) => insetFromEdge(q.s, window) > 12)) continue;
      if (Math.sign(q.lateral) !== outsideOf(q.s)) continue;
      checked++;
      const edge = q.dist - q.width / 2;
      if (edge < SHOULDER + 4) {
        offences.push(`chevron at s ${q.s.toFixed(1)} stands ${edge.toFixed(2)} m past the road edge`);
      }
    }
    expect(checked, 'the open windows still carry outside chevrons').toBeGreaterThan(4);
    expect(offences, `chevrons still catch a car running wide: ${offences.slice(0, 8).join('; ')}`).toEqual([]);
  });

  it('keeps the run-off clear of marker poles, which the car clips as it slides', () => {
    const inWindow = runOff();
    const query: TrackQuery = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };
    const offenders: string[] = [];
    for (const instance of instancesOf(built.root).filter((item) => item.family.startsWith('marker-pole'))) {
      const q = built.track.nearestInto(instance.x, instance.z, query);
      if (inWindow(q.s)) {
        offenders.push(`marker pole at s ${q.s.toFixed(1)}, lateral ${q.lateral.toFixed(2)}`);
      }
    }
    expect(offenders, `poles still stand in the run-off: ${offenders.slice(0, 8).join('; ')}`).toEqual([]);
  });

  it('makes every snowbank and marker pole a smash collider', () => {
    const sink = colliderSink(built.ctx);
    expect(sink).not.toBeNull();
    const colliders = sink!.list;
    const verge = instancesOf(built.root).filter((instance) => vergeFamily(instance.family));
    expect(verge.length).toBeGreaterThan(300);

    for (const instance of verge) {
      const smash = colliders.find(
        (collider) =>
          collider.kind === 'smash' &&
          Math.abs(collider.x - instance.x) < 0.2 &&
          Math.abs(collider.z - instance.z) < 0.2,
      );
      expect(
        smash,
        `${instance.family} at (${instance.x.toFixed(1)}, ${instance.z.toFixed(1)}) has no smash collider`,
      ).toBeDefined();
    }
  });

  it('lays the banks and poles from a stream of their own', () => {
    // A thousand extra draws on the shared stream stand in for a rock or fir edit
    // that changes how many numbers those builders consume.
    const shifted = buildAlpineShifted(1_000);

    expect(vergeColliders(built).length).toBeGreaterThan(300);
    expect(vergeColliders(shifted)).toEqual(vergeColliders(built));
  });

  it('does not throw on a different, smaller track', () => {
    const circle: TrackDef = {
      controlPoints: Array.from({ length: 10 }, (_, i) => {
        const angle = (i / 10) * Math.PI * 2;
        return { x: Math.cos(angle) * 70, z: Math.sin(angle) * 70, y: Math.sin(angle * 3) * 2 };
      }),
      defaultWidth: 9,
    };
    const track = createTrack(circle);
    const ground = createGround(alpine.terrain, track);
    const ctx = propContext(alpine, track, ground);
    const root = buildAlpineProps(ctx);
    const query: TrackQuery = { s: 0, dist: 0, lateral: 0, roadY: 0, width: 0 };
    let instances = 0;
    let minEdge = Infinity;
    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    root.traverse((object) => {
      const mesh = object as THREE.InstancedMesh;
      if (!mesh.isInstancedMesh) return;
      instances += mesh.count;
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix);
        matrix.decompose(position, quaternion, scale);
        const q = track.nearestInto(position.x, position.z, query);
        minEdge = Math.min(minEdge, q.dist - q.width / 2);
      }
    });
    expect(instances).toBeGreaterThan(0);
    expect(minEdge).toBeGreaterThan(-0.05);
  });

  it('is deterministic for a seed', () => {
    const count = (root: THREE.Object3D): number => {
      let total = 0;
      root.traverse((object) => {
        const mesh = object as THREE.InstancedMesh;
        if (mesh.isInstancedMesh) total += mesh.count;
      });
      return total;
    };
    const again = buildAlpine();
    expect(count(again.root)).toBe(count(built.root));
    expect(again.root.children.map((child) => child.children.length)).toEqual(
      built.root.children.map((child) => child.children.length),
    );
  });
});
