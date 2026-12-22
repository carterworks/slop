import type { GameView } from "@farm/sim"
import type { Component } from "solid-js"
import type { JSX } from "@solidjs/web"

/**
 * The game is a fake browser. The shell (tabs, address bar, toolbar, mobile chrome) renders
 * one site per tab; sites never render browser chrome themselves. Each site lives in
 * `src/sites/<id>/` and scopes ALL of its CSS under its root class `.site-<id>` (own fonts,
 * palette, spacing) so the sites stay visually distinct and never leak styles into each other.
 */
export const SITE_IDS = ["newtab", "zoomail", "playcash", "bank", "autotap-shop", "autotap"] as const

export type SiteId = (typeof SITE_IDS)[number]

export function isSiteId(value: string): value is SiteId {
  return (SITE_IDS as readonly string[]).includes(value)
}

/** Where a link points: a site plus an optional site-internal path (e.g. "cashout", "inbox/em_3"). */
export interface SiteTarget {
  readonly site: SiteId
  /** No leading slash. May carry a query ("search?q=cats"); the site owns its grammar. */
  readonly path?: string
}

export interface SiteProps {
  /** Site-internal path of this tab, "" for the site's home. */
  readonly path: string
  /** Navigate this tab (same site or another site). */
  readonly navigate: (target: SiteTarget) => void
  /** Open a target in a new tab and focus it. */
  readonly openTab: (target: SiteTarget) => void
  /** Another site's programmatic favicon, for start-page bookmark tiles. */
  readonly faviconFor: (site: SiteId) => JSX.Element
}

export interface SiteDef {
  readonly id: SiteId
  /** Shown in the address bar, e.g. "playcash.win". */
  readonly host: string
  /** Tab title for a path. */
  readonly title: (path: string) => string
  /** false → "Not secure" in the address bar. */
  readonly secure: boolean
  /** Tiny programmatic favicon (inline SVG), rendered at 16×16. */
  readonly favicon: () => JSX.Element
  /** Whether the site is reachable yet (story gating); unreachable → the shell shows a fake DNS error page. */
  readonly reachable: (view: GameView) => boolean
  /** Lazy component; the shell wraps it in a Loading boundary. */
  readonly component: Component<SiteProps>
}
