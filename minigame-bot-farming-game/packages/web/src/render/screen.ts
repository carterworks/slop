import type { GameId, ScreenRef } from "@farm/sim"
import { drawAd } from "./ad.ts"
import { drawFallback } from "./fallback.ts"
import type { GameRenderer, RenderOptions, RenderTheme } from "./types.ts"

type RendererMap = Partial<Record<GameId, GameRenderer>>

let renderers: RendererMap = {}
let loaded = false

interface InnerOptions {
  width: number
  height: number
  quality: "thumb" | "full"
  time: number
  theme: RenderTheme
}

/** Reused so drawing a frame allocates nothing for options. */
const inner: InnerOptions = { width: 0, height: 0, quality: "thumb", time: 0, theme: {} as RenderTheme }

/**
 * Renderers are written in a separate workstream. A glob keeps the import optional so the
 * shell still builds (using fallback art) while ./games/index.ts is missing.
 */
const modules = import.meta.glob("./games/index.ts")

export async function loadGameRenderers(): Promise<void> {
  if (loaded) return
  loaded = true
  const loader = modules["./games/index.ts"]
  if (!loader) return
  try {
    const module = (await loader()) as { gameRenderers?: RendererMap }
    if (module.gameRenderers) renderers = module.gameRenderers
  } catch (error) {
    console.warn("game renderers failed to load", error)
  }
}

export function drawScreen(ctx: CanvasRenderingContext2D, screen: ScreenRef, opts: RenderOptions): void {
  const { width, height } = opts
  ctx.fillStyle = opts.theme.bg
  ctx.fillRect(0, 0, width, height)

  const scale = Math.min(width / 90, height / 160)
  const dw = 90 * scale
  const dh = 160 * scale
  ctx.save()
  try {
    ctx.translate((width - dw) / 2, (height - dh) / 2)
    ctx.beginPath()
    ctx.rect(0, 0, dw, dh)
    ctx.clip()
    inner.width = dw
    inner.height = dh
    inner.quality = opts.quality
    inner.time = opts.time
    inner.theme = opts.theme

    if (screen.phase === "ad" && screen.ad) drawAd(ctx, screen.ad, inner)
    else (renderers[screen.game] ?? drawFallback)(ctx, screen, inner)
  } finally {
    // A throwing renderer must not leak a clipped/translated transform into later canvases.
    ctx.restore()
  }
}

/** Device with no game assigned: a quiet standby screen instead of a blank canvas. */
export function drawStandby(ctx: CanvasRenderingContext2D, opts: RenderOptions, label: string): void {
  const { width, height, theme } = opts
  ctx.fillStyle = theme.bg
  ctx.fillRect(0, 0, width, height)
  ctx.strokeStyle = theme.muted
  ctx.globalAlpha = 0.35
  ctx.lineWidth = 1
  ctx.setLineDash([4, 6])
  ctx.strokeRect(10.5, 10.5, width - 21, height - 21)
  ctx.setLineDash([])
  ctx.globalAlpha = 1
  ctx.fillStyle = theme.muted
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.font = `600 ${Math.max(10, Math.round(width * 0.075))}px ui-sans-serif, system-ui, sans-serif`
  ctx.fillText(label, width / 2, height / 2)
}
