import type { ComponentType } from "react"

/**
 * Where an ad can run. Sizes are the IAB units of 2006:
 * banner 468x60, leaderboard 728x90, skyscraper 120x600, box 300x250,
 * popup (a fake pop-up window, about 400x300) and preroll (full game-stage
 * takeover shown before a BuxBonanza game, about 600x400).
 */
export type AdFormat = "banner" | "leaderboard" | "skyscraper" | "box" | "popup" | "preroll"

export const AD_SIZES: Record<AdFormat, { readonly width: number; readonly height: number }> = {
  banner: { width: 468, height: 60 },
  leaderboard: { width: 728, height: 90 },
  skyscraper: { width: 120, height: 600 },
  box: { width: 300, height: 250 },
  popup: { width: 400, height: 300 },
  preroll: { width: 600, height: 400 },
}

export interface AdProps {
  readonly format: AdFormat
  /** Call when the player clicks through: opens the advertiser's site in a new tab. */
  readonly click: () => void
}

/**
 * One advertiser's creative. Lives in src/ads/<id>/ad.tsx and is discovered
 * automatically. The component fills the slot (100% of the given size) and
 * decides what is clickable, so interactive ads (punch the monkey, shoot the
 * duck) can be real mini-games.
 */
export interface AdDefinition {
  /** Must equal the folder name (the registry checks). */
  readonly id: string
  /** The fake company running the ad, for the alt text and the Page Info log. */
  readonly advertiser: string
  /** Where a click goes. Any sim URL; unknown hosts show a parked domain, which is part of the joke. */
  readonly href: string
  readonly formats: readonly AdFormat[]
  /** Relative frequency; default 1. */
  readonly weight?: number
  readonly Ad: ComponentType<AdProps>
}

export function defineAd(ad: AdDefinition): AdDefinition {
  return ad
}
