import type { GameDef, Json } from "../api.ts"
import type { Rng } from "../rng.ts"
import type { InputFrame, Minigame } from "./types.ts"
import { SCREEN_H, SCREEN_W } from "./types.ts"

const PADDLE_W = 28
const PADDLE_Y = 148
const PADDLE_SPEED = 1.8
const PADDLE_HALF = PADDLE_W / 2
const ITEM_POOL = 16
const ITEM_R = 3.5
const CATCH_HALF = PADDLE_HALF + ITEM_R
const MAX_MISSES = 3
const FIRST_SPAWN = 28
const START_INTERVAL = 60
const MIN_INTERVAL = 36
const INTERVAL_STEP = 0.7
const START_BOMB_CHANCE = 0.07
const BOMB_CHANCE_STEP = 0.004
const MAX_BOMB_CHANCE = 0.22

export interface CatchItem {
  x: number
  y: number
  vy: number
  kind: "coin" | "bomb"
  active: boolean
}

export interface CatchState {
  tick: number
  paddleX: number
  items: CatchItem[]
  score: number
  misses: number
  spawnCooldown: number
  over: boolean
  deathCause: "bomb" | "misses" | null
  deathY: number
  lastScoreTick: number
  catchTick: number
  catchX: number
}

const def: GameDef = {
  id: "catch",
  name: "Coin Drizzle",
  tagline: "Free money, with a small blast radius.",
  price: 600,
  currency: "site",
  adMultiplier: 3.5,
  goodScore: 30,
  buttons: ["left", "right"],
  controls: "Hold left/right arrows or hold the screen sides",
  starterProgram: [
    "// catch coins, dodge bombs",
    "while (true) {",
    "  const s = await see()",
    '  if (s.phase === "ad") {',
    "    if (s.ad ? s.ad.closable : s.t > 15.5) closeAd()",
    "    continue",
    "  }",
    '  if (s.phase !== "game" || !s.items || !s.paddle) continue',
    "  const p = s.paddle.x",
    '  const m = d => {release(d === "left" ? "right" : "left"); press(d)}',
    '  const b = s.items.find(i => i.kind === "bomb" && Math.abs(i.x - p) < 18)',
    '  const c = s.items.find(i => i.kind === "coin")',
    '  if (b) m(b.x < p ? "right" : "left")',
    '  else if (c && Math.abs(c.x - p) > 2) m(c.x < p ? "left" : "right")',
    '  else {release("left"); release("right")}',
    "}",
  ].join("\n"),
}

const createItem = (): CatchItem => ({ x: 0, y: 0, vy: 0, kind: "coin", active: false })

const create = (_rng: Rng): CatchState => {
  const items: CatchItem[] = []
  for (let i = 0; i < ITEM_POOL; i++) items.push(createItem())
  return {
    tick: 0,
    paddleX: SCREEN_W / 2,
    items,
    score: 0,
    misses: 0,
    spawnCooldown: FIRST_SPAWN,
    over: false,
    deathCause: null,
    deathY: 0,
    lastScoreTick: 0,
    catchTick: 0,
    catchX: SCREEN_W / 2,
  }
}

const spawn = (state: CatchState, rng: Rng): void => {
  let item: CatchItem | undefined
  for (let i = 0; i < state.items.length; i++) {
    const candidate = state.items[i]!
    if (!candidate.active) {
      item = candidate
      break
    }
  }
  if (item === undefined) return
  const bombChance = Math.min(MAX_BOMB_CHANCE, START_BOMB_CHANCE + state.score * BOMB_CHANCE_STEP)
  const bomb = rng.next() < bombChance
  item.kind = bomb ? "bomb" : "coin"
  item.x = rng.range(8, SCREEN_W - 8)
  item.y = -6
  item.vy = bomb ? rng.range(1.0, 1.7) : rng.range(0.9, 1.5)
  item.active = true
}

const step = (state: CatchState, input: InputFrame, rng: Rng): boolean => {
  if (state.over) return false
  state.tick++

  let direction = 0
  if ((input.held & 1) !== 0) direction--
  if ((input.held & 2) !== 0) direction++
  state.paddleX += direction * PADDLE_SPEED
  if (state.paddleX < PADDLE_HALF) state.paddleX = PADDLE_HALF
  if (state.paddleX > SCREEN_W - PADDLE_HALF) state.paddleX = SCREEN_W - PADDLE_HALF

  state.spawnCooldown--
  if (state.spawnCooldown <= 0) {
    spawn(state, rng)
    state.spawnCooldown = Math.max(MIN_INTERVAL, START_INTERVAL - state.score * INTERVAL_STEP)
  }

  const items = state.items
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!
    if (!item.active) continue
    item.y += item.vy
    if (item.y + ITEM_R >= PADDLE_Y - 3 && item.y - ITEM_R <= PADDLE_Y + 3) {
      if (Math.abs(item.x - state.paddleX) <= CATCH_HALF) {
        item.active = false
        if (item.kind === "bomb") {
          state.over = true
          state.deathCause = "bomb"
          state.deathY = item.y
          return true
        }
        state.score++
        state.lastScoreTick = state.tick
        state.catchTick = state.tick
        state.catchX = item.x
        continue
      }
    }
    if (item.y - ITEM_R > SCREEN_H) {
      item.active = false
      if (item.kind === "coin") {
        state.misses++
        if (state.misses >= MAX_MISSES) {
          state.over = true
          state.deathCause = "misses"
          state.deathY = SCREEN_H
          return true
        }
      }
    }
  }
  return false
}

const score = (state: CatchState): number => state.score

const observe = (
  state: CatchState,
): { readonly vision: { readonly [k: string]: Json }; readonly motion: { readonly [k: string]: Json } } => {
  const nearest: CatchItem[] = []
  for (let i = 0; i < state.items.length; i++) {
    const item = state.items[i]!
    if (item.active) nearest.push(item)
  }
  nearest.sort((a, b) => b.y - a.y)
  const items: Json[] = []
  const velocities: Json[] = []
  for (let i = 0; i < nearest.length && i < 6; i++) {
    const item = nearest[i]!
    items.push({ x: item.x, y: item.y, kind: item.kind })
    velocities.push({ vy: item.vy })
  }
  return {
    vision: {
      paddle: { x: state.paddleX, w: PADDLE_W },
      items,
      misses: state.misses,
    },
    motion: {
      items: velocities,
    },
  }
}

export const catchGame: Minigame<CatchState> = { def, create, step, score, observe }

export { catchGame as catch }
