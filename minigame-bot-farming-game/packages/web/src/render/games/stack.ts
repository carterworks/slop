import type { StackState } from "@farm/sim"
import { SCREEN_W } from "@farm/sim"
import type { GameRenderer } from "../types.ts"
import {
  beginGame,
  burst,
  createParticles,
  drawOver,
  drawScore,
  easeOutCubic,
  endGame,
  overShake,
  palette,
  roundRect,
  updateParticles,
} from "./shared.ts"

const BLOCK_H = 10
const FLOOR_Y = 150
const MAX_VISIBLE = 10
const DARK_COLORS = palette(true, "#191524", "#fdf6ec", "#fbbf24")
const LIGHT_COLORS = palette(false, "#191524", "#fdf6ec", "#d97706")
const particles = createParticles(32)
let lastBurstTick = -1

export const stackRenderer: GameRenderer = (ctx, screen, opts) => {
  const state = screen.state as StackState | null
  const dark = opts.theme.dark
  const colors = dark ? DARK_COLORS : LIGHT_COLORS
  const blockColor = dark ? "#fbbf24" : "#d97706"
  const blockAlt = dark ? "#f59e0b" : "#b45309"
  beginGame(ctx, opts, colors.field)
  const thumb = opts.quality === "thumb"
  const live = state !== null && typeof state === "object" && typeof (state as StackState).blockX === "number"

  if (!thumb) {
    ctx.globalAlpha = 0.18
    ctx.strokeStyle = colors.ink
    ctx.lineWidth = 0.6
    for (let i = 1; i < 4; i++) {
      ctx.beginPath()
      ctx.moveTo((SCREEN_W / 4) * i, 0)
      ctx.lineTo((SCREEN_W / 4) * i, FLOOR_Y)
      ctx.stroke()
    }
    ctx.globalAlpha = 1
  }

  ctx.save()
  const shake = overShake(screen)
  if (shake !== 0) ctx.translate(shake, shake * 0.5)

  if (live) {
    const game = state as StackState
    const count = Math.min(game.blockCount, MAX_VISIBLE)
    for (let i = 0; i < count; i++) {
      const level = game.blockCount - count + i
      const block = game.blocks[level % game.blocks.length]!
      if (block.w <= 0) continue
      const x = block.x - block.w / 2
      const y = FLOOR_Y - (i + 1) * BLOCK_H
      ctx.fillStyle = i % 2 === 0 ? blockColor : blockAlt
      roundRect(ctx, x, y + 0.8, block.w, BLOCK_H - 1.6, 2.2)
      ctx.fill()
      ctx.globalAlpha = 0.18
      ctx.fillStyle = colors.ink
      ctx.fillRect(x + 1.2, y + 1.6, Math.max(0, block.w - 2.4), 1)
      ctx.globalAlpha = 1
    }

    const dropT = Math.max(0, 8 - (game.tick - game.lastDropTick))
    const dropEase = easeOutCubic(dropT / 8)
    const towerTop = FLOOR_Y - count * BLOCK_H
    const movingY = towerTop - 16 - dropEase * 4
    ctx.save()
    if (!thumb) {
      ctx.shadowColor = "rgba(0,0,0,0.3)"
      ctx.shadowBlur = 6
      ctx.shadowOffsetY = 2
    }
    ctx.fillStyle = blockColor
    roundRect(ctx, game.blockX - game.blockW / 2, movingY, game.blockW, BLOCK_H - 2, 2.4)
    ctx.fill()
    ctx.shadowColor = "transparent"
    ctx.shadowBlur = 0
    ctx.shadowOffsetY = 0

    if (game.streak > 0 && game.tick - game.perfectTick < 10) {
      ctx.strokeStyle = colors.accent
      ctx.lineWidth = 1.2
      roundRect(ctx, game.topX - game.topW / 2 - 1, towerTop - 1, game.topW + 2, BLOCK_H + 1, 2.6)
      ctx.stroke()
    }
    ctx.restore()
  }

  drawScore(ctx, screen, opts, colors.ink)
  ctx.restore()

  if (!thumb && live) {
    const game = state as StackState
    if (game.perfectTick > lastBurstTick) {
      lastBurstTick = game.perfectTick
      burst(
        particles,
        game.lastDropX,
        FLOOR_Y - Math.min(game.blockCount, MAX_VISIBLE) * BLOCK_H,
        10,
        blockColor,
        1.7,
        0.5,
      )
    }
    updateParticles(particles, ctx)
  }

  drawOver(ctx, screen, opts, colors, "TOWER DOWN")
  endGame(ctx)
}
