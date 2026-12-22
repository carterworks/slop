/**
 * Fixed-capacity ring of ground quads. Corners are stored as
 * [previousLeft, previousRight, nextRight, nextLeft] so each slot is one
 * upward-facing quad made of two triangles.
 */
export class QuadRing {
  readonly capacity: number;
  readonly positions: Float32Array;
  readonly birth: Float32Array;
  readonly dark: Float32Array;
  readonly indices: Uint32Array;
  count = 0;
  private cursor = 0;

  constructor(capacity: number) {
    this.capacity = capacity;
    this.positions = new Float32Array(capacity * 4 * 3);
    this.birth = new Float32Array(capacity * 4).fill(-1e9);
    this.dark = new Float32Array(capacity * 4);
    this.indices = new Uint32Array(capacity * 6);
    for (let i = 0; i < capacity; i++) {
      const v = i * 4;
      this.indices.set([v, v + 3, v + 2, v, v + 2, v + 1], i * 6);
    }
  }

  writeQuad(
    corners: ArrayLike<number>,
    birth: number,
    dark: number,
  ): number {
    const slot = this.cursor;
    const p = slot * 12;
    const b = slot * 4;
    for (let i = 0; i < 12; i++) this.positions[p + i] = corners[i];
    this.birth.fill(birth, b, b + 4);
    this.dark.fill(dark, b, b + 4);
    this.cursor = (slot + 1) % this.capacity;
    if (this.count < this.capacity) this.count++;
    return slot;
  }

  reset(): void {
    this.birth.fill(-1e9);
    this.cursor = 0;
    this.count = 0;
  }
}
