import { AD_DEFINITIONS } from "./registry.gen.ts"
import type { AdDefinition, AdFormat } from "./contract.ts"

export type AdId = keyof typeof AD_DEFINITIONS

const ADS: readonly AdDefinition[] = Object.entries(AD_DEFINITIONS).map(([folder, ad]) => {
  if (ad.id !== folder)
    throw new Error(`src/ads/${folder}/ad.tsx has id "${ad.id}"; it must be "${folder}"`)
  return ad
})

export const allAds = (): readonly AdDefinition[] => ADS

export const adsFor = (format: AdFormat): readonly AdDefinition[] =>
  ADS.filter((a) => a.formats.includes(format))

/** Weighted pick from a number in [0, 1). Deterministic so a seeded slot always shows the same ad. */
export function pickAd(format: AdFormat, roll: number): AdDefinition | null {
  const pool = adsFor(format)
  const total = pool.reduce((n, a) => n + (a.weight ?? 1), 0)
  let target = roll * total
  for (const ad of pool) {
    target -= ad.weight ?? 1
    if (target < 0) return ad
  }
  return pool.at(-1) ?? null
}
