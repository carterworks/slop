import { describe, expect, it } from "vitest"
import type { Json } from "../../src/api.ts"
import { catchGame } from "../../src/games/catch.ts"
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

describe("catch", () => {
  it("is deterministic for a seed and an input stream", () => {
    const a = drive(catchGame, 7, policies.catch, 3000)
    const b = drive(catchGame, 7, policies.catch, 3000)
    expect(b.score).toBe(a.score)
    expect(JSON.stringify(catchGame.observe(b.state))).toBe(JSON.stringify(catchGame.observe(a.state)))
  })

  it("ends a round without input", () => {
    const run = drive(catchGame, 1, null, 3000)
    expect(run.ended).toBe(true)
    expect(run.ticks).toBeLessThan(2000)
  })

  it("reaches goodScore with the reference policy on most seeds", () => {
    let passed = 0
    for (let seed = 1; seed <= 10; seed++) {
      if (drive(catchGame, seed, policies.catch, 10800).score >= catchGame.def.goodScore) passed++
    }
    expect(passed).toBeGreaterThanOrEqual(8)
  })

  it("ends a round eventually with the reference policy", () => {
    const run = drive(catchGame, 2, policies.catch, 10800)
    expect(run.ended).toBe(true)
  })

  it("observes the documented fields", () => {
    const run = drive(catchGame, 1, null, 10)
    const observation = catchGame.observe(run.state)
    expect(Object.keys(observation.vision).toSorted()).toEqual(["items", "misses", "paddle"])
    expect(Object.keys(observation.motion)).toEqual(["items"])
    expect(observation.vision.paddle).toMatchObject({ w: 28 })
  })

  it("ships a starter program that fits the default code limit", () => {
    expect(catchGame.def.starterProgram.length).toBeLessThanOrEqual(600)
    expect(catchGame.def.starterProgram).toContain("closeAd")
  })

  it("observes plain JSON that survives a round-trip", () => {
    const run = drive(catchGame, 3, policies.catch, 1200)
    const observation = catchGame.observe(run.state)
    expect(JSON.parse(JSON.stringify(observation))).toEqual(observation)
  })

  it("never loses score and ends on exactly one tick", () => {
    const rng = createRng(4)
    const state = catchGame.create(rng)
    let held = 0
    let previous = 0
    let ended = false
    for (let tick = 0; tick < 10800 && !ended; tick++) {
      let want = 0
      for (const name of policies.catch(merged(catchGame, state))) {
        const index = catchGame.def.buttons.indexOf(name)
        if (index >= 0) want |= 1 << index
      }
      const pressed = want & ~held
      held = want
      ended = catchGame.step(state, { held: want, pressed }, rng)
      expect(catchGame.score(state)).toBeGreaterThanOrEqual(previous)
      previous = catchGame.score(state)
    }
    expect(ended).toBe(true)
    expect(catchGame.step(state, { held: 0, pressed: 0 }, rng)).toBe(false)
    expect(catchGame.score(state)).toBe(previous)
  })
})
