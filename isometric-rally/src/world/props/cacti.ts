import * as THREE from 'three';
import { bladeGeometry, boxGeometry, cylinderGeometry, PropBuilder, rockGeometry, trs } from './kit';

export interface DesertPalette {
  cactus: number;
  cactusDark: number;
  cactusLight: number;
  flower: number;
  shrub: number;
  shrubDry: number;
  rock: number;
  rockDark: number;
  sandstone: number;
  sandstoneLight: number;
}

/** Saguaro: ribbed trunk plus two or three raised arms. */
export function saguaroGeometry(palette: DesertPalette, rng: () => number): THREE.BufferGeometry {
  const b = new PropBuilder();
  const height = 3.4 + rng() * 2.6;
  const radius = 0.32 + rng() * 0.12;
  b.add(cylinderGeometry(radius * 0.85, radius, height, 6, false), palette.cactus, trs(0, height / 2, 0));
  b.add(cylinderGeometry(radius * 0.8, radius * 0.6, 0.28, 6, true), palette.cactusLight, trs(0, height + 0.12, 0));

  const arms = 2 + (rng() > 0.55 ? 1 : 0);
  for (let i = 0; i < arms; i++) {
    const y = height * (0.36 + i * 0.17);
    const angle = (i / arms) * Math.PI * 2 + rng() * 0.8;
    const dir = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
    const reach = 0.7 + rng() * 0.4;
    const elbow = y + 0.45;
    b.add(
      cylinderGeometry(radius * 0.55, radius * 0.6, reach, 5, false),
      palette.cactusDark,
      trs(dir.x * reach * 0.5, y, dir.z * reach * 0.5, Math.PI / 2, -angle, 0),
    );
    b.add(
      cylinderGeometry(radius * 0.5, radius * 0.55, 1.1 + rng() * 0.9, 5, true),
      palette.cactus,
      trs(dir.x * reach, elbow + 0.45, dir.z * reach, 0, 0, 0),
    );
  }
  if (rng() > 0.6) {
    b.add(rockGeometry(rng, 0.16, 0.8, 0.3, 0), palette.flower, trs(0, height + 0.34, 0));
  }
  return b.build();
}

/** Background saguaro: open 5-sided trunk and two 3-sided stub arms, 22 tris. */
export function saguaroFarGeometry(palette: DesertPalette, rng: () => number): THREE.BufferGeometry {
  const b = new PropBuilder();
  const height = 3.4 + rng() * 2.6;
  const radius = 0.34;
  b.add(cylinderGeometry(radius * 0.85, radius, height, 5, true), palette.cactus, trs(0, height / 2, 0));
  for (let i = 0; i < 2; i++) {
    const y = height * (0.42 + i * 0.18);
    const angle = (i / 2) * Math.PI * 2 + rng() * 0.8;
    b.add(
      cylinderGeometry(radius * 0.5, radius * 0.55, 1.5, 3, true),
      palette.cactusDark,
      trs(Math.cos(angle) * 0.55, y + 0.55, Math.sin(angle) * 0.55),
    );
  }
  return b.build();
}

/** Barrel cactus: squashed ribbed drum with a crown of spines. */
export function barrelCactusGeometry(palette: DesertPalette, rng: () => number): THREE.BufferGeometry {
  const b = new PropBuilder();
  const radius = 0.4 + rng() * 0.22;
  const height = 0.7 + rng() * 0.5;
  b.add(cylinderGeometry(radius * 0.72, radius, height, 8, false), palette.cactus, trs(0, height / 2, 0));
  b.add(cylinderGeometry(radius * 0.2, radius * 0.72, height * 0.28, 8, true), palette.cactusLight, trs(0, height * 1.12, 0));
  for (let i = 0; i < 3; i++) {
    const angle = rng() * Math.PI * 2;
    b.add(
      bladeGeometry(0.1, 0.34, 0.08),
      palette.flower,
      trs(Math.cos(angle) * radius * 0.4, height * 1.2, Math.sin(angle) * radius * 0.4, 0, angle, 0.4),
    );
  }
  return b.build();
}

export function dryShrubGeometry(palette: DesertPalette, rng: () => number): THREE.BufferGeometry {
  const b = new PropBuilder();
  const blades = 6;
  for (let i = 0; i < blades; i++) {
    const angle = (i / blades) * Math.PI * 2 + rng() * 0.6;
    const height = 0.32 + rng() * 0.42;
    b.add(
      bladeGeometry(0.12, height, 0.22 + rng() * 0.2),
      i % 3 === 0 ? palette.shrubDry : palette.shrub,
      trs(0, 0, 0, 0, angle, 0.6 + rng() * 0.5),
    );
  }
  return b.build();
}

export function desertRockGeometry(palette: DesertPalette, rng: () => number): THREE.BufferGeometry {
  const b = new PropBuilder();
  const radius = 0.7 + rng() * 1.1;
  b.add(rockGeometry(rng, radius, 0.6, 0.34, 0), palette.rock, trs(0, radius * 0.3, 0));
  b.add(rockGeometry(rng, radius * 0.55, 0.7, 0.3, 0), palette.rockDark, trs(radius * 0.7, radius * 0.2, radius * 0.5, 0, rng() * 3, 0.2));
  return b.build();
}

/** Background boulder: one 20-tri lump, no second rock. */
export function desertRockFarGeometry(palette: DesertPalette, rng: () => number): THREE.BufferGeometry {
  const b = new PropBuilder();
  const radius = 0.8 + rng() * 1.0;
  b.add(rockGeometry(rng, radius, 0.6, 0.34, 0), palette.rock, trs(0, radius * 0.3, 0));
  return b.build();
}

