import { currentGame, onFrame } from "../state/game.ts"
import { isDark } from "../state/prefs.ts"
import { drawScreen, drawStandby } from "./screen.ts"
import { renderTheme } from "./theme.ts"
import type { RenderTheme } from "./types.ts"

export type CanvasQuality = "thumb" | "full"

export interface ThumbEntry {
  readonly canvas: HTMLCanvasElement
  readonly deviceId: string
  visible: boolean
  lastDraw: number
  draws: number
}

const entries: ThumbEntry[] = []
let cursor = 0
let installed = false

interface MutableOptions {
  width: number
  height: number
  quality: "thumb" | "full"
  time: number
  theme: RenderTheme
}

const optionCache = new WeakMap<HTMLCanvasElement, MutableOptions>()

/** ~10 fps per tile: enough motion to read, cheap enough for two dozen tiles. */
const THUMB_INTERVAL = 1000 / 10
/** Per-frame paint budget; due tiles that miss it are picked up next frame. */
const THUMB_FRAME_BUDGET_MS = 3

export function registerThumb(canvas: HTMLCanvasElement, deviceId: string): () => void {
  const entry: ThumbEntry = { canvas, deviceId, visible: true, lastDraw: Number.NEGATIVE_INFINITY, draws: 0 }
  entries.push(entry)
  install()
  return () => {
    const index = entries.indexOf(entry)
    if (index !== -1) entries.splice(index, 1)
  }
}

export function setThumbVisible(canvas: HTMLCanvasElement, visible: boolean): void {
  for (const entry of entries) if (entry.canvas === canvas) entry.visible = visible
}

function paint(canvas: HTMLCanvasElement, deviceId: string, quality: CanvasQuality): void {
  const width = canvas.clientWidth
  const height = canvas.clientHeight
  if (width <= 0 || height <= 0) return
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  const pxW = Math.round(width * dpr)
  const pxH = Math.round(height * dpr)
  if (canvas.width !== pxW || canvas.height !== pxH) {
    canvas.width = pxW
    canvas.height = pxH
  }
  const ctx = canvas.getContext("2d")
  if (!ctx) return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  let opts = optionCache.get(canvas)
  if (!opts) {
    opts = { width, height, quality, time: 0, theme: renderTheme(isDark()) }
    optionCache.set(canvas, opts)
  }
  opts.width = width
  opts.height = height
  opts.quality = quality
  opts.time = performance.now()
  opts.theme = renderTheme(isDark())
  const screen = currentGame()?.screen(deviceId) ?? null
  if (screen) drawScreen(ctx, screen, opts)
  else drawStandby(ctx, opts, "No game")
}

/**
 * Draws every thumbnail that is due, not one shared tile per interval: with a single global
 * gate, two dozen visible tiles would each refresh at ~0.5 fps.
 */
export function drawThumbnailFrame(now: number): void {
  if (entries.length === 0) return
  const started = performance.now()
  let painted = 0
  for (let attempt = 0; attempt < entries.length; attempt++) {
    const entry = entries[cursor % entries.length]!
    cursor++
    if (!entry.visible || !entry.canvas.isConnected) continue
    if (now - entry.lastDraw < THUMB_INTERVAL) continue
    if (painted > 0 && performance.now() - started >= THUMB_FRAME_BUDGET_MS) return
    entry.lastDraw = now
    paint(entry.canvas, entry.deviceId, "thumb")
    entry.draws++
    // Debug/e2e visibility into per-tile refresh rate without a global side channel.
    entry.canvas.dataset.thumbDraws = String(entry.draws)
    painted++
  }
}

function install(): void {
  if (installed) return
  installed = true
  onFrame(drawThumbnailFrame)
}

export function drawFullScreen(canvas: HTMLCanvasElement, deviceId: string): void {
  paint(canvas, deviceId, "full")
}
