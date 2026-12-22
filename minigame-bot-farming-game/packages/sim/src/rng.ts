/**
 * Deterministic PRNG (sfc32). The ONLY source of randomness allowed in @farm/sim
 * (oxlint bans Math.random there). State is four uint32s so it can be saved.
 */
export interface Rng {
  /** Uniform in [0, 1). */
  next(): number
  /** Integer in [0, n). */
  int(n: number): number
  /** Uniform in [lo, hi). */
  range(lo: number, hi: number): number
  /** Independent child stream (e.g. one per device) derived from this one. */
  fork(): Rng
  state(): readonly [number, number, number, number]
}

export const createRng = (seed: number | readonly [number, number, number, number]): Rng => {
  let a: number, b: number, c: number, d: number
  if (typeof seed === "number") {
    a = 0x9e3779b9
    b = 0x243f6a88
    c = 0xb7e15162
    d = seed >>> 0
    for (let i = 0; i < 12; i++) raw()
  } else {
    ;[a, b, c, d] = seed
  }
  function raw(): number {
    a >>>= 0
    b >>>= 0
    c >>>= 0
    d >>>= 0
    let t = (a + b) | 0
    a = b ^ (b >>> 9)
    b = (c + (c << 3)) | 0
    c = (c << 21) | (c >>> 11)
    d = (d + 1) | 0
    t = (t + d) | 0
    c = (c + t) | 0
    return t >>> 0
  }
  const rng: Rng = {
    next: () => raw() / 4294967296,
    int: (n) => Math.floor((raw() / 4294967296) * n),
    range: (lo, hi) => lo + (raw() / 4294967296) * (hi - lo),
    fork: () => createRng([raw(), raw(), raw(), raw()]),
    state: () => [a >>> 0, b >>> 0, c >>> 0, d >>> 0],
  }
  return rng
}
