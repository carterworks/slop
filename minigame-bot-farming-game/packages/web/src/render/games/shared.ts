import { SCREEN_H, SCREEN_W } from "@farm/sim"
import type { ScreenRef } from "@farm/sim"
import type { RenderOptions } from "../types.ts"

export interface Palette {
  readonly field: string
  readonly fieldAlt: string
  readonly player: string
  readonly hazard: string
  readonly accent: string
  readonly ink: string
}

export const palette = (dark: boolean, field: string, fieldAlt: string, accent: string): Palette => ({
  field: dark ? field : fieldAlt,
  fieldAlt: dark ? fieldAlt : field,
  player: accent,
  hazard: dark ? "#f87171" : "#dc2626",
  accent,
  ink: dark ? "#e8edf7" : "#101823",
})

export const fitScale = (opts: RenderOptions): number => Math.min(opts.width / SCREEN_W, opts.height / SCREEN_H)

/** Fills the canvas, then maps the 90x160 virtual screen into it (letterboxed, 9:16). */
export const beginGame = (ctx: CanvasRenderingContext2D, opts: RenderOptions, background: string): number => {
  const scale = fitScale(opts)
  ctx.save()
  ctx.fillStyle = opts.theme.bg
  ctx.fillRect(0, 0, opts.width, opts.height)
  ctx.translate((opts.width - SCREEN_W * scale) / 2, (opts.height - SCREEN_H * scale) / 2)
  ctx.scale(scale, scale)
  ctx.beginPath()
  ctx.rect(0, 0, SCREEN_W, SCREEN_H)
  ctx.clip()
  ctx.fillStyle = background
  ctx.fillRect(0, 0, SCREEN_W, SCREEN_H)
  return scale
}

export const endGame = (ctx: CanvasRenderingContext2D): void => {
  ctx.restore()
}

export const clamp01 = (value: number): number => (value < 0 ? 0 : value > 1 ? 1 : value)

export const easeOutCubic = (t: number): number => 1 - (1 - t) * (1 - t) * (1 - t)

/** Horizontal shake for the first few ticks of the "over" phase. */
export const overShake = (screen: ScreenRef): number => {
  if (screen.phase !== "over" || screen.phaseTicks >= 18) return 0
  return Math.sin(screen.phaseTicks * 2.2) * (1 - screen.phaseTicks / 18) * 2.4
}

export const roundRect = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void => {
  const r = Math.min(radius, width / 2, height / 2)
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + width, y, x + width, y + height, r)
  ctx.arcTo(x + width, y + height, x, y + height, r)
  ctx.arcTo(x, y + height, x, y, r)
  ctx.arcTo(x, y, x + width, y, r)
  ctx.closePath()
}

const SCORE_FONT_THUMB = "800 15px system-ui, -apple-system, sans-serif"
const SCORE_FONT_FULL = "800 20px system-ui, -apple-system, sans-serif"
const LABEL_FONT = "600 7px system-ui, -apple-system, sans-serif"
const CARD_SCORE_FONT = "800 19px system-ui, -apple-system, sans-serif"

export const drawScore = (
  ctx: CanvasRenderingContext2D,
  screen: ScreenRef,
  opts: RenderOptions,
  color: string,
): void => {
  // Ads own the top-left corner (sponsored/network chip); the round score returns after.
  if (screen.phase === "ad") return
  ctx.save()
  ctx.fillStyle = color
  ctx.textAlign = "left"
  ctx.textBaseline = "top"
  ctx.font = opts.quality === "thumb" ? SCORE_FONT_THUMB : SCORE_FONT_FULL
  ctx.fillText(String(screen.score), 8, opts.quality === "thumb" ? 7 : 9)
  ctx.restore()
}

