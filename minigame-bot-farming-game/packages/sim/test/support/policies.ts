import type { GameId } from "../../src/api.ts"
import type { LanesState } from "../../src/games/lanes.ts"

/**
 * A reference player used by balance tests. Receives the merged vision+motion observation
 * (vision quantized/noisy only for cheap sensors; these policies see it exactly) and
 * returns the button names to hold this tick. Callers derive press edges.
 */
export type Policy = (obs: { readonly [k: string]: unknown }) => readonly string[]

const NONE: readonly string[] = []
const TAP: readonly string[] = ["tap"]
const LEFT: readonly string[] = ["left"]
const RIGHT: readonly string[] = ["right"]

const EMPTY: { readonly [k: string]: unknown } = {}

const asObject = (value: unknown): { readonly [k: string]: unknown } =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as { readonly [k: string]: unknown })
    : EMPTY

const asList = (value: unknown): readonly unknown[] => (Array.isArray(value) ? (value as readonly unknown[]) : [])

const asNumber = (value: unknown): number => (typeof value === "number" ? value : 0)

/** Hoppy Gap: flap once the bird falls a little below the gap's centre. */
const hop: Policy = (obs) => {
  const bird = asObject(obs.bird)
  const gap = asObject(obs.gap)
  if (asNumber(bird.y) > asNumber(gap.y) + 12 && asNumber(bird.vy) >= 0) return TAP
  return NONE
}

/** Stackwise: drop while the moving block is over the tower's centre. */
const stack: Policy = (obs) => {
  const block = asObject(obs.block)
  const top = asObject(obs.top)
  return Math.abs(asNumber(block.x) - asNumber(top.x)) <= 1.4 ? TAP : NONE
}

/** Lane Panic: with full state, plan the lane sequence through the visible rows; else stay safe greedily. */
const LANE_CENTERS = [15, 45, 75] as const
const LANE_BAND_START = 128.5
const LANE_BAND_END = 151.5
const LANE_BAND = 23
const LANE_CAR_SPEED = 2.5
const LANE_COLLISION = 24
const LANE_SLIDE_TICKS = 12
const LANE_PLAN_MARGIN = 4

/** Test harnesses pass the live state; a real observation only has the sensor fields. */
const lanePlanning = (value: unknown): LanesState | null => {
  const record = asObject(value)
  if (Array.isArray(record.rows) && typeof record.carX === "number" && typeof record.lane === "number") {
    return record as unknown as LanesState
  }
  return null
}

const laneOpen = (row: LanesState["rows"][number], lane: number): boolean => row.lanes[lane] === false

const laneSafe = (row: LanesState["rows"][number], x: number): boolean => {
  for (let lane = 0; lane < 3; lane++) {
    if (!row.lanes[lane]) continue
    if (Math.abs(x - LANE_CENTERS[lane]!) < LANE_COLLISION) return false
  }
  return true
}

const planLane = (state: LanesState): number => {
  const current = Math.max(0, Math.min(2, Math.round(state.lane)))
  const rows = state.rows.filter((row) => row.active && row.y - 4.5 < LANE_BAND_END).toSorted((a, b) => b.y - a.y)
  if (rows.length === 0) return current
  const speed = state.speed > 0 ? state.speed : 1
  const inBand = rows[0]!.y >= LANE_BAND_START
  const timeToBand = Math.max(0, (LANE_BAND_START - rows[0]!.y) / speed)
  const gaps: number[] = []
  for (let i = 1; i < rows.length; i++) {
    gaps.push(Math.max(0, (rows[i - 1]!.y - rows[i]!.y) / speed - LANE_BAND / speed))
  }

  const start = state.carX
  let best: number[] | null = null
  let bestLength = -1
  let bestCost = Number.POSITIVE_INFINITY
  const consider = (sequence: readonly number[]): void => {
    let moves = 0
    for (let i = 0; i < sequence.length; i++) {
      moves += Math.abs(sequence[i]! - (i === 0 ? current : sequence[i - 1]!))
    }
    const cost = moves * 0.5 + (sequence[0] === current ? 0 : 0.2)
    if (sequence.length > bestLength || (sequence.length === bestLength && cost < bestCost)) {
      bestLength = sequence.length
      bestCost = cost
      best = [...sequence]
    }
  }
  const walk = (index: number, lane: number, sequence: number[]): void => {
    consider(sequence)
    if (index >= rows.length) return
    const row = rows[index]!
    for (let next = 0; next < 3; next++) {
      if (!laneOpen(row, next)) continue
      if (index === 0) {
        if (inBand) {
          if (!laneSafe(row, start)) continue
        } else if (Math.abs(LANE_CENTERS[next]! - start) / LANE_CAR_SPEED > timeToBand + LANE_PLAN_MARGIN) {
          continue
        }
      } else if (Math.abs(next - lane) * LANE_SLIDE_TICKS > gaps[index - 1]! + LANE_PLAN_MARGIN) {
        continue
      }
      sequence.push(next)
      walk(index + 1, next, sequence)
      sequence.pop()
    }
  }
  walk(0, current, [])
  const chosen = best as unknown as number[] | null
  return chosen !== null && chosen.length > 0 ? chosen[0]! : current
}

