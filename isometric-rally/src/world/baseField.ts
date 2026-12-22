/**
 * Bilinear sampling of a smooth, expensive function on a world-aligned lattice. The
 * terrain biomes are band-limited to well above the lattice spacing, so sampling them
 * once per node and interpolating is visually identical to evaluating per vertex and
 * removes the per-octave noise and control-point loops from the mesh build.
 */
export function createLatticeField(
  cell: number,
  raw: (x: number, z: number) => number,
): (x: number, z: number) => number {
  const nodes = new Map<number, number>();
  const key = (gx: number, gz: number): number => (gx + 1024) * 2048 + (gz + 1024);
  const node = (gx: number, gz: number): number => {
    const k = key(gx, gz);
    const cached = nodes.get(k);
    if (cached !== undefined) return cached;
    const value = raw(gx * cell, gz * cell);
    nodes.set(k, value);
    return value;
  };
  return (x, z) => {
    const gx = Math.floor(x / cell);
    const gz = Math.floor(z / cell);
    const fx = x / cell - gx;
    const fz = z / cell - gz;
    const h00 = node(gx, gz);
    const h10 = node(gx + 1, gz);
    const h01 = node(gx, gz + 1);
    const h11 = node(gx + 1, gz + 1);
    return h00 * (1 - fx) * (1 - fz) + h10 * fx * (1 - fz) + h01 * (1 - fx) * fz + h11 * fx * fz;
  };
}
