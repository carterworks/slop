/**
 * Pure, serializable PRNG (mulberry32). Game states carry the seed so a game
 * is a deterministic function of (seed, inputs, elapsed time).
 */
export type Seed = number & { readonly __seed: unique symbol }

export const seedFrom = (n: number): Seed => (n >>> 0) as Seed

export const randomSeed = (): Seed => seedFrom(Math.floor(Math.random() * 2 ** 32))

export function next(seed: Seed): readonly [value: number, seed: Seed] {
  let t = (seed + 0x6d2b79f5) >>> 0
  const nextSeed = t as Seed
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return [((t ^ (t >>> 14)) >>> 0) / 4294967296, nextSeed]
}

export function int(seed: Seed, minInclusive: number, maxExclusive: number) {
  const [v, s] = next(seed)
  return [minInclusive + Math.floor(v * (maxExclusive - minInclusive)), s] as const
}

export function pick<T>(seed: Seed, items: readonly [T, ...T[]]): readonly [T, Seed] {
  const [i, s] = int(seed, 0, items.length)
  return [items[i] ?? items[0], s]
}

export function shuffle<T>(seed: Seed, items: readonly T[]): readonly [T[], Seed] {
  const out = [...items]
  let s = seed
  for (let i = out.length - 1; i > 0; i--) {
    const [j, s2] = int(s, 0, i + 1)
    s = s2
    const tmp = out[i] as T
    out[i] = out[j] as T
    out[j] = tmp
  }
  return [out, s]
}
