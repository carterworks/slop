import * as THREE from 'three';
import { bladeGeometry, coneGeometry, cylinderGeometry, PropBuilder, rockGeometry, trs } from './kit';

export interface PinePalette {
  trunk: number;
  dark: number;
  mid: number;
  light: number;
  /** Rock recipes for boulders; moss is the lichen accent. */
  rock: number;
  rockDark: number;
  moss: number;
}

/** Stacked open cones on a short trunk; each variant stays at or below 40 tris. */
function pine(variant: 0 | 1 | 2, palette: PinePalette): THREE.BufferGeometry {
  const profile = [
    { trunk: 1.9, tiers: [{ y: 1.7, r: 2.15, h: 2.9 }, { y: 3.2, r: 1.65, h: 2.6 }, { y: 4.6, r: 1.05, h: 2.3 }] },
    { trunk: 1.5, tiers: [{ y: 1.35, r: 1.7, h: 2.4 }, { y: 2.6, r: 1.25, h: 2.1 }, { y: 3.7, r: 0.8, h: 1.9 }] },
    { trunk: 1.1, tiers: [{ y: 1.0, r: 1.3, h: 1.9 }, { y: 1.95, r: 0.95, h: 1.7 }, { y: 2.8, r: 0.6, h: 1.5 }] },
  ][variant];

  const b = new PropBuilder();
  b.add(cylinderGeometry(0.16, 0.26, profile.trunk, 5, true), palette.trunk, trs(0, profile.trunk / 2, 0));
  const shades = [palette.dark, palette.mid, palette.light];
  profile.tiers.forEach((tier, i) => {
    b.add(coneGeometry(tier.r, tier.h, 6, true), shades[i]!, trs(0, tier.y + tier.h / 2, 0));
  });
  return b.build();
}

export function pineGeometries(palette: PinePalette): THREE.BufferGeometry[] {
  return [pine(0, palette), pine(1, palette), pine(2, palette)];
}

/** Background pine: two 5-sided open cones on a 4-sided trunk, 18 tris. */
function pineFar(variant: 0 | 1, palette: PinePalette): THREE.BufferGeometry {
  const profile = [
    { trunk: 1.8, tiers: [{ y: 1.5, r: 1.95, h: 3.6 }, { y: 3.7, r: 1.2, h: 3.1 }] },
    { trunk: 1.2, tiers: [{ y: 1.1, r: 1.35, h: 2.8 }, { y: 2.7, r: 0.85, h: 2.5 }] },
  ][variant];

  const b = new PropBuilder();
  b.add(cylinderGeometry(0.18, 0.3, profile.trunk, 4, true), palette.trunk, trs(0, profile.trunk / 2, 0));
  const shades = [palette.dark, palette.mid];
  profile.tiers.forEach((tier, i) => {
    b.add(coneGeometry(tier.r, tier.h, 5, true), shades[i]!, trs(0, tier.y + tier.h / 2, 0));
  });
  return b.build();
}

export function pineFarGeometries(palette: PinePalette): THREE.BufferGeometry[] {
  return [pineFar(0, palette), pineFar(1, palette)];
}

/** Bare, broken trunk with two stubby branches. */
export function snagGeometry(palette: PinePalette, rng: () => number): THREE.BufferGeometry {
  const b = new PropBuilder();
  const height = 3.4 + rng() * 1.6;
  b.add(cylinderGeometry(0.1, 0.3, height, 5, true), palette.trunk, trs(0, height / 2, 0));
  for (let i = 0; i < 2; i++) {
    const y = height * (0.45 + i * 0.3);
    const side = i % 2 === 0 ? 1 : -1;
    b.add(coneGeometry(0.11, 1.1, 4, true), palette.trunk, trs(side * 0.4, y, 0, 0, 0, side * -1.15));
  }
  return b.build();
}

export function logGeometry(palette: PinePalette, rng: () => number): THREE.BufferGeometry {
  const b = new PropBuilder();
  const length = 2.6 + rng() * 2.2;
  b.add(cylinderGeometry(0.34, 0.42, length, 6, false), palette.trunk, trs(0, 0.36, 0, 0, 0, Math.PI / 2));
  b.add(cylinderGeometry(0.3, 0.34, 0.5, 6, true), palette.trunk, trs(length * 0.32, 0.5, 0.15, 0, 0, 1.2));
  return b.build();
}

