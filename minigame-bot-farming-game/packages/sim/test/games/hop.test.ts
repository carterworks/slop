import { describe, expect, it } from "vitest"
import type { Json } from "../../src/api.ts"
import { hop } from "../../src/games/hop.ts"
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

describe("hop", () => {
  it("is deterministic for a seed and an input stream", () => {
    const a = drive(hop, 7, policies.hop, 3000)
    const b = drive(hop, 7, policies.hop, 3000)
    expect(b.score).toBe(a.score)
    expect(JSON.stringify(hop.observe(b.state))).toBe(JSON.stringify(hop.observe(a.state)))
  })

  it("ends a round without input", () => {
    const run = drive(hop, 1, null, 2000)
    expect(run.ended).toBe(true)
    expect(run.ticks).toBeLessThan(600)
  })

  it("reaches goodScore with the reference policy on most seeds", () => {
    let passed = 0
    for (let seed = 1; seed <= 10; seed++) {
      if (drive(hop, seed, policies.hop, 10800).score >= hop.def.goodScore) passed++
    }
    expect(passed).toBeGreaterThanOrEqual(8)
  })

  it("ends a round eventually with the reference policy", () => {
    const run = drive(hop, 2, policies.hop, 10800)
    expect(run.ended).toBe(true)
  })

  it("observes the documented fields", () => {
    const run = drive(hop, 1, null, 10)
    const observation = hop.observe(run.state)
    expect(Object.keys(observation.vision).toSorted()).toEqual(["bird", "gap", "gates"])
    expect(Object.keys(observation.motion).toSorted()).toEqual(["bird", "speed"])
    expect(observation.vision.gates).toHaveLength(3)
  })

  it("ships a starter program that fits the default code limit", () => {
    expect(hop.def.starterProgram.length).toBeLessThanOrEqual(600)
    expect(hop.def.starterProgram).toContain("closeAd")
  })

  it("observes plain JSON that survives a round-trip", () => {
    const run = drive(hop, 3, policies.hop, 1200)
    const observation = hop.observe(run.state)
    expect(JSON.parse(JSON.stringify(observation))).toEqual(observation)
  })

  it("never loses score and ends on exactly one tick", () => {
    const rng = createRng(4)
    const state = hop.create(rng)
    let held = 0
    let previous = 0
    let ended = false
    for (let tick = 0; tick < 10800 && !ended; tick++) {
      let want = 0
      for (const name of policies.hop(merged(hop, state))) {
        const index = hop.def.buttons.indexOf(name)
        if (index >= 0) want |= 1 << index
      }
      const pressed = want & ~held
      held = want
      ended = hop.step(state, { held: want, pressed }, rng)
      expect(hop.score(state)).toBeGreaterThanOrEqual(previous)
      previous = hop.score(state)
    }
    expect(ended).toBe(true)
    expect(hop.step(state, { held: 0, pressed: 0 }, rng)).toBe(false)
    expect(hop.score(state)).toBe(previous)
  })
})
