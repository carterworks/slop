import * as THREE from 'three';
import { CELL, ORIGIN_X, ORIGIN_Z, SIZE, SPAN, riverWidth, type Land } from '../world/land';
import { BOG, HOME_TRAIL, PASS_TRAIL, RIVER, SNOW_TRAIL, type Pt } from '../world/places';

const LANE_REACH = 8;
const LOW = -1;
const TALL = 4;
const HOLLOW = 8;
const BASIN = 60;

/** Reads what `lieOfLand` baked, given how xz runs across the screen: metres to the side of a trail, metres over the water nearby, and how sunken a place is. */
export const LIE_GLSL = /* glsl */ `
uniform sampler2D uLie;
struct Lie{ float side, above, hollow, basin; };
Lie lieAt(vec2 xz,vec2 dx,vec2 dy){
  vec4 a=textureGrad(uLie,landUv(xz),dx*${(1 / SPAN).toFixed(8)},dy*${(1 / SPAN).toFixed(8)});
  return Lie((a.r-.5)*${(2 * LANE_REACH).toFixed(1)},a.g*${TALL.toFixed(1)}+${LOW.toFixed(1)},(a.b-.5)*${HOLLOW.toFixed(1)},(a.a-.5)*${BASIN.toFixed(1)});
}
`;

function eachCell(x0: number, z0: number, x1: number, z1: number, visit: (at: number, x: number, z: number) => void) {
  const i0 = Math.max(0, Math.floor((x0 - ORIGIN_X) / CELL));
  const i1 = Math.min(SIZE - 1, Math.ceil((x1 - ORIGIN_X) / CELL));
  const j0 = Math.max(0, Math.floor((z0 - ORIGIN_Z) / CELL));
  const j1 = Math.min(SIZE - 1, Math.ceil((z1 - ORIGIN_Z) / CELL));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) visit(j * SIZE + i, ORIGIN_X + i * CELL, ORIGIN_Z + j * CELL);
}

/** `found` gets the signed distance from each cell to the line, how far along it that is, and the line's height there. */
function alongLine(line: readonly Pt[], reach: number, found: (at: number, side: number, t: number, y: number) => void) {
  const nearest = new Map<number, [number, number, number]>();
  for (let s = 1; s < line.length; s++) {
    const [ax, az, ay] = line[s - 1];
    const [bx, bz, by] = line[s];
    const [dx, dz] = [bx - ax, bz - az];
    eachCell(Math.min(ax, bx) - reach, Math.min(az, bz) - reach, Math.max(ax, bx) + reach, Math.max(az, bz) + reach, (at, x, z) => {
      const k = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
      const d = Math.hypot(x - ax - dx * k, z - az - dz * k);
      const best = nearest.get(at);
      if (d > reach || (best && Math.abs(best[0]) <= d)) return;
      nearest.set(at, [d * Math.sign((x - ax) * dz - (z - az) * dx || 1), (s - 1 + k) / (line.length - 1), ay + (by - ay) * k]);
    });
  }
  for (const [at, [side, t, y]] of nearest) found(at, side, t, y);
}

function blurred(from: Float32Array, radius: number): Float32Array {
  const pass = (src: Float32Array, step: number, row: number) => {
    const out = new Float32Array(src.length);
    for (let r = 0; r < SIZE; r++) {
      const at = (i: number) => src[r * row + Math.min(SIZE - 1, Math.max(0, i)) * step];
      let sum = 0;
      for (let i = -radius; i <= radius; i++) sum += at(i);
      for (let i = 0; i < SIZE; i++) {
        out[r * row + i * step] = sum / (2 * radius + 1);
        sum += at(i + radius + 1) - at(i - radius);
      }
    }
    return out;
  };
  return pass(pass(from, 1, SIZE), SIZE, 1);
}

export function lieOfLand(land: Land): THREE.DataTexture {
  const { height } = land;
  const data = new Uint8Array(SIZE * SIZE * 4);
  const byte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  const near = blurred(height, 3);
  const wide = blurred(height, 20);
  for (let at = 0; at < SIZE * SIZE; at++) {
    data[at * 4] = data[at * 4 + 1] = 255;
    data[at * 4 + 2] = byte(0.5 + (near[at] - height[at]) / HOLLOW);
    data[at * 4 + 3] = byte(0.5 + (wide[at] - height[at]) / BASIN);
  }
  const overWater = (at: number, level: number) => { data[at * 4 + 1] = Math.min(data[at * 4 + 1], byte((height[at] - level - LOW) / TALL)); };
  for (const trail of [HOME_TRAIL, SNOW_TRAIL, PASS_TRAIL])
    alongLine(trail, LANE_REACH, (at, side) => { data[at * 4] = byte(0.5 + side / (2 * LANE_REACH)); });
  alongLine(RIVER, 26, (at, side, t, y) => { if (Math.abs(side) < riverWidth(t) + 14) overWater(at, y); });
  const shore = BOG.r * 1.25;
  eachCell(BOG.x - shore, BOG.z - shore, BOG.x + shore, BOG.z + shore, (at, x, z) => { if (Math.hypot(x - BOG.x, z - BOG.z) < shore) overWater(at, BOG.level); });

  const t = new THREE.DataTexture(data, SIZE, SIZE);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}
