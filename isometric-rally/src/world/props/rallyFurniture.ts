import * as THREE from 'three';
import { boxGeometry, cylinderGeometry, PropBuilder, ribbonGeometry, trs } from './kit';

export interface FurniturePalette {
  board: number;
  chevron: number;
  post: number;
  tape: number;
  tyre: number;
  tyreMark: number;
  /** Bright jacket colours for the spectator crowd. */
  jackets: number[];
  /** Jump warning board: face and chevron colours. */
  jumpBoard: number;
  jumpStripe: number;
  skin: number;
  trousers: number;
}

/**
 * Corner board: a striped, self-supporting panel plus a post. Stripes are baked
 * as vertex colours so one board stays at ~40 triangles.
 */
export function chevronGeometry(palette: FurniturePalette, stripes = 5): THREE.BufferGeometry {
  const b = new PropBuilder();
  const width = 1.7;
  const height = 0.62;
  const stripe = width / stripes;
  for (let i = 0; i < stripes; i++) {
    const x = -width / 2 + stripe * (i + 0.5);
    b.add(
      boxGeometry(stripe, height, 0.06),
      i % 2 === 0 ? palette.chevron : palette.board,
      trs(x, 0.72, 0, 0, 0, 0, 1, 1, 1),
    );
  }
  b.add(boxGeometry(0.12, 1.1, 0.12), palette.post, trs(-width / 2 + 0.15, 0.55, -0.02));
  b.add(boxGeometry(0.12, 1.1, 0.12), palette.post, trs(width / 2 - 0.15, 0.55, -0.02));
  return b.build();
}

/** Jump warning board: a yellow/black chevron pair on two posts. */
export function jumpBoardGeometry(palette: FurniturePalette): THREE.BufferGeometry {
  const b = new PropBuilder();
  const width = 1.1;
  const height = 0.8;
  b.add(boxGeometry(width, height, 0.06), palette.jumpBoard, trs(0, 0.95, 0));
  for (const side of [-1, 1]) {
    b.add(boxGeometry(0.24, height * 0.72, 0.02), palette.jumpStripe, trs(side * 0.24, 0.95, 0.04, 0, 0, side * 0.5));
    b.add(boxGeometry(0.12, 1.0, 0.12), palette.post, trs(side * (width / 2 - 0.12), 0.5, -0.05));
  }
  return b.build();
}

/** Slim marker post with a reflective band. */
export function tapePostGeometry(palette: FurniturePalette): THREE.BufferGeometry {
  const b = new PropBuilder();
  b.add(cylinderGeometry(0.05, 0.06, 0.95, 4, true), palette.post, trs(0, 0.48, 0));
  b.add(cylinderGeometry(0.062, 0.062, 0.14, 4, true), palette.tape, trs(0, 0.74, 0));
  return b.build();
}

export function tapeGeometry(palette: FurniturePalette, length = 3): THREE.BufferGeometry {
  const b = new PropBuilder();
  b.add(ribbonGeometry(length, 0.1), palette.tape, trs(0, 0.76, 0));
  return b.build();
}

/** Fence post for desert verges. */
export function fencePostGeometry(palette: FurniturePalette): THREE.BufferGeometry {
  const b = new PropBuilder();
  b.add(cylinderGeometry(0.07, 0.09, 1.05, 4, true), palette.post, trs(0, 0.52, 0));
  b.add(boxGeometry(0.16, 0.1, 0.16), palette.board, trs(0, 1.05, 0));
  return b.build();
}

/** Blocky spectator in a bright jacket, facing the road (+Z). */
export function spectatorGeometry(palette: FurniturePalette, rng: () => number, variant: number): THREE.BufferGeometry {
  const b = new PropBuilder();
  const jacket = palette.jackets[variant % palette.jackets.length]!;
  const height = 0.86 + rng() * 0.16;
  b.add(boxGeometry(0.34, height * 0.36, 0.22), palette.trousers, trs(0, height * 0.18, 0));
  b.add(boxGeometry(0.42, height * 0.4, 0.26), jacket, trs(0, height * 0.56, 0));
  b.add(boxGeometry(0.12, height * 0.28, 0.12), jacket, trs(-0.27, height * 0.55, 0.02));
  b.add(boxGeometry(0.12, height * 0.28, 0.12), jacket, trs(0.27, height * 0.55, 0.02));
  b.add(boxGeometry(0.22, 0.22, 0.22), palette.skin, trs(0, height * 0.88, 0));
  return b.build();
}

export function tyreStackGeometry(palette: FurniturePalette, count = 3): THREE.BufferGeometry {
  const b = new PropBuilder();
  for (let i = 0; i < count; i++) {
    b.add(cylinderGeometry(0.48, 0.48, 0.26, 8, true), palette.tyre, trs(0, 0.14 + i * 0.27, 0));
    if (i === count - 1) {
      b.add(cylinderGeometry(0.5, 0.5, 0.26, 8, true), palette.tyreMark, trs(0, 0.14 + i * 0.27 + 0.02, 0));
    }
  }
  return b.build();
}

/** Sun-bleached timber post, sometimes leaning, with a scrap of marker tape. */
export function bleachedPostGeometry(palette: FurniturePalette, rng: () => number): THREE.BufferGeometry {
  const b = new PropBuilder();
  const height = 1.1 + rng() * 0.7;
  const lean = (rng() - 0.5) * 0.3;
  b.add(boxGeometry(0.16, height, 0.16), palette.tape, trs(0, height / 2, 0, 0, rng() * 0.8, lean));
  b.add(boxGeometry(0.2, 0.18, 0.18), palette.post, trs(lean * height * 0.5, height * 0.86, 0, 0, 0, lean));
  if (rng() < 0.5) {
    b.add(boxGeometry(0.34, 0.22, 0.02), palette.chevron, trs(0.1, height * 0.7, 0.08, 0, rng() * 0.5, 0));
  }
  return b.build();
}
