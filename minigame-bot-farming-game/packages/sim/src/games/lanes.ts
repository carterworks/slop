import type { GameDef, Json } from "../api.ts"
import type { Rng } from "../rng.ts"
import type { InputFrame, Minigame } from "./types.ts"
import { SCREEN_W } from "./types.ts"

const LANE_COUNT = 3
const LANE_W = SCREEN_W / LANE_COUNT
const LANE_HALF_W = LANE_W / 2
const ROW_POOL = 10
const ROW_SPACING = 44
const ROW_H = 9
const CAR_Y = 140
const CAR_HALF_H = 7
const CAR_HALF_W = 9
const SLIDE_TICKS = 12
const CAR_SPEED = LANE_W / SLIDE_TICKS
const START_SPEED = 0.9
const MAX_SPEED = 3.6
const SPEED_PER_SCORE = 0.012
const FIRST_ROW = 20
/**
 * Above this score a row with two blocked lanes needs a two-lane slide between rows, which the
 * row gap no longer allows; the review found those sequences from ~16.
 */
const TWO_BLOCKED_MAX_SCORE = 16
/** Row bottom/top band that can hit the car; the gap between bands is the time to change lanes. */
const ROW_BAND = ROW_H + CAR_HALF_H * 2
const availableShiftTicks = (speed: number): number => (ROW_SPACING - ROW_BAND) / speed - 1
const shiftTicks = (from: number, to: number): number => Math.abs(from - to) * SLIDE_TICKS

export interface LanesRow {
  y: number
  lanes: boolean[]
  scored: boolean
  active: boolean
}

export interface LanesState {
  tick: number
  lane: number
  fromLane: number
  slideTicks: number
  carX: number
  rows: LanesRow[]
  score: number
  speed: number
  spawnCooldown: number
  over: boolean
  deathLane: number
  deathX: number
  deathY: number
  lastScoreTick: number
  crashTick: number
}

const def: GameDef = {
  id: "lanes",
  name: "Lane Panic",
  tagline: "Three lanes, two of them are lies.",
  price: 120,
  currency: "site",
  adMultiplier: 2.2,
  goodScore: 40,
  buttons: ["left", "right"],
  controls: "Left/right arrows or tap the sides",
  starterProgram: [
    "// stay in an open lane",
    "while (true) {",
    "  const s = await see()",
    '  if (s.phase === "ad") { if (s.ad ? s.ad.closable : s.t > 15.5) closeAd(); continue }',
    '  if (s.phase !== "game") continue',
    "  const rows = s.rows || [], row = rows[0]",
    "  if (!row) continue",
    "  let t = s.lane",
    "  if (row.lanes[t]) {",
    "    let b = 99",
    "    for (let i = 0; i < 3; i++) {",
    "      if (row.lanes[i]) continue",
    "      let c = Math.abs(i - t)",
    "      for (let j = 1; j < rows.length; j++) if (rows[j].lanes[i]) c++",
    "      if (c < b) { b = c; t = i }",
    "    }",
    "  }",
    '  if (t < s.lane) tap("left")',
    '  else if (t > s.lane) tap("right")',
    "}",
  ].join("\n"),
}

const laneCenter = (lane: number): number => LANE_HALF_W + lane * LANE_W

const createRow = (): LanesRow => ({ y: 999, lanes: [false, false, false], scored: false, active: false })

const create = (_rng: Rng): LanesState => ({
  tick: 0,
  lane: 1,
  fromLane: 1,
  slideTicks: 0,
  carX: laneCenter(1),
  rows: Array.from({ length: ROW_POOL }, createRow),
  score: 0,
  speed: START_SPEED,
  spawnCooldown: FIRST_ROW,
  over: false,
  deathLane: 1,
  deathX: laneCenter(1),
  deathY: CAR_Y,
  lastScoreTick: 0,
  crashTick: 0,
})

const isReachable = (from: readonly boolean[], to: readonly boolean[], budget: number): boolean => {
  for (let lane = 0; lane < LANE_COUNT; lane++) {
    if (to[lane]) continue
    for (let previous = 0; previous < LANE_COUNT; previous++) {
      if (!from[previous] && shiftTicks(previous, lane) <= budget) return true
    }
  }
  return false
}

