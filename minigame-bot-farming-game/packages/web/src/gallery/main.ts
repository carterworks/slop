import { createRng, minigames } from "@farm/sim"
import type { GameId, ScreenRef } from "@farm/sim"
import type { RenderTheme } from "../render/types.ts"
import { gameRenderers } from "../render/games/index.ts"

type Fields = { readonly [key: string]: unknown }
type Policy = (vision: Fields, motion: Fields) => readonly string[]

const asObject = (value: unknown): Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Fields) : {}
const asList = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])
const asNumber = (value: unknown): number => (typeof value === "number" ? value : 0)

const NONE: readonly string[] = []
const TAP: readonly string[] = ["tap"]
const LEFT: readonly string[] = ["left"]
const RIGHT: readonly string[] = ["right"]

const policies: Record<GameId, Policy> = {
  hop: (vision) => {
    const bird = asObject(vision.bird)
    const gap = asObject(vision.gap)
    return asNumber(bird.y) > asNumber(gap.y) + 12 ? TAP : NONE
  },
  stack: (vision) => {
    const block = asObject(vision.block)
    const top = asObject(vision.top)
    return Math.abs(asNumber(block.x) - asNumber(top.x)) <= 1.4 ? TAP : NONE
  },
  lanes: (vision) => {
    const current = asNumber(vision.lane)
    const rows: Fields[] = []
    for (const raw of asList(vision.rows)) rows.push(asObject(raw))
    if (rows.length === 0) return NONE
    let target = current
    let best = Number.POSITIVE_INFINITY
    for (let lane = 0; lane < 3; lane++) {
      let cost = Math.abs(lane - current) * 0.5
      for (let index = 0; index < rows.length && index < 3; index++) {
        if (asList(rows[index]!.lanes)[lane] !== false) cost += index === 0 ? 100 : index === 1 ? 8 : 2
      }
      if (cost < best) {
        best = cost
        target = lane
      }
    }
    if (target === current) return NONE
    if (Math.floor(asNumber(rows[0]!.y)) % 2 !== 0) return NONE
    return target < current ? LEFT : RIGHT
  },
  catch: (vision, motion) => {
    const px = asNumber(asObject(vision.paddle).x)
    const items = asList(vision.items)
    const speeds = asList(motion.items)
    let coinX = px
    let coinTime = Number.POSITIVE_INFINITY
    let bombX = 0
    let bombTime = Number.POSITIVE_INFINITY
    for (let index = 0; index < items.length; index++) {
      const item = asObject(items[index])
      const vy = asNumber(asObject(speeds[index]).vy)
      if (vy <= 0) continue
      const time = (148 - asNumber(item.y)) / vy
      if (time < 0) continue
      if (item.kind === "coin" && time < coinTime) {
        coinX = asNumber(item.x)
        coinTime = time
      } else if (item.kind === "bomb" && time < bombTime) {
        bombX = asNumber(item.x)
        bombTime = time
      }
    }
    let target = coinX
    if (bombTime < 60 && Math.abs(bombX - px) < 26) {
      const threat = Math.abs(coinX - bombX) < 18 && bombTime < coinTime + 10
      if (threat || coinTime > 6) target = bombX < 45 ? Math.min(76, bombX + 22) : Math.max(14, bombX - 22)
    }
    if (target < 14) target = 14
    if (target > 76) target = 76
    if (target < px - 1.5) return LEFT
    if (target > px + 1.5) return RIGHT
    return NONE
  },
}

const THEMES: Readonly<Record<"dark" | "light", RenderTheme>> = {
  dark: {
    dark: true,
    bg: "#0e1013",
    fg: "#f2f3f5",
    muted: "#8b929c",
    accent: "#ff6a2b",
    good: "#3ddc97",
    bad: "#ff7a85",
  },
  light: {
    dark: false,
    bg: "#f4f3f0",
    fg: "#14161a",
    muted: "#6b7078",
    accent: "#c2410c",
    good: "#0b7a4b",
    bad: "#c0322b",
  },
}

interface Variant {
  readonly quality: "thumb" | "full"
  readonly dark: boolean
}

const VARIANTS: readonly Variant[] = [
  { quality: "thumb", dark: true },
  { quality: "thumb", dark: false },
  { quality: "full", dark: true },
  { quality: "full", dark: false },
]

interface Tile {
  readonly id: GameId
  readonly quality: "thumb" | "full"
  readonly theme: RenderTheme
  readonly canvas: HTMLCanvasElement
  readonly ctx: CanvasRenderingContext2D
  seedBase: number
  round: number
  state: unknown
  rng: ReturnType<typeof createRng>
  screen: ScreenRef
  over: number
  held: number
  width: number
  height: number
}

