import type { AdView, ScreenRef } from "@farm/sim"

export interface RenderOptions {
  /** Canvas size in CSS pixels (the context is already scaled for devicePixelRatio). */
  readonly width: number
  readonly height: number
  /** "thumb": device-wall tile, draw cheaply (no particles/shadows). "full": focused view. */
  readonly quality: "thumb" | "full"
  /** Wall-clock ms, for cosmetic animation only. */
  readonly time: number
  readonly theme: RenderTheme
}

export interface RenderTheme {
  readonly dark: boolean
  readonly bg: string
  readonly fg: string
  readonly muted: string
  readonly accent: string
  readonly good: string
  readonly bad: string
}

/**
 * Draws one game's "game" and "over" phases into a 9:16 area filling the canvas.
 * Must not allocate per frame beyond trivial temporaries; keep cosmetic state (e.g.
 * particles) in a module-level pool keyed by nothing that grows unbounded.
 */
export type GameRenderer = (ctx: CanvasRenderingContext2D, screen: ScreenRef, opts: RenderOptions) => void

/** Draws the procedural ad creative for the "ad" phase. */
export type AdRenderer = (ctx: CanvasRenderingContext2D, ad: AdView, opts: RenderOptions) => void
