import type { CatchState, HopState, LanesState, StackState } from "@farm/sim"
import type { GameRenderer, RenderOptions, RenderTheme } from "./types.ts"

const W = 90
const H = 160

function backdrop(ctx: CanvasRenderingContext2D, theme: RenderTheme): void {
  const gradient = ctx.createLinearGradient(0, 0, 0, H)
  gradient.addColorStop(0, theme.dark ? "#141a2a" : "#dfe7fb")
  gradient.addColorStop(1, theme.dark ? "#0a0d15" : "#f7f9ff")
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, W, H)
}

function chip(ctx: CanvasRenderingContext2D, text: string, theme: RenderTheme): void {
  ctx.font = "600 5px ui-monospace, monospace"
  const width = ctx.measureText(text).width + 6
  ctx.fillStyle = theme.dark ? "rgba(10,13,21,.65)" : "rgba(255,255,255,.8)"
  ctx.beginPath()
  ctx.roundRect(3, 3, width, 9, 4)
  ctx.fill()
  ctx.fillStyle = theme.fg
  ctx.textBaseline = "middle"
  ctx.fillText(text, 6, 8)
}

function drawHop(ctx: CanvasRenderingContext2D, screen: { state: unknown; score: number }, theme: RenderTheme): void {
  const state = screen.state as HopState
  if (!state || !Array.isArray(state.gates)) return
  ctx.fillStyle = theme.dark ? "#1b2b3d" : "#cfe0f5"
  for (const gate of state.gates) {
    ctx.fillRect(gate.x - 5, 0, 10, gate.y - gate.h / 2)
    ctx.fillRect(gate.x - 5, gate.y + gate.h / 2, 10, H - (gate.y + gate.h / 2))
    ctx.fillStyle = theme.good
    ctx.fillRect(gate.x - 5, gate.y - gate.h / 2 - 1.5, 10, 1.5)
    ctx.fillRect(gate.x - 5, gate.y + gate.h / 2, 10, 1.5)
    ctx.fillStyle = theme.dark ? "#1b2b3d" : "#cfe0f5"
  }
  ctx.fillStyle = theme.accent
  ctx.beginPath()
  ctx.arc(22, state.birdY, 4, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = theme.bg
  ctx.beginPath()
  ctx.arc(23.5, state.birdY - 1.2, 1.1, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = theme.accent
  ctx.beginPath()
  ctx.moveTo(26, state.birdY)
  ctx.lineTo(29, state.birdY + 1.4)
  ctx.lineTo(26, state.birdY + 2.4)
  ctx.fill()
  chip(ctx, `SCORE ${screen.score}`, theme)
}

function drawStack(ctx: CanvasRenderingContext2D, screen: { state: unknown; score: number }, theme: RenderTheme): void {
  const state = screen.state as StackState
  if (!state || !Array.isArray(state.blocks)) return
  const base = H - 26
  const count = Math.min(state.blockCount, state.blocks.length)
  for (let i = 0; i < count; i++) {
    const block = state.blocks[i]!
    const height = Math.max(2, Math.min(7, (base - 22) / Math.max(1, count)))
    const y = base - (i + 1) * height
    const hue = 0.55 + i * 0.012
    ctx.fillStyle = `hsl(${(hue * 360) % 360} 70% ${theme.dark ? 52 : 58}%)`
    ctx.fillRect(block.x - block.w / 2, y, block.w, height - 0.5)
  }
  const blockY = base - (count + 1) * 7
  ctx.fillStyle = theme.accent
  ctx.fillRect(state.blockX - state.blockW / 2, blockY, state.blockW, 6)
  ctx.fillStyle = theme.muted
  ctx.fillRect(0, base, W, 1)
  chip(ctx, `LEVEL ${state.level}`, theme)
}

function drawLanes(ctx: CanvasRenderingContext2D, screen: { state: unknown; score: number }, theme: RenderTheme): void {
  const state = screen.state as LanesState
  if (!state || !Array.isArray(state.rows)) return
  const laneW = W / 3
  ctx.strokeStyle = theme.dark ? "rgba(255,255,255,.14)" : "rgba(20,30,60,.15)"
  ctx.lineWidth = 0.7
  for (let lane = 1; lane < 3; lane++) {
    ctx.beginPath()
    ctx.moveTo(lane * laneW, 0)
    ctx.lineTo(lane * laneW, H)
    ctx.stroke()
  }
  for (const row of state.rows) {
    if (!row.active) continue
    for (let lane = 0; lane < 3; lane++) {
      if (!row.lanes[lane]) continue
      ctx.fillStyle = theme.bad
      ctx.fillRect(lane * laneW + 2, row.y - 4, laneW - 4, 8)
    }
  }
  const carX = state.lane * laneW + laneW / 2
  ctx.fillStyle = theme.accent
  ctx.beginPath()
  ctx.roundRect(carX - 6, 134, 12, 13, 2.5)
  ctx.fill()
  ctx.fillStyle = theme.dark ? "#0a0d15" : "#ffffff"
  ctx.fillRect(carX - 3.5, 137, 7, 3)
  chip(ctx, `SCORE ${screen.score}`, theme)
}

function drawCatch(ctx: CanvasRenderingContext2D, screen: { state: unknown; score: number }, theme: RenderTheme): void {
  const state = screen.state as CatchState
  if (!state || !Array.isArray(state.items)) return
  for (const item of state.items) {
    if (!item.active) continue
    ctx.fillStyle = item.kind === "coin" ? theme.accent : theme.bad
    if (item.kind === "coin") {
      ctx.beginPath()
      ctx.arc(item.x, item.y, 3.2, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = theme.bg
      ctx.fillRect(item.x - 0.5, item.y - 1.8, 1, 3.6)
    } else {
      ctx.beginPath()
      ctx.arc(item.x, item.y, 3.4, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = theme.accent
      ctx.fillRect(item.x + 1.5, item.y - 4.5, 1.6, 2.4)
    }
  }
  const paddleW = 24
  ctx.fillStyle = theme.accent
  ctx.beginPath()
  ctx.roundRect(state.paddleX - paddleW / 2, 146, paddleW, 4, 2)
  ctx.fill()
  chip(ctx, `SCORE ${screen.score}  MISS ${state.misses}`, theme)
}

export const drawFallback: GameRenderer = (ctx, screen, opts: RenderOptions) => {
  ctx.save()
  ctx.scale(opts.width / W, opts.height / H)
  backdrop(ctx, opts.theme)
  switch (screen.game) {
    case "hop":
      drawHop(ctx, screen, opts.theme)
      break
    case "stack":
      drawStack(ctx, screen, opts.theme)
      break
    case "lanes":
      drawLanes(ctx, screen, opts.theme)
      break
    case "catch":
      drawCatch(ctx, screen, opts.theme)
      break
  }
  if (screen.phase === "over") {
    ctx.fillStyle = "rgba(6,8,14,.62)"
    ctx.fillRect(0, 0, W, H)
    ctx.textAlign = "center"
    ctx.textBaseline = "middle"
    ctx.fillStyle = "#ffffff"
    ctx.font = "700 12px ui-sans-serif, system-ui, sans-serif"
    ctx.fillText("GAME OVER", W / 2, H / 2 - 12)
    ctx.font = "600 8px ui-monospace, monospace"
    ctx.fillStyle = opts.theme.accent
    ctx.fillText(`SCORE ${screen.score}`, W / 2, H / 2 + 2)
    ctx.font = "500 5px ui-sans-serif, system-ui, sans-serif"
    ctx.fillStyle = "rgba(255,255,255,.6)"
    ctx.fillText("loading ad…", W / 2, H / 2 + 17)
  }
  ctx.restore()
}
