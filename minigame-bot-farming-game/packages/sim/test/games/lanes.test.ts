import { describe, expect, it } from "vitest"
import type { Json } from "../../src/api.ts"
import { lanes } from "../../src/games/lanes.ts"
import type { Minigame } from "../../src/games/types.ts"
import { createRng } from "../../src/rng.ts"
import { policies, type Policy } from "../support/policies.ts"

type JsonObj = { readonly [k: string]: Json }

const isJsonObj = (value: Json | undefined): value is JsonObj =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const mergeValues = (vision: Json, motion: Json): Json => {
  if (isJsonObj(vision) && isJsonObj(motion)) {
    const out: Record<string, Json> = {}
    for (const key in vision) out[key] = vision[key] as Json
    for (const key in motion) {
      const left = vision[key]
      const right = motion[key] as Json
      out[key] = left === undefined ? right : mergeValues(left, right)
    }
    return out
  }
  if (Array.isArray(vision) && Array.isArray(motion)) {
    return vision.map((value, index) => (index < motion.length ? mergeValues(value, motion[index] as Json) : value))
  }
  return motion
}

const merged = <S>(game: Minigame<S>, state: S): Record<string, Json> => {
  const observation = game.observe(state)
  const out: Record<string, Json> = {}
  for (const key in observation.vision) out[key] = observation.vision[key] as Json
  for (const key in observation.motion) {
    const left = observation.vision[key]
    const right = observation.motion[key] as Json
    out[key] = left === undefined ? right : mergeValues(left, right)
  }
  // The reference player may plan from the live state; bots only ever see the sensor fields.
  out.state = state as unknown as Json
  return out
}

interface Outcome<S> {
  readonly state: S
  readonly score: number
  readonly ticks: number
  readonly ended: boolean
}

const drive = <S>(game: Minigame<S>, seed: number, policy: Policy | null, maxTicks: number): Outcome<S> => {
  const rng = createRng(seed)
  const state = game.create(rng)
  const buttons = game.def.buttons
  let held = 0
  let ticks = 0
  let ended = false
  while (ticks < maxTicks) {
    let want = 0
    if (policy !== null) {
      for (const name of policy(merged(game, state))) {
        const index = buttons.indexOf(name)
        if (index >= 0) want |= 1 << index
      }
    }
    const pressed = want & ~held
    held = want
    ended = game.step(state, { held: want, pressed }, rng)
    ticks++
    if (ended) break
  }
  return { state, score: game.score(state), ticks, ended }
}