const lanesFallback: Policy = (obs) => {
  const current = asNumber(obs.lane)
  const rows: { readonly [k: string]: unknown }[] = []
  for (const raw of asList(obs.rows)) rows.push(asObject(raw))
  const near = rows[0]
  if (near === undefined) return NONE
  let target = current
  let best = Number.POSITIVE_INFINITY
  for (let lane = 0; lane < 3; lane++) {
    if (asList(near.lanes)[lane] !== false) continue
    let cost = Math.abs(lane - current)
    for (let index = 1; index < rows.length && index < 4; index++) {
      if (asList(rows[index]!.lanes)[lane] !== false) cost += index === 1 ? 8 : 2
    }
    if (cost < best) {
      best = cost
      target = lane
    }
  }
  if (target === current) return NONE
  // A held button only makes an edge once, so release on alternating ticks.
  if (Math.floor(asNumber(near.y)) % 2 !== 0) return NONE
  return target < current ? LEFT : RIGHT
}

const lanes: Policy = (obs) => {
  const state = lanePlanning(obs.state)
  if (state === null) return lanesFallback(obs)
  if (state.tick % 2 !== 0) return NONE
  const target = planLane(state)
  if (target === Math.round(state.lane)) return NONE
  return target < state.lane ? LEFT : RIGHT
}

const PADDLE_ROW = 148
const DODGE_WINDOW = 60
const DODGE_REACH = 26
const DODGE_OFFSET = 22

/** Coin Drizzle: catch the next coin, side-step bombs that are about to land on us. */
const catchPolicy: Policy = (obs) => {
  const paddle = asObject(obs.paddle)
  const px = asNumber(paddle.x)
  let coinX = px
  let coinTime = Number.POSITIVE_INFINITY
  let bombX = 0
  let bombTime = Number.POSITIVE_INFINITY
  for (const raw of asList(obs.items)) {
    const item = asObject(raw)
    const vy = asNumber(item.vy)
    const time = vy > 0 ? (PADDLE_ROW - asNumber(item.y)) / vy : (PADDLE_ROW - asNumber(item.y)) * 0.02
    if (time < 0) {
      // A bomb still inside the catch window can kill us; keep dodging it.
      if (item.kind === "bomb" && asNumber(item.y) <= PADDLE_ROW + 8) {
        bombX = asNumber(item.x)
        bombTime = 0
      }
      continue
    }
    if (item.kind === "coin" && time < coinTime) {
      coinX = asNumber(item.x)
      coinTime = time
    } else if (item.kind === "bomb" && time < bombTime) {
      bombX = asNumber(item.x)
      bombTime = time
    }
  }
  let target = coinX
  if (bombTime < DODGE_WINDOW && Math.abs(bombX - px) < DODGE_REACH) {
    const coinThreat = Math.abs(coinX - bombX) < 18 && bombTime < coinTime + 10
    if (bombTime === 0 || coinThreat || coinTime > 6) {
      target = bombX < 45 ? Math.min(76, bombX + DODGE_OFFSET) : Math.max(14, bombX - DODGE_OFFSET)
    }
  }
  if (target < 14) target = 14
  if (target > 76) target = 76
  if (target < px - 1.5) return LEFT
  if (target > px + 1.5) return RIGHT
  return NONE
}

export const policies: Record<GameId, Policy> = {
  hop,
  stack,
  lanes,
  catch: catchPolicy,
}
