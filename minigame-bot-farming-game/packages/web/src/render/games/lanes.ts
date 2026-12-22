import type { LanesState } from "@farm/sim"
import { SCREEN_H, SCREEN_W } from "@farm/sim"
import type { GameRenderer } from "../types.ts"
import {
  beginGame,
  burst,
  createParticles,
  drawOver,
  drawScore,
  endGame,
  overShake,
  palette,
  roundRect,
  updateParticles,
} from "./shared.ts"

const LANE_W = SCREEN_W / 3
const LANE_CENTER = (lane: number): number => LANE_W / 2 + lane * LANE_W
const ROW_H = 9
const CAR_Y = 140
const DARK_COLORS = palette(true, "#0a1620", "#eef4f8", "#22d3ee")
const LIGHT_COLORS = palette(false, "#0a1620", "#eef4f8", "#0891b2")
const particles = createParticles(36)
let lastBurstTick = -1

export const lanesRenderer: GameRenderer = (ctx, screen, opts) => {
  const state = screen.state as LanesState | null
  const dark = opts.theme.dark
  const colors = dark ? DARK_COLORS : LIGHT_COLORS
  const road = dark ? "#111f2b" : "#dbe7ef"
  const carColor = dark ? "#22d3ee" : "#0891b2"
  beginGame(ctx, opts, colors.field)
  const thumb = opts.quality === "thumb"
  const live = state !== null && typeof state === "object" && typeof (state as LanesState).carX === "number"

  ctx.fillStyle = road
  ctx.fillRect(0, 0, SCREEN_W, SCREEN_H)

  let offset = 0
  if (live) offset = ((state as LanesState).tick * (state as LanesState).speed) % 24
  ctx.strokeStyle = dark ? "rgba(232,237,247,0.28)" : "rgba(16,24,35,0.22)"
  ctx.lineWidth = thumb ? 1 : 1.2
  if (thumb) {
    for (let i = 1; i < 3; i++) {
      ctx.beginPath()
      ctx.moveTo(i * LANE_W, 0)
      ctx.lineTo(i * LANE_W, SCREEN_H)
      ctx.stroke()
    }
  } else {
    for (let lane = 1; lane < 3; lane++) {
      for (let y = -24 + offset; y < SCREEN_H; y += 24) {
        ctx.beginPath()
        ctx.moveTo(lane * LANE_W, y)
        ctx.lineTo(lane * LANE_W, y + 12)
        ctx.stroke()
      }
    }
    ctx.globalAlpha = 0.18
    ctx.fillStyle = colors.accent
    ctx.fillRect(0, 0, 2, SCREEN_H)
    ctx.fillRect(SCREEN_W - 2, 0, 2, SCREEN_H)
    ctx.globalAlpha = 1
  }

  ctx.save()
  const shake = overShake(screen)
  if (shake !== 0) ctx.translate(shake, shake * 0.35)

  if (live) {
    const game = state as LanesState
    for (let i = 0; i < game.rows.length; i++) {
      const row = game.rows[i]!
      if (!row.active) continue
      for (let lane = 0; lane < 3; lane++) {
        if (!row.lanes[lane]) continue
        const x = LANE_CENTER(lane) - LANE_W / 2 + 4
        const y = row.y - ROW_H / 2
        if (!thumb) {
          ctx.shadowColor = "rgba(0,0,0,0.25)"
          ctx.shadowBlur = 4
          ctx.shadowOffsetY = 1.5
        }
        ctx.fillStyle = colors.hazard
        roundRect(ctx, x, y, LANE_W - 8, ROW_H, 2.5)
        ctx.fill()
        ctx.shadowColor = "transparent"
        ctx.shadowBlur = 0
        ctx.shadowOffsetY = 0
        ctx.globalAlpha = 0.25
        ctx.fillStyle = colors.ink
        ctx.fillRect(x + 2, y + 2, LANE_W - 12, 1.2)
        ctx.globalAlpha = 1
      }
    }

    const tilt = ((LANE_CENTER(game.lane) - game.carX) / LANE_W) * 0.35
    ctx.save()
    ctx.translate(game.carX, CAR_Y)
    ctx.rotate(tilt)
    if (!thumb) {
      ctx.shadowColor = "rgba(0,0,0,0.3)"
      ctx.shadowBlur = 6
      ctx.shadowOffsetY = 2
    }
    ctx.fillStyle = carColor
    roundRect(ctx, -9, -8, 18, 16, 4)
    ctx.fill()
    ctx.shadowColor = "transparent"
    ctx.shadowBlur = 0
    ctx.shadowOffsetY = 0
    ctx.fillStyle = dark ? "#0a1620" : "#ffffff"
    roundRect(ctx, -6, -5.5, 12, 5, 1.6)
    ctx.fill()
    ctx.fillStyle = colors.ink
    ctx.globalAlpha = 0.55
    ctx.fillRect(-7, 3, 14, 1.4)
    ctx.globalAlpha = 1
    ctx.restore()

    if (!thumb) {
      ctx.globalAlpha = 0.18
      ctx.fillStyle = colors.accent
      for (let i = 0; i < 3; i++) {
        const y = 30 + ((game.tick * (game.speed + 2) + i * 46) % (SCREEN_H - 60))
        ctx.fillRect(6 + i * 34, y, 1.6, 10)
      }
      ctx.globalAlpha = 1
    }
  }

  drawScore(ctx, screen, opts, colors.ink)
  ctx.restore()

  if (!thumb && live) {
    const game = state as LanesState
    if (game.lastScoreTick > lastBurstTick) {
      lastBurstTick = game.lastScoreTick
      burst(particles, game.carX, CAR_Y + 8, 6, colors.accent, 1.1, 0)
    }
    updateParticles(particles, ctx)
  }

  drawOver(ctx, screen, opts, colors, "LANE CLOSED")
  endGame(ctx)
}
