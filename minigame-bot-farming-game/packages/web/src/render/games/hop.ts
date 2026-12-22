import type { HopState } from "@farm/sim"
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

const DRONE_X = 22
const GATE_HALF_W = 5
const PANEL_H = 9
const PANEL_GAP = 1.4
const ROAD_H = 6
const SKYLINE_BASE = SCREEN_H - ROAD_H - 4

interface HopPalette {
  readonly sky: readonly string[]
  readonly far: string
  readonly farLit: string
  readonly mid: string
  readonly midLit: string
  readonly road: string
  readonly dash: string
  readonly leg: string
  readonly body: string
  readonly body2: string
  readonly canopy: string
  readonly parcel: string
  readonly rotor: string
  readonly lip: string
  readonly panels: readonly [string, string, string, string]
  readonly panelInk: string
  readonly glow: string
  readonly night: boolean
}

const DARK: HopPalette = {
  sky: ["#0b0e18", "#111220", "#171827", "#1f1a2b", "#2b1f31", "#3a2433", "#552c35", "#7a3831"],
  far: "#242333",
  farLit: "#5a4a5e",
  mid: "#14141f",
  midLit: "#3b3448",
  road: "#0a0b12",
  dash: "#6d5a4a",
  leg: "#4a4d5c",
  body: "#ff6a2b",
  body2: "#c2410c",
  canopy: "#1c2333",
  parcel: "#e8b064",
  rotor: "#cbbfae",
  lip: "#ff8a4d",
  panels: ["#ded3bf", "#e08a4a", "#bf5638", "#3c4356"],
  panelInk: "#171a22",
  glow: "#f0a35c",
  night: true,
}

const LIGHT: HopPalette = {
  sky: ["#646c8a", "#6f7793", "#7c7d95", "#8a8398", "#98899a", "#a78f9b", "#b89598", "#cca093"],
  far: "#6d6f85",
  farLit: "#8c8ca0",
  mid: "#4a4a5e",
  midLit: "#686579",
  road: "#3a3947",
  dash: "#c8b49b",
  leg: "#8f8b93",
  body: "#d9480f",
  body2: "#a93a08",
  canopy: "#242a3a",
  parcel: "#b4772a",
  rotor: "#f6efe3",
  lip: "#ff7a3d",
  panels: ["#fdf3e2", "#eda05b", "#c4593b", "#535669"],
  panelInk: "#1b1d26",
  glow: "#ff9a5c",
  night: false,
}

const particles = createParticles(30)
const burstTicks = new WeakMap<CanvasRenderingContext2D, number>()

const overBase = palette(true, "#000", "#000", "#000")

function skyline(ctx: CanvasRenderingContext2D, tick: number, c: HopPalette, thumb: boolean): void {
  const bands = c.sky
  const step = (SKYLINE_BASE + 2) / bands.length
  for (let i = 0; i < bands.length; i++) {
    ctx.fillStyle = bands[i]!
    ctx.fillRect(0, i * step, SCREEN_W, step + 0.5)
  }
  ctx.fillStyle = c.glow
  ctx.globalAlpha = 0.22
  ctx.fillRect(0, SKYLINE_BASE - 3, SCREEN_W, 5)
  ctx.globalAlpha = 1

  if (!thumb && c.night) {
    ctx.fillStyle = "#f6efe3"
    ctx.globalAlpha = 0.5
    for (let i = 0; i < 14; i++) ctx.fillRect(4 + ((i * 17) % 82), 6 + ((i * 13) % 52), 0.9, 0.9)
    ctx.globalAlpha = 1
  }

  ctx.fillStyle = c.glow
  ctx.globalAlpha = thumb ? 0.22 : 0.34
  ctx.beginPath()
  ctx.arc(67, 126, 13, 0, Math.PI * 2)
  ctx.fill()
  ctx.globalAlpha = thumb ? 0.08 : 0.14
  ctx.fillRect(3, 92, 36, 2.2)
  ctx.fillRect(44, 82, 26, 1.6)
  ctx.fillRect(14, 106, 24, 1.4)
  ctx.fillRect(52, 70, 18, 1.2)
  ctx.globalAlpha = 1

  const farOffset = (tick * 0.09) % 18
  ctx.fillStyle = c.far
  for (let i = -1; i < 7; i++) {
    const x = i * 18 - farOffset
    const height = 12 + ((i * 13 + 5) % 9)
    ctx.fillRect(x, SKYLINE_BASE - height, 15, height)
    if (!thumb) {
      ctx.fillRect(x + 2, SKYLINE_BASE - height - 2, 2, 2)
      ctx.fillStyle = c.farLit
      ctx.globalAlpha = 0.45
      for (let w = 0; w < 3; w++) ctx.fillRect(x + 3 + w * 4, SKYLINE_BASE - height + 4 + ((w * 5) % 6), 1.4, 1.4)
      ctx.globalAlpha = 1
      ctx.fillStyle = c.far
    }
  }

  const midOffset = (tick * 0.22) % 23
  ctx.fillStyle = c.mid
  for (let i = -1; i < 6; i++) {
    const x = i * 23 - midOffset
    const height = 7 + ((i * 7 + 2) % 8)
    ctx.fillRect(x, SKYLINE_BASE - height, 19, height)
    if (!thumb) {
      ctx.fillStyle = c.midLit
      for (let w = 0; w < 4; w++) {
        if ((i + w) % 3 === 1) continue
        ctx.fillRect(x + 3 + w * 4, SKYLINE_BASE - height + 3, 1.6, 1.6)
      }
      ctx.fillStyle = c.mid
    }
  }

  ctx.fillStyle = c.road
  ctx.fillRect(0, SCREEN_H - ROAD_H, SCREEN_W, ROAD_H)
  const dashOffset = (tick * 0.55) % 12
  ctx.fillStyle = c.dash
  for (let i = -1; i < 9; i++) ctx.fillRect(i * 12 - dashOffset, SCREEN_H - 2.6, 5, 1)
}

