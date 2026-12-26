import * as THREE from 'three';
import { rng } from '../core/math';
import { paint } from './kit';

const S = 1024;
const T = S / 4;

/** Cells of the leaf sheet, a 4 by 4 grid. Stems start at the bottom middle of a cell and grow up. */
export const LEAF = { fir: 0, spruce: 1, maple: 2, beard: 3, fern: 4 } as const;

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
    [LEAF.fir]: (c) => {
      const twig = (x: number, y: number, a: number, len: number, depth: number) => {
        const n = Math.round(len / 2.4);
        for (let i = 0; i <= n; i++) {
          const k = i / n;
          const px = x + Math.sin(a) * len * k;
          const py = y - Math.cos(a) * len * k;
          for (const s of [-1, 1]) blade(c, px, py, a + s * j(0.7, 1.15), j(7, 12) * (1 - k * 0.45), 1.5, 0, hsl(j(112, 150), j(18, 32), j(11, 25) + k * 8));
          if (depth && i % 4 === 2 && k < 0.92) for (const s of [-1, 1]) twig(px, py, a + s * j(0.75, 1.05), len * 0.46 * (1.05 - k), depth - 1);
        }
        c.strokeStyle = hsl(28, 26, 17);
        c.lineWidth = depth ? 3 : 1.4;
        c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.sin(a) * len, y - Math.cos(a) * len); c.stroke();
      };
      twig(T / 2, T - 2, 0, T * 0.93, 1);
      for (let i = 0; i < 9; i++) for (const s of [-1, 1]) twig(T / 2, T * (0.94 - i * 0.092), s * j(0.72, 1.02), T * (0.47 - i * 0.038), 0);
    },
    [LEAF.spruce]: (c) => {
      for (let i = 0; i < 26; i++) for (const s of [-1, 1]) {
        const y = T - 4 - i * 9.2;
        const len = T * 0.46 * (1 - i / 29) * j(0.8, 1.05);
        const a = s * j(1.02, 1.3);
        for (let k = 0; k < 1; k += 0.055) {
          const px = T / 2 + Math.sin(a) * len * k;
          const py = y - Math.cos(a) * len * k + k * k * 9;
          for (const q of [-1, 1]) blade(c, px, py, a + q * 0.75, j(7, 11), 1.4, 0, hsl(j(140, 172), j(14, 25), j(12, 24) + k * 8));
        }
      }
      c.fillStyle = hsl(25, 24, 15); c.fillRect(T / 2 - 1.5, 10, 3, T);
    },
    [LEAF.maple]: (c) => {
      for (let i = 0; i < 260; i++) {
        const a = j(0, 6.283);
        const d = Math.sqrt(r()) * T * 0.42;
        const x = T / 2 + Math.cos(a) * d;
        const y = T / 2 + Math.sin(a) * d;
        const size = j(9, 17);
        const color = hsl(j(82, 122), j(22, 40), j(14, 33));
        const turn = j(0, 6.28);
        for (let p = -2; p <= 2; p++) blade(c, x, y, turn + p * 0.62, size * (1 - Math.abs(p) * 0.16), 3.3, 0, color);
      }
    },
    [LEAF.beard]: (c) => {
      // Caught all along the twig, which is the bottom edge, and hanging in thin tails of every length.
      for (let i = 0; i < 120; i++) {
        const x = T * (0.06 + 0.88 * ((i * 0.618) % 1));
        const len = T * 0.96 * (0.16 + 0.84 * r() ** 1.7) * (1 - Math.abs(x / T - 0.5) * 0.9);
        const end = x + j(-14, 14);
        c.strokeStyle = hsl(j(92, 130), j(9, 19), j(28, 54));
        c.lineWidth = j(0.9, 2.3);
        c.beginPath(); c.moveTo(x, T);
        c.bezierCurveTo(x + j(-8, 8), T - len * 0.35, end + j(-9, 9), T - len * 0.7, end, T - len); c.stroke();
        for (let y = 8; y < len; y += 11) blade(c, x + (end - x) * (y / len) + j(-2, 2), T - y, j(-1.3, 1.3), j(4, 9) * (1 - (y / len) * 0.5), 1.1, 0, hsl(j(90, 128), 14, j(30, 52)));
      }
    },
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