/** Dims the field, then draws the compact game-over card. Assumes the screen transform. */
export const drawOver = (
  ctx: CanvasRenderingContext2D,
  screen: ScreenRef,
  opts: RenderOptions,
  colors: Palette,
  label: string,
): void => {
  if (screen.phase !== "over") return
  const t = clamp01(screen.phaseTicks / 20)
  const alpha = easeOutCubic(t)
  ctx.save()
  ctx.globalAlpha = alpha * 0.42
  ctx.fillStyle = "#000000"
  ctx.fillRect(0, 0, SCREEN_W, SCREEN_H)
  ctx.globalAlpha = alpha
  const cardWidth = opts.quality === "thumb" ? 58 : 66
  const cardHeight = opts.quality === "thumb" ? 34 : 42
  const x = (SCREEN_W - cardWidth) / 2
  const y = 54 + (1 - alpha) * 8
  if (opts.quality === "full") {
    ctx.shadowColor = "rgba(0,0,0,0.35)"
    ctx.shadowBlur = 12
    ctx.shadowOffsetY = 4
  }
  ctx.fillStyle = colors.field
  roundRect(ctx, x, y, cardWidth, cardHeight, 7)
  ctx.fill()
  ctx.shadowColor = "transparent"
  ctx.shadowBlur = 0
  ctx.shadowOffsetY = 0
  ctx.strokeStyle = colors.accent
  ctx.lineWidth = 1.2
  roundRect(ctx, x, y, cardWidth, cardHeight, 7)
  ctx.stroke()
  ctx.textAlign = "center"
  ctx.textBaseline = "top"
  if (opts.quality !== "thumb") {
    ctx.fillStyle = colors.ink
    ctx.globalAlpha = alpha * 0.65
    ctx.font = LABEL_FONT
    ctx.fillText(label, SCREEN_W / 2, y + 7)
    ctx.globalAlpha = alpha
  }
  ctx.fillStyle = colors.ink
  ctx.font = CARD_SCORE_FONT
  ctx.fillText(String(screen.score), SCREEN_W / 2, y + (opts.quality === "thumb" ? 8 : 17))
  ctx.restore()
}

interface Particle {
  x: number
  y: number
  vx: number
  vy: number
  life: number
  maxLife: number
  size: number
  color: string
}

export interface Particles {
  readonly items: Particle[]
  cursor: number
}

export const createParticles = (capacity: number): Particles => {
  const items: Particle[] = []
  for (let i = 0; i < capacity; i++) {
    items.push({ x: 0, y: 0, vx: 0, vy: 0, life: 0, maxLife: 1, size: 1, color: "#fff" })
  }
  return { items, cursor: 0 }
}

export const burst = (
  pool: Particles,
  x: number,
  y: number,
  count: number,
  color: string,
  spread: number,
  lift: number,
): void => {
  for (let i = 0; i < count; i++) {
    const particle = pool.items[pool.cursor]!
    pool.cursor = (pool.cursor + 1) % pool.items.length
    const angle = (i / count) * Math.PI * 2 + x * 0.17
    const speed = spread * (0.45 + ((i * 37) % 100) / 160)
    particle.x = x
    particle.y = y
    particle.vx = Math.cos(angle) * speed
    particle.vy = Math.sin(angle) * speed - lift
    particle.maxLife = 22 + ((i * 13) % 18)
    particle.life = particle.maxLife
    particle.size = 1 + ((i * 7) % 3) * 0.5
    particle.color = color
  }
}

export const updateParticles = (pool: Particles, ctx: CanvasRenderingContext2D): void => {
  for (let i = 0; i < pool.items.length; i++) {
    const particle = pool.items[i]!
    if (particle.life <= 0) continue
    particle.life--
    particle.x += particle.vx
    particle.y += particle.vy
    particle.vy += 0.09
    particle.vx *= 0.985
    ctx.globalAlpha = clamp01(particle.life / particle.maxLife)
    ctx.fillStyle = particle.color
    ctx.beginPath()
    ctx.arc(particle.x, particle.y, particle.size, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.globalAlpha = 1
}