function panel(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  index: number,
  c: HopPalette,
  thumb: boolean,
): void {
  const left = x - GATE_HALF_W
  const width = GATE_HALF_W * 2
  ctx.fillStyle = c.panels[index % c.panels.length]!
  ctx.fillRect(left, y, width, PANEL_H)
  ctx.fillStyle = c.panelInk
  ctx.fillRect(left, y + PANEL_H - 0.9, width, 0.9)
  if (thumb) return
  ctx.globalAlpha = 0.75
  ctx.fillRect(left + 1.2, y + 1.6, width - 2.4, 1.3)
  ctx.globalAlpha = 0.45
  ctx.fillRect(left + 1.2, y + 4, index % 3 === 0 ? width - 4.6 : width - 2.4, 0.8)
  ctx.fillRect(left + 1.2, y + 5.6, index % 2 === 0 ? width - 5.6 : width - 3.4, 0.8)
  ctx.globalAlpha = 1
  ctx.fillStyle = c.lip
  ctx.beginPath()
  ctx.arc(left + width - 2, y + 2.6, 1, 0, Math.PI * 2)
  ctx.fill()
}

function stack(
  ctx: CanvasRenderingContext2D,
  x: number,
  edge: number,
  limit: number,
  direction: -1 | 1,
  start: number,
  c: HopPalette,
  thumb: boolean,
): void {
  const low = Math.min(edge, limit)
  const high = Math.max(edge, limit)
  ctx.fillStyle = c.leg
  ctx.fillRect(x - GATE_HALF_W - 1.2, low, 1.2, high - low)
  ctx.fillRect(x + GATE_HALF_W, low, 1.2, high - low)
  if (!thumb) {
    for (let y = low + 4; y < high; y += 7) {
      ctx.fillRect(x - GATE_HALF_W - 1.2, y, GATE_HALF_W * 2 + 2.4, 0.6)
    }
  }
  if (direction > 0) ctx.fillRect(x - GATE_HALF_W - 1.8, limit - 1.6, GATE_HALF_W * 2 + 3.6, 1.6)
  let index = start
  for (let y = edge; direction < 0 ? y > limit : y < limit; y += direction * (PANEL_H + PANEL_GAP)) {
    panel(ctx, x, direction < 0 ? y - PANEL_H : y, index, c, thumb)
    index++
  }
}

