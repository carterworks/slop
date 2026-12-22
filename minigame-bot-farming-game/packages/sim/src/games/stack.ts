import type { GameDef, Json } from "../api.ts"
import type { Rng } from "../rng.ts"
import type { InputFrame, Minigame } from "./types.ts"
import { SCREEN_W } from "./types.ts"

const BLOCK_POOL = 64
const BASE_X = 45
const BASE_W = 42
const BASE_SPEED = 1.1
const SPEED_PER_LEVEL = 0.1
const MAX_SPEED = 5.2
const PERFECT_DIST = 1
const IDLE_DROP_TICKS = 300

export interface StackBlock {
  x: number
  w: number
}

export interface StackState {
  tick: number
  blockX: number
  blockW: number
  blockVx: number
  topX: number
  topW: number
  level: number
  blocks: StackBlock[]
  blockCount: number
  streak: number
  perfectTick: number
  lastDropTick: number
  lastDropX: number
  lastDropW: number
  idleTicks: number
  over: boolean
  deathY: number
}

const def: GameDef = {
  id: "stack",
  name: "Stackwise",
  tagline: "Gravity is a feature, not a bug.",
  price: 25,
  currency: "site",
  adMultiplier: 1.5,
  goodScore: 20,
  buttons: ["tap"],
  controls: "Space or tap to drop",
  starterProgram: [
    "// Stackwise starter: drop while the block is over the tower",
    "while (true) {",
    "  const s = await see()",
    '  if (s.phase === "ad") {',
    "    if (s.ad ? s.ad.closable : s.t > 15.5) closeAd()",
    "    continue",
    "  }",
    '  if (s.phase !== "game") continue',
    "  if (s.block && s.top && Math.abs(s.block.x - s.top.x) < 2) tap()",
    "}",
  ].join("\n"),
}

const speedFor = (level: number): number => Math.min(MAX_SPEED, BASE_SPEED + level * SPEED_PER_LEVEL)

const createBlock = (x: number, w: number): StackBlock => ({ x, w })

const spawnBlock = (state: StackState, rng: Rng): void => {
  state.blockW = state.topW
  state.blockVx = speedFor(state.level)
  const left = rng.next() < 0.5
  state.blockX = left ? state.blockW / 2 : SCREEN_W - state.blockW / 2
  if (!left) state.blockVx = -state.blockVx
}

const create = (rng: Rng): StackState => {
  const blocks: StackBlock[] = []
  for (let i = 0; i < BLOCK_POOL; i++) blocks.push(createBlock(0, 0))
  blocks[0] = createBlock(BASE_X, BASE_W)
  const state: StackState = {
    tick: 0,
    blockX: 0,
    blockW: BASE_W,
    blockVx: BASE_SPEED,
    topX: BASE_X,
    topW: BASE_W,
    level: 0,
    blocks,
    blockCount: 1,
    streak: 0,
    perfectTick: 0,
    lastDropTick: 0,
    lastDropX: BASE_X,
    lastDropW: BASE_W,
    idleTicks: 0,
    over: false,
    deathY: 0,
  }
  spawnBlock(state, rng)
  return state
}

const drop = (state: StackState, rng: Rng): boolean => {
  const dx = Math.abs(state.blockX - state.topX)
  state.lastDropTick = state.tick
  state.lastDropX = state.blockX
  state.lastDropW = state.blockW
  if (dx >= state.topW) {
    state.over = true
    state.deathY = 0
    return true
  }
  if (dx < PERFECT_DIST) {
    state.streak++
    state.perfectTick = state.tick
  } else {
    state.topX = (state.blockX + state.topX) / 2
    state.topW -= dx
    state.streak = 0
  }
  state.level++
  const pooled = state.blocks[state.blockCount % BLOCK_POOL]!
  pooled.x = state.topX
  pooled.w = state.topW
  state.blockCount++
  spawnBlock(state, rng)
  return false
}

const step = (state: StackState, input: InputFrame, rng: Rng): boolean => {
  if (state.over) return false
  state.tick++

  state.blockX += state.blockVx
  const minX = state.blockW / 2
  const maxX = SCREEN_W - state.blockW / 2
  if (state.blockX <= minX) {
    state.blockX = minX
    state.blockVx = Math.abs(state.blockVx)
  } else if (state.blockX >= maxX) {
    state.blockX = maxX
    state.blockVx = -Math.abs(state.blockVx)
  }

  state.idleTicks++
  if ((input.pressed & 1) !== 0 || state.idleTicks >= IDLE_DROP_TICKS) {
    state.idleTicks = 0
    return drop(state, rng)
  }
  return false
}

const score = (state: StackState): number => state.level

const observe = (
  state: StackState,
): { readonly vision: { readonly [k: string]: Json }; readonly motion: { readonly [k: string]: Json } } => ({
  vision: {
    block: { x: state.blockX, w: state.blockW },
    top: { x: state.topX, w: state.topW },
    level: state.level,
  },
  motion: {
    block: { vx: state.blockVx },
  },
})

export const stack: Minigame<StackState> = { def, create, step, score, observe }
