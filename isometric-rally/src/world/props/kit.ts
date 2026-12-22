import * as THREE from 'three';

/**
 * Collects low-poly parts (with a print recipe id each) and merges them into a
 * single flat-shaded geometry, so a whole prop family costs one draw call per
 * spatial tile. The geometry carries `aRecipe`/`aStepBias`, never RGB.
 */
export class PropBuilder {
  private positions: number[] = [];
  private recipes: number[] = [];

  add(geometry: THREE.BufferGeometry, recipe: number, matrix?: THREE.Matrix4): this {
    const g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    if (matrix) g.applyMatrix4(matrix);
    const position = g.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < position.count; i++) {
      this.positions.push(position.getX(i), position.getY(i), position.getZ(i));
      this.recipes.push(recipe);
    }
    g.dispose();
    return this;
  }

  get triangleCount(): number {
    return (this.positions.length / 9) | 0;
  }

  build(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('aRecipe', new THREE.Float32BufferAttribute(this.recipes, 1));
    geometry.setAttribute(
      'aStepBias',
      new THREE.Float32BufferAttribute(new Float32Array(this.recipes.length), 1),
    );
    geometry.computeVertexNormals();
    geometry.computeBoundingSphere();
    return geometry;
  }
}

export function trs(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx): THREE.Matrix4 {
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz));
  m.compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(sx, sy, sz));
  return m;
}

export function coneGeometry(radius: number, height: number, sides: number, openEnded = true): THREE.BufferGeometry {
  return new THREE.ConeGeometry(radius, height, sides, 1, openEnded);
}

export function cylinderGeometry(top: number, bottom: number, height: number, sides: number, openEnded = false): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(top, bottom, height, sides, 1, openEnded);
}

export function boxGeometry(width: number, height: number, depth: number): THREE.BufferGeometry {
  return new THREE.BoxGeometry(width, height, depth);
}

/**
 * Lumpy boulder: an icosahedron whose unique vertices are pushed around, then
 * squashed. Vertices are keyed by position because the source is non-indexed.
 */
export function rockGeometry(rng: () => number, radius = 1, squash = 0.75, rough = 0.35, detail = 0): THREE.BufferGeometry {
  const source = new THREE.IcosahedronGeometry(radius, detail);
  const geometry = source.index ? source.toNonIndexed() : source;
  const position = geometry.getAttribute('position') as THREE.BufferAttribute;
  const offsets = new Map<string, { x: number; y: number; z: number }>();
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    const key = `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`;
    let off = offsets.get(key);
    if (!off) {
      off = {
        x: 1 + (rng() * 2 - 1) * rough,
        y: 1 + (rng() * 2 - 1) * rough,
        z: 1 + (rng() * 2 - 1) * rough,
      };
      offsets.set(key, off);
    }
    position.setXYZ(i, x * off.x, y * off.y * squash, z * off.z);
  }
  position.needsUpdate = true;
  geometry.computeVertexNormals();
  return geometry;
}

/** Flat, slightly tapered blade used for grass, ferns and dry shrubs. */
export function bladeGeometry(width: number, height: number, bend: number): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  const hw = width / 2;
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [
        -hw, 0, 0, hw, 0, 0, bend, height, 0,
        hw, 0, 0, -hw, 0, 0, bend, height, 0,
      ],
      3,
    ),
  );
  geometry.computeVertexNormals();
  return geometry;
}

/** Thin horizontal ribbon (tape between posts); double sided via two faces. */
export function ribbonGeometry(length: number, height: number): THREE.BufferGeometry {
  const hw = length / 2;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    'position',
    new THREE.Float32BufferAttribute(
      [
        -hw, 0, 0, hw, 0, 0, hw, height, 0,
        -hw, 0, 0, hw, height, 0, -hw, height, 0,
        hw, 0, 0, -hw, 0, 0, -hw, height, 0,
        hw, 0, 0, -hw, height, 0, hw, height, 0,
      ],
      3,
    ),
  );
  geometry.computeVertexNormals();
  return geometry;
}

/** Slight per-instance colour variation, kept in linear space. */
export function tint(rng: () => number, base: THREE.ColorRepresentation, amount = 0.12): THREE.Color {
  const c = new THREE.Color(base);
  const k = 1 + (rng() * 2 - 1) * amount;
  return c.multiplyScalar(k);
}

/**
 * Widest horizontal reach of the geometry below `belowY`, in geometry units. Placement
 * code uses it so a prop's own body clears the road, not just its origin.
 */
export function bodyRadius(geometry: THREE.BufferGeometry, belowY = 3): number {
  const position = geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!position) return 0;
  let radius = 0;
  for (let i = 0; i < position.count; i++) {
    if (position.getY(i) >= belowY) continue;
    radius = Math.max(radius, Math.hypot(position.getX(i), position.getZ(i)));
  }
  return radius;
}

/** Top of the geometry above its origin, in geometry units. */
export function propHeight(geometry: THREE.BufferGeometry): number {
  const position = geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!position) return 0;
  let height = 0;
  for (let i = 0; i < position.count; i++) height = Math.max(height, position.getY(i));
  return height;
}
