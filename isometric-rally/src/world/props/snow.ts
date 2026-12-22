import * as THREE from 'three';
import { cylinderGeometry, PropBuilder, rockGeometry, trs } from './kit';

/** Snow and sign roles the two alpine verge families need. */
export interface SnowPalette {
  lit: number;
  mid: number;
  glint: number;
  /** Painted orange; the alpine table's only orange, so the hero keeps its livery. */
  orange: number;
  /** Solid key for the pole's dark bands. */
  dark: number;
  cap: number;
}

/**
 * Ground cover, deliberately: anything taller than 2 m would have to be moved out of the
 * road's sight line, and a road-edge marker has to stay on the road edge.
 */
export const MARKER_POLE_HEIGHT = 1.8;

/** One wind-packed lump, squashed and stretched along the verge. */
function mound(
  b: PropBuilder,
  rng: () => number,
  recipe: number,
  x: number,
  z: number,
  radius: number,
  squash: number,
  scaleX: number,
  scaleZ: number,
): void {
  b.add(
    rockGeometry(rng, radius, squash, 0.3, 0),
    recipe,
    trs(x, radius * squash - 0.1, z, 0, rng() * Math.PI, 0, scaleX, 1, scaleZ),
  );
}

/**
 * Low windrow of plowed snow for the verge. Two variants keep a long run of banks from
 * repeating: a three-lump windrow and a short, wind-scoured drift.
 */
export function snowBankGeometry(palette: SnowPalette, rng: () => number, variant = 0): THREE.BufferGeometry {
  const b = new PropBuilder();
  if (variant === 1) {
    mound(b, rng, palette.lit, -0.35, 0, 0.92, 0.58, 1.25, 0.95);
    mound(b, rng, palette.mid, 0.68, 0.1, 0.66, 0.54, 1.05, 0.85);
    mound(b, rng, palette.glint, 0.05, -0.3, 0.4, 0.44, 1.3, 0.85);
    return b.build();
  }
  // The plow's windrow: three lumps on one crest line, the ends lower than the middle.
  mound(b, rng, palette.lit, -1, 0.05, 0.8, 0.54, 1.15, 0.9);
  mound(b, rng, palette.lit, 0, -0.05, 0.94, 0.6, 1.2, 1);
  mound(b, rng, palette.lit, 1.02, 0.08, 0.78, 0.52, 1.15, 0.88);
  // A turned flank at the toe and a scoured crest break the silhouette into facets.
  mound(b, rng, palette.mid, 0.4, 0.5, 0.6, 0.48, 1.3, 0.9);
  mound(b, rng, palette.glint, -0.55, -0.42, 0.36, 0.42, 1.2, 0.8);
  return b.build();
}

/** Orange/black banded snow pole, paper-capped so the tip catches the light. */
export function markerPoleGeometry(palette: SnowPalette): THREE.BufferGeometry {
  const b = new PropBuilder();
  const bands = 6;
  const band = MARKER_POLE_HEIGHT / bands;
  for (let i = 0; i < bands; i++) {
    b.add(
      cylinderGeometry(0.055, 0.055, band, 4, true),
      i % 2 === 0 ? palette.orange : palette.dark,
      trs(0, band * (i + 0.5), 0),
    );
  }
  b.add(cylinderGeometry(0.06, 0.06, 0.13, 4, false), palette.cap, trs(0, MARKER_POLE_HEIGHT + 0.065, 0));
  return b.build();
}