/**
 * Sandstone formation: a stack of tapered slabs, optionally bridged into an arch.
 * Deliberately tall enough to sit between the camera and the car.
 */
export function formationGeometry(palette: DesertPalette, rng: () => number, arch: boolean): THREE.BufferGeometry {
  const b = new PropBuilder();
  const slabs = 3 + Math.floor(rng() * 3);
  let y = 0;
  let offsetX = 0;
  let offsetZ = 0;
  const base = 1.5 + rng() * 1.4;
  for (let i = 0; i < slabs; i++) {
    const height = 1.1 + rng() * 1.6;
    const radius = base * (1 - i * 0.13) * (0.85 + rng() * 0.3);
    b.add(
      cylinderGeometry(radius * 0.85, radius, height, 6 + (i % 2), false),
      i % 2 === 0 ? palette.sandstone : palette.sandstoneLight,
      trs(offsetX, y + height / 2, offsetZ, 0, rng() * 1.2, (rng() - 0.5) * 0.12),
    );
    y += height * 0.92;
    offsetX += (rng() - 0.5) * 0.6;
    offsetZ += (rng() - 0.5) * 0.6;
  }
  if (arch) {
    const span = base * 1.9;
    b.add(
      cylinderGeometry(base * 0.5, base * 0.62, span, 6, false),
      palette.sandstoneLight,
      trs(span / 2, y - 0.4, 0, 0, 0, Math.PI / 2),
    );
    b.add(cylinderGeometry(base * 0.55, base * 0.7, 2.4, 6, false), palette.sandstone, trs(span, 0, 0.2));
    b.add(rockGeometry(rng, base * 0.7, 0.55, 0.25, 0), palette.sandstoneLight, trs(span * 0.5, y + 0.1, 0));
  }
  return b.build();
}

/**
 * Free-standing arch built to span the road: two piers `span` apart with a lintel
 * whose underside stays at least `clearance` above the placement height.
 */
export function roadArchGeometry(
  palette: DesertPalette,
  rng: () => number,
  span: number,
  clearance: number,
): THREE.BufferGeometry {
  const b = new PropBuilder();
  const legRadius = 1.2 + rng() * 0.4;
  const pierTop = clearance + 1.1;
  const rise = 1.7;
  const thickness = 1.7;

  for (const side of [-1, 1]) {
    const height = pierTop + 3.2;
    b.add(
      cylinderGeometry(legRadius * 0.8, legRadius, height, 7, false),
      palette.sandstone,
      trs((side * span) / 2, height / 2 - 3.2, 0, 0, rng() * 0.6, (rng() - 0.5) * 0.08),
    );
    b.add(
      cylinderGeometry(legRadius * 1.3, legRadius * 1.5, 1.7, 7, false),
      palette.sandstoneLight,
      trs((side * span) / 2, -0.55, 0),
    );
    b.add(
      rockGeometry(rng, legRadius * 0.9, 0.7, 0.3, 0),
      palette.sandstoneLight,
      trs((side * span) / 2 + side * 0.5, 1.3, 0.4, 0, rng() * 3, 0.3),
    );
  }

  const segments = 6;
  for (let i = 0; i < segments; i++) {
    const t0 = i / segments;
    const t1 = (i + 1) / segments;
    const x0 = -span / 2 + span * t0;
    const x1 = -span / 2 + span * t1;
    const y0 = pierTop + rise * Math.sin(Math.PI * t0);
    const y1 = pierTop + rise * Math.sin(Math.PI * t1);
    const length = Math.hypot(x1 - x0, y1 - y0) + 0.3;
    b.add(
      boxGeometry(length, thickness, thickness * 1.4),
      i % 2 === 0 ? palette.sandstone : palette.sandstoneLight,
      trs((x0 + x1) / 2, (y0 + y1) / 2, 0, 0, 0, Math.atan2(y1 - y0, x1 - x0)),
    );
  }
  b.add(
    rockGeometry(rng, 1.5, 0.5, 0.3, 0),
    palette.sandstoneLight,
    trs(0, pierTop + rise + 0.55, 0.2, 0, rng() * 3, 0.4),
  );
  return b.build();
}

/** Small pebble cluster for the open sand between shrubs. */
export function pebbleGeometry(palette: DesertPalette, rng: () => number): THREE.BufferGeometry {
  const b = new PropBuilder();
  const count = 2 + Math.floor(rng() * 2);
  for (let i = 0; i < count; i++) {
    const radius = 0.16 + rng() * 0.22;
    const angle = rng() * Math.PI * 2;
    const reach = rng() * 0.5;
    b.add(
      rockGeometry(rng, radius, 0.6, 0.3, 0),
      i % 2 === 0 ? palette.rock : palette.rockDark,
      trs(Math.cos(angle) * reach, radius * 0.25, Math.sin(angle) * reach),
    );
  }
  return b.build();
}

/** Background pebble: one 20-tri lump instead of a 2-4 rock cluster. */
export function pebbleFarGeometry(palette: DesertPalette, rng: () => number): THREE.BufferGeometry {
  const b = new PropBuilder();
  const radius = 0.2 + rng() * 0.22;
  b.add(rockGeometry(rng, radius, 0.6, 0.3, 0), palette.rock, trs(0, radius * 0.25, 0));
  return b.build();
}