export function stumpGeometry(palette: PinePalette): THREE.BufferGeometry {
  const b = new PropBuilder();
  b.add(cylinderGeometry(0.34, 0.46, 0.7, 6, false), palette.trunk, trs(0, 0.35, 0));
  b.add(cylinderGeometry(0.36, 0.36, 0.08, 6, false), palette.mid, trs(0, 0.72, 0));
  return b.build();
}

/** Fan of thin blades; cheap ground cover that reads as fern at 270 px. */
export function fernGeometry(palette: PinePalette, rng: () => number): THREE.BufferGeometry {
  const b = new PropBuilder();
  const blades = 5;
  for (let i = 0; i < blades; i++) {
    const angle = (i / blades) * Math.PI * 2 + rng() * 0.4;
    const height = 0.55 + rng() * 0.35;
    b.add(
      bladeGeometry(0.22, height, 0.35),
      i % 2 === 0 ? palette.mid : palette.dark,
      trs(0, 0, 0, 0, angle, 0.35 + rng() * 0.25),
    );
  }
  return b.build();
}

export function bushGeometry(palette: PinePalette, rng: () => number): THREE.BufferGeometry {
  const b = new PropBuilder();
  const radius = 0.5 + rng() * 0.4;
  b.add(rockGeometry(rng, radius, 0.7, 0.3, 0), palette.mid, trs(0, radius * 0.55, 0));
  b.add(rockGeometry(rng, radius * 0.7, 0.7, 0.3, 0), palette.dark, trs(radius * 0.6, radius * 0.4, radius * 0.3));
  return b.build();
}

/** Small stack of mossy rocks for forest floors. */
export function forestBoulderGeometry(palette: PinePalette, rng: () => number): THREE.BufferGeometry {
  const b = new PropBuilder();
  const radius = 0.8 + rng() * 0.9;
  b.add(rockGeometry(rng, radius, 0.72, 0.32, 0), palette.rock, trs(0, radius * 0.4, 0));
  b.add(rockGeometry(rng, radius * 0.62, 0.7, 0.3, 0), palette.rockDark, trs(radius * 0.75, radius * 0.25, -radius * 0.4, 0, rng() * 3, 0.2));
  b.add(rockGeometry(rng, radius * 0.4, 0.6, 0.3, 0), palette.moss, trs(-radius * 0.7, radius * 0.5, radius * 0.3));
  return b.build();
}

/** Background log: one open-ended trunk, 12 tris, no branch. */
function logFarGeometry(palette: PinePalette, rng: () => number): THREE.BufferGeometry {
  const b = new PropBuilder();
  const length = 2.6 + rng() * 2.2;
  b.add(cylinderGeometry(0.34, 0.42, length, 6, true), palette.trunk, trs(0, 0.36, 0, 0, 0, Math.PI / 2));
  return b.build();
}

/** Background stump: one open-ended 6-sided drum, 12 tris. */
function stumpFarGeometry(palette: PinePalette): THREE.BufferGeometry {
  const b = new PropBuilder();
  b.add(cylinderGeometry(0.34, 0.46, 0.7, 6, true), palette.trunk, trs(0, 0.35, 0));
  return b.build();
}

/** Background boulder: one 20-tri lump instead of a three-rock stack. */
function forestBoulderFarGeometry(palette: PinePalette, rng: () => number): THREE.BufferGeometry {
  const b = new PropBuilder();
  const radius = 0.8 + rng() * 0.9;
  b.add(rockGeometry(rng, radius, 0.72, 0.32, 0), palette.rock, trs(0, radius * 0.4, 0));
  return b.build();
}

export function forestTreeDecorGeometries(rng: () => number, palette: PinePalette): {
  snag: THREE.BufferGeometry;
  log: THREE.BufferGeometry;
  logFar: THREE.BufferGeometry;
  stump: THREE.BufferGeometry;
  stumpFar: THREE.BufferGeometry;
  boulder: THREE.BufferGeometry;
  boulderFar: THREE.BufferGeometry;
} {
  return {
    snag: snagGeometry(palette, rng),
    log: logGeometry(palette, rng),
    logFar: logFarGeometry(palette, rng),
    stump: stumpGeometry(palette),
    stumpFar: stumpFarGeometry(palette),
    boulder: forestBoulderGeometry(palette, rng),
    boulderFar: forestBoulderFarGeometry(palette, rng),
  };
}