function drone(
  ctx: CanvasRenderingContext2D,
  y: number,
  vy: number,
  tick: number,
  flapTick: number,
  c: HopPalette,
  thumb: boolean,
): void {
  const flap = flapTick > 0 ? Math.max(0, 1 - (tick - flapTick) / 14) : 0
  const tilt = Math.max(-0.26, Math.min(0.34, vy * 0.11))
  ctx.save()
  ctx.translate(DRONE_X, y)
  ctx.rotate(tilt)

  if (!thumb) {
    ctx.globalAlpha = 0.22
    ctx.fillStyle = c.lip
    ctx.beginPath()
    ctx.ellipse(-0.4, 3.4, 2.4 + flap * 1.4, 0.8, 0, 0, Math.PI * 2)
    ctx.fill()
    ctx.globalAlpha = 1
  }

  const spin = (tick * (0.9 + flap * 2.4)) % (Math.PI * 2)
  ctx.strokeStyle = c.leg
  ctx.lineWidth = 0.9
  ctx.beginPath()
  ctx.moveTo(-3.4, -1.4)
  ctx.lineTo(3.4, 1.4)
  ctx.moveTo(-3.4, 1.4)
  ctx.lineTo(3.4, -1.4)
  ctx.stroke()

  ctx.fillStyle = c.rotor
  ctx.globalAlpha = 0.32
  ctx.beginPath()
  ctx.ellipse(-4.3, -2.9, 2.6, 1, 0, 0, Math.PI * 2)
  ctx.ellipse(4.3, -2.9, 2.6, 1, 0, 0, Math.PI * 2)
  ctx.ellipse(-4.3, 2.9, 2.6, 1, 0, 0, Math.PI * 2)
  ctx.ellipse(4.3, 2.9, 2.6, 1, 0, 0, Math.PI * 2)
  ctx.fill()
  ctx.globalAlpha = 1
  if (!thumb) {
    ctx.strokeStyle = c.rotor
    ctx.globalAlpha = 0.8
    ctx.beginPath()
    for (let i = 0; i < 4; i++) {
      const rx = i < 2 ? -4.3 : 4.3
      const ry = i % 2 === 0 ? -2.9 : 2.9
      ctx.moveTo(rx - Math.cos(spin) * 2.3, ry - Math.sin(spin) * 0.9)
      ctx.lineTo(rx + Math.cos(spin) * 2.3, ry + Math.sin(spin) * 0.9)
      ctx.moveTo(rx - Math.cos(spin + 1.57) * 2.1, ry - Math.sin(spin + 1.57) * 0.8)
      ctx.lineTo(rx + Math.cos(spin + 1.57) * 2.1, ry + Math.sin(spin + 1.57) * 0.8)
    }
    ctx.stroke()
    ctx.globalAlpha = 1
  }

  ctx.fillStyle = c.body
  roundRect(ctx, -3.9, -2.7, 7.8, 5.4, 2.2)
  ctx.fill()
  ctx.fillStyle = c.canopy
  roundRect(ctx, -0.6, -1.9, 3.5, 2.3, 0.9)
  ctx.fill()
  ctx.fillStyle = c.body2
  ctx.fillRect(-2.6, 1.9, 5.2, 1)
  ctx.fillStyle = c.parcel
  roundRect(ctx, -1.5, 2.7, 3, 2.2, 0.5)
  ctx.fill()
  ctx.strokeStyle = c.panelInk
  ctx.lineWidth = 0.5
  ctx.beginPath()
  ctx.moveTo(0, 2.7)
  ctx.lineTo(0, 4.9)
  ctx.stroke()

  ctx.restore()
}

export const hopRenderer: GameRenderer = (ctx, screen, opts) => {
  const state = screen.state as HopState | null
  const colors = opts.theme.dark ? DARK : LIGHT
  beginGame(ctx, opts, colors.sky[3]!)
  const thumb = opts.quality === "thumb"
  const live = state !== null && typeof state === "object" && typeof (state as HopState).birdY === "number"

  ctx.save()
  const shake = overShake(screen)
  if (shake !== 0) ctx.translate(shake, shake * 0.4)

  if (live) {
    const hops = state as HopState
    skyline(ctx, hops.tick, colors, thumb)
    const gates = hops.gates
    for (let i = 0; i < gates.length; i++) {
      const gate = gates[i]!
      const x = gate.x
      if (x < -GATE_HALF_W - 6 || x > SCREEN_W + GATE_HALF_W + 6) continue
      const top = Math.max(-2, gate.y - gate.h / 2)
      const bottom = Math.min(SCREEN_H, gate.y + gate.h / 2)
      if (top > -2) stack(ctx, x, top, -2, -1, i * 2, colors, thumb)
      if (bottom < SCREEN_H) stack(ctx, x, bottom, SCREEN_H, 1, i * 2 + 1, colors, thumb)
      ctx.fillStyle = colors.lip
      ctx.fillRect(x - GATE_HALF_W - 0.6, top - 1.4, GATE_HALF_W * 2 + 1.2, 1.4)
      ctx.fillRect(x - GATE_HALF_W - 0.6, bottom, GATE_HALF_W * 2 + 1.2, 1.4)
      if (!thumb) {
        ctx.globalAlpha = 0.5
        ctx.fillStyle = colors.glow
        ctx.fillRect(x - GATE_HALF_W + 1.4, top - 3.6, 1.1, 1.6)
        ctx.fillRect(x - GATE_HALF_W + 1.4, bottom + 2, 1.1, 1.6)
        ctx.globalAlpha = 1
      }
    }

    drone(ctx, hops.birdY, hops.birdVy, hops.tick, hops.flapTick, colors, thumb)
  } else {
    skyline(ctx, 0, colors, thumb)
  }

  drawScore(ctx, screen, opts, opts.theme.dark ? "#f6efe3" : "#1b1d26")
  ctx.restore()

  if (!thumb && live) {
    const hops = state as HopState
    const last = burstTicks.get(ctx) ?? -1
    if (hops.lastScoreTick > last) {
      burstTicks.set(ctx, hops.lastScoreTick)
      burst(particles, DRONE_X + 2, hops.birdY, 7, colors.lip, 1.4, 0.6)
    }
    updateParticles(particles, ctx)
  }

  drawOver(ctx, screen, opts, colors === DARK ? ADAPT_DARK : ADAPT_LIGHT, "GAME OVER")
  endGame(ctx)
}

const ADAPT_DARK = { ...overBase, field: DARK.sky[6]!, fieldAlt: DARK.sky[3]!, ink: "#f6efe3", accent: DARK.lip }
const ADAPT_LIGHT = { ...overBase, field: LIGHT.sky[6]!, fieldAlt: LIGHT.sky[3]!, ink: "#1b1d26", accent: "#d9480f" }