/** A 0-only row followed by a 2-only row is impossible once the speed outruns the lane slide. */
const keepReachable = (from: readonly boolean[], to: boolean[], speed: number): void => {
  if (isReachable(from, to, availableShiftTicks(speed))) return
  let best = -1
  let bestTicks = Number.POSITIVE_INFINITY
  for (let lane = 0; lane < LANE_COUNT; lane++) {
    if (!to[lane]) continue
    for (let previous = 0; previous < LANE_COUNT; previous++) {
      if (from[previous]) continue
      const ticks = shiftTicks(previous, lane)
      if (ticks < bestTicks) {
        bestTicks = ticks
        best = lane
      }
    }
  }
  if (best >= 0) to[best] = false
}

const spawnRow = (state: LanesState, rng: Rng): void => {
  let row: LanesRow | undefined
  let previous: LanesRow | undefined
  for (let i = 0; i < state.rows.length; i++) {
    const candidate = state.rows[i]!
    if (!candidate.active) {
      row ??= candidate
      continue
    }
    if (previous === undefined || candidate.y < previous.y) previous = candidate
  }
  if (row === undefined) return
  row.active = true
  row.scored = false
  row.y = -12
  row.lanes[0] = false
  row.lanes[1] = false
  row.lanes[2] = false
  const twoBlocked = state.score < TWO_BLOCKED_MAX_SCORE && rng.next() < Math.min(0.8, 0.15 + state.score * 0.006)
  const count = twoBlocked ? 2 : 1
  let placed = 0
  while (placed < count) {
    const lane = rng.int(LANE_COUNT)
    if (!row.lanes[lane]) {
      row.lanes[lane] = true
      placed++
    }
  }
  if (previous !== undefined) keepReachable(previous.lanes, row.lanes, state.speed)
}

const step = (state: LanesState, input: InputFrame, rng: Rng): boolean => {
  if (state.over) return false
  state.tick++

  if ((input.pressed & 1) !== 0) {
    if (state.lane > 0) {
      state.fromLane = state.lane
      state.lane--
      state.slideTicks = SLIDE_TICKS
    }
  } else if ((input.pressed & 2) !== 0) {
    if (state.lane < LANE_COUNT - 1) {
      state.fromLane = state.lane
      state.lane++
      state.slideTicks = SLIDE_TICKS
    }
  }

  if (state.slideTicks > 0) state.slideTicks--
  const targetX = laneCenter(state.lane)
  if (state.carX < targetX) state.carX = Math.min(targetX, state.carX + CAR_SPEED)
  else if (state.carX > targetX) state.carX = Math.max(targetX, state.carX - CAR_SPEED)

  state.spawnCooldown -= state.speed
  if (state.spawnCooldown <= 0) {
    spawnRow(state, rng)
    state.spawnCooldown += ROW_SPACING
  }

  const rows = state.rows
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!
    if (!row.active) continue
    row.y += state.speed
    if (row.y + ROW_H / 2 > CAR_Y - CAR_HALF_H && row.y - ROW_H / 2 < CAR_Y + CAR_HALF_H) {
      for (let lane = 0; lane < LANE_COUNT; lane++) {
        if (!row.lanes[lane]) continue
        if (Math.abs(state.carX - laneCenter(lane)) < CAR_HALF_W + LANE_HALF_W) {
          state.over = true
          state.deathLane = state.lane
          state.deathX = state.carX
          state.deathY = CAR_Y
          state.crashTick = state.tick
          return true
        }
      }
    }
    if (!row.scored && row.y - ROW_H / 2 > CAR_Y + CAR_HALF_H) {
      row.scored = true
      state.score++
      state.lastScoreTick = state.tick
    }
    if (row.y - ROW_H / 2 > 170) row.active = false
  }

  state.speed = Math.min(MAX_SPEED, START_SPEED + state.score * SPEED_PER_SCORE)
  return false
}

const score = (state: LanesState): number => state.score

const observe = (
  state: LanesState,
): { readonly vision: { readonly [k: string]: Json }; readonly motion: { readonly [k: string]: Json } } => {
  const coming: LanesRow[] = []
  for (let i = 0; i < state.rows.length; i++) {
    const row = state.rows[i]!
    if (row.active && row.y - ROW_H / 2 < CAR_Y + CAR_HALF_H) coming.push(row)
  }
  coming.sort((a, b) => b.y - a.y)
  const rows: Json[] = []
  for (let i = 0; i < coming.length && i < 4; i++) {
    const row = coming[i]!
    rows.push({ y: row.y, lanes: [row.lanes[0] === true, row.lanes[1] === true, row.lanes[2] === true] })
  }
  return {
    vision: {
      lane: state.lane,
      rows,
    },
    motion: {
      speed: state.speed,
    },
  }
}

export const lanes: Minigame<LanesState> = { def, create, step, score, observe }