const GAMES: readonly GameId[] = ["hop", "stack", "lanes", "catch"]

const reset = (tile: Tile): void => {
  const game = minigames[tile.id]
  tile.seedBase += 1
  tile.rng = createRng(tile.seedBase * 7919 + tile.round * 104729)
  tile.state = game.create(tile.rng)
  tile.held = 0
  tile.over = 0
  tile.screen = { game: tile.id, phase: "game", state: tile.state, ad: null, score: 0, phaseTicks: 0 }
}

const tick = (tile: Tile): void => {
  const game = minigames[tile.id]
  if (tile.over > 0) {
    tile.over += 1
    if (tile.over > 60) {
      tile.round += 1
      reset(tile)
      return
    }
    tile.screen = {
      game: tile.id,
      phase: "over",
      state: tile.state,
      ad: null,
      score: game.score(tile.state),
      phaseTicks: tile.over,
    }
    return
  }
  const observation = game.observe(tile.state)
  let held = 0
  for (const button of policies[tile.id](observation.vision, observation.motion)) {
    const index = game.def.buttons.indexOf(button)
    if (index >= 0) held |= 1 << index
  }
  const pressed = held & ~tile.held
  tile.held = held
  const ended = game.step(tile.state, { held, pressed }, tile.rng)
  tile.screen = {
    game: tile.id,
    phase: ended ? "over" : "game",
    state: tile.state,
    ad: null,
    score: game.score(tile.state),
    phaseTicks: ended ? 0 : ((tile.state as { tick?: number }).tick ?? 0),
  }
  if (ended) tile.over = 1
}

const build = (): Tile[] => {
  const root = document.querySelector("#gallery")
  if (root === null) throw new Error("gallery root missing")
  const tiles: Tile[] = []
  let seedBase = 1
  for (const id of GAMES) {
    const section = document.createElement("section")
    const title = document.createElement("h2")
    title.textContent = `${minigames[id].def.name} — ${minigames[id].def.tagline}`
    const row = document.createElement("div")
    row.className = "row"
    section.append(title, row)
    for (const variant of VARIANTS) {
      const figure = document.createElement("figure")
      const canvas = document.createElement("canvas")
      const caption = document.createElement("figcaption")
      caption.textContent = `${variant.quality} · ${variant.dark ? "dark" : "light"}`
      figure.append(canvas, caption)
      const ctx = canvas.getContext("2d")
      if (ctx === null) throw new Error("2d context unavailable")
      row.append(figure)
      const tile: Tile = {
        id,
        quality: variant.quality,
        theme: THEMES[variant.dark ? "dark" : "light"],
        canvas,
        ctx,
        seedBase: seedBase++,
        round: 0,
        state: null,
        rng: createRng(seedBase),
        screen: { game: id, phase: "game", state: null, ad: null, score: 0, phaseTicks: 0 },
        over: 0,
        held: 0,
        width: 0,
        height: 0,
      }
      reset(tile)
      tiles.push(tile)
    }
    root.append(section)
  }
  return tiles
}

const tiles = build()
Object.assign(window, { __farmGallery: tiles })

const resize = (): void => {
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  for (const tile of tiles) {
    const rect = tile.canvas.getBoundingClientRect()
    tile.width = Math.max(1, rect.width)
    tile.height = Math.max(1, rect.height)
    tile.canvas.width = Math.round(tile.width * dpr)
    tile.canvas.height = Math.round(tile.height * dpr)
    tile.ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  }
}

const draw = (tile: Tile, time: number): void => {
  gameRenderers[tile.id](tile.ctx, tile.screen, {
    width: tile.width,
    height: tile.height,
    quality: tile.quality,
    time,
    theme: tile.theme,
  })
}

const STEP_MS = 1000 / 60
let last = 0
let accumulator = 0

const frame = (now: number): void => {
  if (last === 0) last = now
  accumulator += Math.min(100, now - last)
  last = now
  let steps = Math.floor(accumulator / STEP_MS)
  if (steps > 4) {
    steps = 4
    accumulator = 0
  } else {
    accumulator -= steps * STEP_MS
  }
  for (let step = 0; step < steps; step++) for (const tile of tiles) tick(tile)
  for (const tile of tiles) draw(tile, now)
  requestAnimationFrame(frame)
}

resize()
requestAnimationFrame(frame)
window.addEventListener("resize", resize)
