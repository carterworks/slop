import type { CatchState } from "@farm/sim"
import { SCREEN_W } from "@farm/sim"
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

const PADDLE_Y = 148
const PADDLE_HALF = 14
const DARK_COLORS = palette(true, "#0b1f1a", "#f0faf5", "#34d399")
const LIGHT_COLORS = palette(false, "#0b1f1a", "#f0faf5", "#059669")
const particles = createParticles(40)
let lastBurstTick = -1

export const catchRenderer: GameRenderer = (ctx, screen, opts) => {
  const state = screen.state as CatchState | null
  const dark = opts.theme.dark
  const colors = dark ? DARK_COLORS : LIGHT_COLORS
  const coinColor = dark ? "#fbbf24" : "#d97706"
  const paddleColor = dark ? "#34d399" : "#059669"
  beginGame(ctx, opts, colors.field)
  const thumb = opts.quality === "thumb"
  const live = state !== null && typeof state === "object" && typeof (state as CatchState).paddleX === "number"

  if (!thumb) {
    ctx.globalAlpha = 0.16
    ctx.fillStyle = colors.accent
    for (let i = 0; i < 7; i++) {
      ctx.beginPath()
      ctx.arc(10 + ((i * 29) % 78), 18 + ((i * 47) % 120), 1.1, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.globalAlpha = 1
  }

  ctx.save()
  const shake = overShake(screen)
  if (shake !== 0) ctx.translate(shake, shake * 0.4)

  if (live) {
    const game = state as CatchState
    for (let i = 0; i < game.items.length; i++) {
      const item = game.items[i]!
      if (!item.active) continue
      if (item.kind === "coin") {
        if (!thumb) {
          ctx.shadowColor = "rgba(0,0,0,0.25)"
          ctx.shadowBlur = 4
          ctx.shadowOffsetY = 1.5
        }
        ctx.fillStyle = coinColor
        ctx.beginPath()
        ctx.arc(item.x, item.y, 3.6, 0, Math.PI * 2)
        ctx.fill()
        ctx.shadowColor = "transparent"
        ctx.shadowBlur = 0
        ctx.shadowOffsetY = 0
        ctx.globalAlpha = 0.55
        ctx.strokeStyle = dark ? "#fff7d6" : "#92400e"
        ctx.lineWidth = 0.8
        ctx.beginPath()
        ctx.arc(item.x, item.y, 1.8, 0, Math.PI * 2)
        ctx.stroke()
        ctx.globalAlpha = 1
      } else {
        ctx.fillStyle = colors.hazard
        ctx.beginPath()
        ctx.arc(item.x, item.y, 3.8, 0, Math.PI * 2)
        ctx.fill()
        ctx.fillStyle = dark ? "#3b0a0a" : "#7f1d1d"
        ctx.beginPath()
        ctx.arc(item.x - 1.1, item.y - 1.3, 1.1, 0, Math.PI * 2)
        ctx.fill()
        ctx.strokeStyle = coinColor
        ctx.lineWidth = 0.9
        ctx.beginPath()
        ctx.moveTo(item.x + 1.6, item.y - 3.2)
        ctx.lineTo(item.x + 3.4, item.y - 5.4)
        ctx.stroke()
      }
    }

    const catchAge = game.tick - game.catchTick
    if (catchAge >= 0 && catchAge < 9) {
      ctx.globalAlpha = 1 - catchAge / 9
      ctx.strokeStyle = coinColor
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.arc(game.catchX, PADDLE_Y, 5 + catchAge * 1.6, 0, Math.PI * 2)
      ctx.stroke()
      ctx.globalAlpha = 1
    }

    if (!thumb) {
      ctx.shadowColor = "rgba(0,0,0,0.3)"
      ctx.shadowBlur = 6
      ctx.shadowOffsetY = 2
    }
    ctx.fillStyle = paddleColor
    roundRect(ctx, game.paddleX - PADDLE_HALF, PADDLE_Y - 4, PADDLE_HALF * 2, 8, 4)
    ctx.fill()
    ctx.shadowColor = "transparent"
    ctx.shadowBlur = 0
    ctx.shadowOffsetY = 0
    ctx.globalAlpha = 0.35
    ctx.fillStyle = colors.field
    ctx.fillRect(game.paddleX - PADDLE_HALF + 3, PADDLE_Y - 2, PADDLE_HALF * 2 - 6, 1.2)
    ctx.globalAlpha = 1

    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = i < game.misses ? colors.hazard : colors.fieldAlt
      ctx.globalAlpha = i < game.misses ? 0.95 : 0.5
      ctx.beginPath()
      ctx.arc(SCREEN_W - 8 - i * 5, 8, 1.7, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.globalAlpha = 1
  }

  drawScore(ctx, screen, opts, colors.ink)
  ctx.restore()

  if (!thumb && live) {
    const game = state as CatchState
    if (game.lastScoreTick > lastBurstTick) {
      lastBurstTick = game.lastScoreTick
      burst(particles, game.catchX, PADDLE_Y - 3, 7, coinColor, 1.4, 0.6)
    }
    if (screen.phase === "over" && screen.phaseTicks === 1 && game.deathCause === "bomb") {
      burst(particles, game.catchX, game.deathY, 12, colors.hazard, 2.1, 0.2)
    }
    updateParticles(particles, ctx)
  }

  drawOver(ctx, screen, opts, colors, state?.over && state.deathCause === "bomb" ? "BOOM" : "OUT OF COINS")
  endGame(ctx)
}
