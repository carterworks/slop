import { describe, expect, it } from "vitest"
import type { Json } from "../../src/api.ts"
import { stack } from "../../src/games/stack.ts"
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

describe("stack", () => {
  it("is deterministic for a seed and an input stream", () => {
    const a = drive(stack, 7, policies.stack, 3000)
    const b = drive(stack, 7, policies.stack, 3000)
    expect(b.score).toBe(a.score)
    expect(JSON.stringify(stack.observe(b.state))).toBe(JSON.stringify(stack.observe(a.state)))
  })

  it("ends a round without input", () => {
    const run = drive(stack, 1, null, 3000)
    expect(run.ended).toBe(true)
    expect(run.ticks).toBeLessThan(2000)
  })

  it("reaches goodScore with the reference policy on most seeds", () => {
    let passed = 0
    for (let seed = 1; seed <= 10; seed++) {
      if (drive(stack, seed, policies.stack, 10800).score >= stack.def.goodScore) passed++
    }
    expect(passed).toBeGreaterThanOrEqual(8)
  })

  it("ends a round eventually with the reference policy", () => {
    const run = drive(stack, 2, policies.stack, 10800)
    expect(run.ended).toBe(true)
  })

  it("observes the documented fields", () => {
    const run = drive(stack, 1, null, 10)
    const observation = stack.observe(run.state)
    expect(Object.keys(observation.vision).toSorted()).toEqual(["block", "level", "top"])
    expect(Object.keys(observation.motion)).toEqual(["block"])
  })

  it("ships a starter program that fits the default code limit", () => {
    expect(stack.def.starterProgram.length).toBeLessThanOrEqual(600)
    expect(stack.def.starterProgram).toContain("closeAd")
  })

  it("observes plain JSON that survives a round-trip", () => {
    const run = drive(stack, 3, policies.stack, 1200)
    const observation = stack.observe(run.state)
    expect(JSON.parse(JSON.stringify(observation))).toEqual(observation)
  })

  it("never loses score and ends on exactly one tick", () => {
    const rng = createRng(4)
    const state = stack.create(rng)
    let held = 0
    let previous = 0
    let ended = false
    for (let tick = 0; tick < 10800 && !ended; tick++) {
      let want = 0
      for (const name of policies.stack(merged(stack, state))) {
        const index = stack.def.buttons.indexOf(name)
        if (index >= 0) want |= 1 << index
      }
      const pressed = want & ~held
      held = want
      ended = stack.step(state, { held: want, pressed }, rng)
      expect(stack.score(state)).toBeGreaterThanOrEqual(previous)
      previous = stack.score(state)
    }
    expect(ended).toBe(true)
    expect(stack.step(state, { held: 0, pressed: 0 }, rng)).toBe(false)
    expect(stack.score(state)).toBe(previous)
  })
})