describe("lanes", () => {
  it("is deterministic for a seed and an input stream", () => {
    const a = drive(lanes, 7, policies.lanes, 3000)
    const b = drive(lanes, 7, policies.lanes, 3000)
    expect(b.score).toBe(a.score)
    expect(JSON.stringify(lanes.observe(b.state))).toBe(JSON.stringify(lanes.observe(a.state)))
  })

  it("ends a round without input", () => {
    const run = drive(lanes, 1, null, 4000)
    expect(run.ended).toBe(true)
    expect(run.ticks).toBeLessThan(900)
  })

  it("reaches goodScore with the reference policy on most seeds", () => {
    let passed = 0
    for (let seed = 1; seed <= 10; seed++) {
      if (drive(lanes, seed, policies.lanes, 10800).score >= lanes.def.goodScore) passed++
    }
    expect(passed).toBeGreaterThanOrEqual(8)
  })

  it("ends a round eventually with the reference policy", () => {
    const run = drive(lanes, 2, policies.lanes, 10800)
    expect(run.ended).toBe(true)
  })

  it("observes the documented fields", () => {
    const run = drive(lanes, 1, null, 10)
    const observation = lanes.observe(run.state)
    expect(Object.keys(observation.vision).toSorted()).toEqual(["lane", "rows"])
    expect(Object.keys(observation.motion)).toEqual(["speed"])
    expect(observation.vision.lane).toBe(1)
  })

  it("ships a starter program that fits the default code limit", () => {
    expect(lanes.def.starterProgram.length).toBeLessThanOrEqual(600)
    expect(lanes.def.starterProgram).toContain("closeAd")
  })

  it("observes plain JSON that survives a round-trip", () => {
    const run = drive(lanes, 3, policies.lanes, 1200)
    const observation = lanes.observe(run.state)
    expect(JSON.parse(JSON.stringify(observation))).toEqual(observation)
  })

  it("never loses score and ends on exactly one tick", () => {
    const rng = createRng(4)
    const state = lanes.create(rng)
    let held = 0
    let previous = 0
    let ended = false
    for (let tick = 0; tick < 10800 && !ended; tick++) {
      let want = 0
      for (const name of policies.lanes(merged(lanes, state))) {
        const index = lanes.def.buttons.indexOf(name)
        if (index >= 0) want |= 1 << index
      }
      const pressed = want & ~held
      held = want
      ended = lanes.step(state, { held: want, pressed }, rng)
      expect(lanes.score(state)).toBeGreaterThanOrEqual(previous)
      previous = lanes.score(state)
    }
    expect(ended).toBe(true)
    expect(lanes.step(state, { held: 0, pressed: 0 }, rng)).toBe(false)
    expect(lanes.score(state)).toBe(previous)
  })

  it("retargets a slide without snapping the car back to the old lane centre", () => {
    const rng = createRng(3)
    const state = lanes.create(rng)
    lanes.step(state, { held: 2, pressed: 2 }, rng)
    for (let tick = 0; tick < 4; tick++) lanes.step(state, { held: 2, pressed: 0 }, rng)
    const before = state.carX
    lanes.step(state, { held: 1, pressed: 1 }, rng)
    expect(state.lane).toBe(1)
    // CAR_SPEED = LANE_W / SLIDE_TICKS = 30 / 12
    expect(Math.abs(state.carX - before)).toBeLessThanOrEqual(2.5 + 1e-9)
    expect(state.carX).toBeLessThan(before)
  })

  it("spaces rows so every consecutive pair is reachable at the current speed", () => {
    const ROW_BAND = 9 + 7 * 2
    const CAR_SPEED = 30 / 12
    const CENTERS = [15, 45, 75]
    const SAFE = 24
    const STEP = 0.5
    const safeXs = (blocked: readonly boolean[]): number[] => {
      const out: number[] = []
      for (let x = CENTERS[0]!; x <= CENTERS[2]!; x += STEP) {
        if (blocked.every((isBlocked, lane) => !isBlocked || Math.abs(x - CENTERS[lane]!) >= SAFE)) out.push(x)
      }
      return out
    }
    const maskOf = (blockedLanes: readonly boolean[]): number =>
      blockedLanes.reduce((mask, blocked, lane) => mask | (blocked ? 1 << lane : 0), 0)
    const BOOLEAN_MASKS: readonly (readonly boolean[])[] = Array.from({ length: 8 }, (_, mask) => [
      (mask & 1) !== 0,
      (mask & 2) !== 0,
      (mask & 4) !== 0,
    ])
    const safeByMask = BOOLEAN_MASKS.map(safeXs)
    const travel = Array.from({ length: 64 }, (_, index) => {
      const left = safeByMask[index >> 3]!
      const right = safeByMask[index & 7]!
      let best = Number.POSITIVE_INFINITY
      for (const x of left) for (const y of right) best = Math.min(best, Math.abs(x - y))
      return best
    })

    const violations: string[] = []
    for (const forcedScore of [10, 30, 60]) {
      const speed = Math.min(3.6, 0.9 + forcedScore * 0.012)
      for (const seed of [1, 2]) {
        const rng = createRng(seed)
        const state = lanes.create(rng)
        for (let tick = 0; tick < 20_000 && violations.length === 0; tick++) {
          state.score = forcedScore
          state.speed = speed
          lanes.step(state, { held: 0, pressed: 0 }, rng)
          state.over = false
          // Retire rows before the collision band: an early return would skip moving the rest of the pool.
          for (const row of state.rows) if (row.active && row.y > 120) row.active = false
          const rows = state.rows.filter((row) => row.active).toSorted((a, b) => b.y - a.y)
          for (let i = 0; i + 1 < rows.length; i++) {
            const ahead = rows[i]!
            const behind = rows[i + 1]!
            const gap = ahead.y - behind.y
            const availableTicks = (gap - ROW_BAND) / speed
            const requiredTicks = travel[maskOf(ahead.lanes) * 8 + maskOf(behind.lanes)]! / CAR_SPEED
            // One tick of reaction slack: a pair exactly at the limit is not playable.
            if (availableTicks < requiredTicks + 1) {
              violations.push(
                `score ${forcedScore} seed ${seed} tick ${tick}: gap ${gap.toFixed(1)} gives ${availableTicks.toFixed(1)} ticks, needs ${requiredTicks.toFixed(1)}`,
              )
              break
            }
          }
        }
      }
    }
    expect(violations).toEqual([])
  })
})
