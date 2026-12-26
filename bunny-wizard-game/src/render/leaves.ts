import * as THREE from 'three';
import { rng } from '../core/math';
import { BOUGH, drawBough } from './boughs';
import { paint } from './kit';

const S = 1024;
const T = S / 4;

/** Cells of the leaf sheet, a 4 by 4 grid. Stems start at the bottom middle of a cell and grow up. */
export const LEAF = { maple: 2, beard: 3, fern: 4 } as const;

export const LEAF_GLSL = /* glsl */ `
uniform sampler2D uLeaf;
vec4 leaf(vec2 uv,float cell){ vec2 c=vec2(mod(cell,4.),floor(cell/4.)); return texture(uLeaf,(c+vec2(uv.x,1.-uv.y)*.97+.015)/4.); }
`;

type Ctx = CanvasRenderingContext2D;

const hsl = (h: number, s: number, l: number) => `hsl(${h} ${s}% ${l}%)`;

function blade(c: Ctx, x: number, y: number, a: number, len: number, wide: number, bend: number, color: string) {
  const ex = x + Math.sin(a) * len + bend * len;
  const ey = y - Math.cos(a) * len;
  const mx = x + Math.sin(a) * len * 0.5 - bend * len * 0.12;
  const my = y - Math.cos(a) * len * 0.55;
  const px = Math.cos(a) * wide;
  const py = Math.sin(a) * wide;
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(x - px, y - py);
  c.quadraticCurveTo(mx - px, my - py, ex, ey);
  c.quadraticCurveTo(mx + px, my + py, x + px, y + py);
  c.fill();
}

export function leafSheet(): THREE.Texture {
  const r = rng(77);
  const j = (a: number, b: number) => a + r() * (b - a);
  const cells: Record<number, (c: Ctx) => void> = {
    [LEAF.maple]: (c) => drawBough(c, BOUGH.leafy, 0.3, 0.8, T),
    [LEAF.beard]: (c) => drawBough(c, BOUGH.beard, 0, 1, T),
    [LEAF.fern]: (c) => {
      for (let i = 0; i < 25; i++) for (const s of [-1, 1]) {
        const k = i / 25;
        const y = T - 6 - k * (T - 14);
        const len = T * 0.44 * Math.sin(Math.PI * Math.min(1, 0.16 + k * 0.92)) ** 0.8;
        const a = s * (1.36 - k * 0.55);
        // A solid blade beneath the leaflets keeps the frond whole when it is seen small.
        blade(c, T / 2, y, a, len, 9 * (1 - k * 0.6), 0, hsl(j(104, 122), 34, j(15, 21)));
        for (let q = 0.05; q < 1; q += 0.085) for (const e of [-1, 1])
          blade(c, T / 2 + Math.sin(a) * len * q, y - Math.cos(a) * len * q, a + e * 1.05, 15 * (1 - q * 0.75) * (1 - k * 0.5), 4.4, 0, hsl(j(98, 124), j(30, 44), j(17, 29) + q * 8));
      }
      c.fillStyle = hsl(70, 34, 26); c.fillRect(T / 2 - 1.5, 6, 3, T);
    },
  };
  return paint([S, S], (c) => {
    for (const [cell, draw] of Object.entries(cells)) {
      const i = Number(cell);
      c.save();
      c.translate((i % 4) * T, Math.floor(i / 4) * T);
      c.beginPath(); c.rect(1, 1, T - 2, T - 2); c.clip();
      draw(c);
      c.restore();
    }
  });
}
