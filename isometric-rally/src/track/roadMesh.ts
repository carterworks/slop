import * as THREE from 'three';
import type { Biome, Track } from '../core/types';
import type { Ground } from './ground';
import { toonMaterial } from '../render/materials';
import { roleRecipe } from '../render/recipes';

const CHUNK = 60;
const ROW = 1;
const ROAD_SPLIT = 8;
const SHOULDER = 1.6;
const SHOULDER_SPLIT = 2;
const START_BAND = 1.5;
const CHEQUER = 8;
const RUT_HALF = 0.35;

interface Row {
  s: number;
  width: number;
  lat: Float64Array;
  y: Float64Array;
  x: Float64Array;
  z: Float64Array;
}

/**
 * The road is authored as flat recipe bands, not blended colours: rosette-grey deck,
 * a warm shoulder, warm ruts on the racing line, a K/paper start chequer and orange
 * timber across every kicker lip. The print pass suppresses its screens (the gameplay
 * surface stays flat) and inks its edges from the ROAD role, so it is the clearest
 * shape on the page.
 */
export function buildRoadMesh(biome: Biome, track: Track, ground: Ground): THREE.Group {
  const group = new THREE.Group();
  group.name = 'road';

  const print = biome.print;
  const deckRecipe = roleRecipe(print, 'road');
  const shoulderRecipe = roleRecipe(print, 'shoulder');
  const rutRecipe = roleRecipe(print, 'rut');
  const chequerDark = roleRecipe(print, 'chequerDark');
  const chequerLight = roleRecipe(print, 'chequerLight');
  const timber = roleRecipe(print, 'timber');
  const timberLight = roleRecipe(print, 'timberLight');

  const material = toonMaterial({ vertexColors: true, role: 'road' });
  // Units only: the old slope factor of -2 pushed the deck ~0.4 m toward the camera at
  // this view, which swallowed the contact shadow and the wheel bottoms.
  material.polygonOffset = true;
  material.polygonOffsetFactor = 0;
  material.polygonOffsetUnits = -2;

  const length = track.length;
  const columns = ROAD_SPLIT + 5;
  // Built lips: a timber band across the deck at each kicker, so the take-off edge reads
  // even though the car is already above the road by the time it is on screen.
  const lips = biome.track.controlPoints
    .filter((p) => p.jump)
    .map((p) => track.nearest(p.x, p.z).s)
    .sort((a, b) => a - b);
  const lipAt = (s: number): number => {
    let best = Infinity;
    for (const lip of lips) {
      const d = Math.abs(((s - lip + length * 1.5) % length) - length * 0.5);
      best = Math.min(best, d);
    }
    return best;
  };
  const roadStart = 2;
  const roadEnd = roadStart + ROAD_SPLIT;

  for (let chunkStart = 0; chunkStart < length - 1e-6; chunkStart += CHUNK) {
    const chunkEnd = Math.min(length, chunkStart + CHUNK);
    const steps: number[] = [];
    for (let s = chunkStart; s < chunkEnd - 1e-6; s += ROW) steps.push(s);
    if (chunkStart === 0) steps.push(START_BAND);
    steps.push(chunkEnd);
    steps.sort((a, b) => a - b);

    const rows: Row[] = [];
    for (const s of steps) {
      const sample = track.sample(s);
      const width = sample.width;
      const half = width / 2;
      const x = sample.pos.x;
      const z = sample.pos.z;
      const roadY = sample.pos.y + 0.02;

      const lat = new Float64Array(columns);
      const px = new Float64Array(columns);
      const pz = new Float64Array(columns);
      const py = new Float64Array(columns);

      lat[0] = -half - SHOULDER;
      lat[1] = -half - SHOULDER / SHOULDER_SPLIT;
      for (let k = 0; k <= ROAD_SPLIT; k++) {
        lat[roadStart + k] = -half + (k / ROAD_SPLIT) * width;
      }
      lat[roadEnd + 1] = half + SHOULDER / SHOULDER_SPLIT;
      lat[roadEnd + 2] = half + SHOULDER;

      for (let k = 0; k < columns; k++) {
        px[k] = x + sample.right.x * lat[k];
        pz[k] = z + sample.right.z * lat[k];
        if (k >= roadStart && k <= roadEnd) {
          py[k] = roadY;
        } else {
          const t = k === 0 || k === roadEnd + 2 ? 1 : 1 / SHOULDER_SPLIT;
          py[k] = roadY + (ground.heightAt(px[k], pz[k]) + 0.03 - roadY) * t;
        }
      }

      rows.push({ s, width, lat, y: py, x: px, z: pz });
    }

    const positions: number[] = [];
    const recipes: number[] = [];

    const pushFace = (quad: number[][], recipe: number): void => {
      positions.push(...quad[0], ...quad[1], ...quad[2], ...quad[0], ...quad[2], ...quad[3]);
      for (let k = 0; k < 6; k++) recipes.push(recipe);
    };

    for (let r = 0; r < rows.length - 1; r++) {
      const a = rows[r];
      const b = rows[r + 1];
      const sMid = (a.s + b.s) / 2;
      const widthMid = (a.width + b.width) / 2;
      const lipDistance = lipAt(sMid);

      for (let k = 0; k < columns - 1; k++) {
        const latMid = (a.lat[k] + a.lat[k + 1] + b.lat[k] + b.lat[k + 1]) / 4;
        let recipe = deckRecipe;

        if (sMid <= START_BAND && k >= roadStart && k < roadEnd) {
          const across = Math.min(CHEQUER - 1, Math.max(0, Math.floor(((latMid + widthMid / 2) / widthMid) * CHEQUER)));
          recipe = across % 2 === 0 ? chequerDark : chequerLight;
        } else if (k < roadStart || k > roadEnd - 1) {
          recipe = shoulderRecipe;
        } else {
          const rutOffset = 0.22 * widthMid;
          const rutDist = Math.min(Math.abs(latMid - rutOffset), Math.abs(latMid + rutOffset));
          if (rutDist < RUT_HALF * 2.2) recipe = rutRecipe;
        }

        if (k >= roadStart && k <= roadEnd && lipDistance < 1.6) {
          recipe = lipDistance < 0.8 ? timberLight : timber;
        }
        pushFace([
          [b.x[k], b.y[k], b.z[k]],
          [a.x[k], a.y[k], a.z[k]],
          [a.x[k + 1], a.y[k + 1], a.z[k + 1]],
          [b.x[k + 1], b.y[k + 1], b.z[k + 1]],
        ], recipe);
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('aRecipe', new THREE.Float32BufferAttribute(recipes, 1));
    geometry.setAttribute(
      'aStepBias',
      new THREE.Float32BufferAttribute(new Float32Array(recipes.length), 1),
    );
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'road-chunk';
    mesh.receiveShadow = true;
    mesh.castShadow = false;
    group.add(mesh);
  }

  return group;
}
