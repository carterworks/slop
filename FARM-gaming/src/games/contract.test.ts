import { describe, expect, it } from "vitest"
import { instantSleep, playBotGame } from "../bot/engine.ts"
import { checkProgram, STARTING_RULES, type Program } from "./blocks.ts"
import { seedFrom } from "../lib/rng.ts"
import { advance, checkAction, isOver, parseAction, SHARED_VIEW_KEYS } from "./contract.ts"
import { GAME_IDS, gameById, MAX_PAYOUT_MULTIPLE, payoutFor, type GameId } from "./registry.ts"
import { GAME_UIS } from "./ui.gen.ts"

/**
 * Every folder in src/games is held to this contract automatically. A new game
 * that passes these tests works in BuxBonanza, FARMhand and the economy.
 */
const seed = seedFrom(1234)

describe.each(GAME_IDS)("game %s", (id) => {
  const game = gameById(id)
  const { model } = game

  it("has a matching ui.tsx and complete metadata", () => {
    expect(Object.hasOwn(GAME_UIS, id)).toBe(true)
    expect(game.title.length).toBeGreaterThan(0)
    expect(game.blurb.length).toBeGreaterThan(0)
    expect(game.howToPlay.length).toBeGreaterThan(0)
    expect(game.parScore).toBeGreaterThan(0)
    expect(game.parBux).toBeGreaterThan(0)
  })

  it("is deterministic for a seed", () => {
    const a = advance(model, model.init(seed), 5_000)
    const b = advance(model, model.init(seed), 5_000)
    expect(model.view(a)).toEqual(model.view(b))
  })

  it("ends when the clock runs out", () => {
    const s = advance(model, model.init(seed), model.durationMs + 10_000)
    expect(isOver(model, s)).toBe(true)
    expect(model.elapsed(s)).toBeLessThanOrEqual(model.durationMs)
  })

  it("produces a JSON-safe view", () => {
    const v = model.view(advance(model, model.init(seed), 2_000))
    expect(JSON.parse(JSON.stringify(v))).toEqual(v)
  })

  it("rejects garbage actions", () => {
    for (const bad of [null, 42, "nope", { x: 1 }, [1], undefined]) {
      expect(parseAction(model, bad, 0).ok).toBe(false)
      expect(checkAction(model, bad).ok).toBe(false)
    }
  })

  it("leaves the shared view fields to the engine", () => {
    const v = model.view(advance(model, model.init(seed), 2_000))
    for (const key of SHARED_VIEW_KEYS) expect(Object.keys(v)).not.toContain(key)
  })

  it("names every duration in its view msSomething", () => {
    const keys =
      JSON.stringify(model.view(advance(model, model.init(seed), 2_000))).match(/"(\w+)":/g) ?? []
    // Counts like strikesLeft are fine; anything that reads as time must say it is ms.
    const timeish = keys.filter((k) => /time|expire|next|burning|ms|In"|Ms"/.test(k))
    for (const k of timeish) expect(k).toMatch(/^"ms[A-Z]/)
  })

  it("caps payouts", () => {
    expect(payoutFor(id, game.parScore)).toBe(game.parBux)
    expect(payoutFor(id, 0)).toBe(0)
    expect(payoutFor(id, game.parScore * 1000)).toBe(Math.round(game.parBux * MAX_PAYOUT_MULTIPLE))
  })
})

async function averageScore(game: GameId, program: Program, actLagMs: number) {
  let total = 0
  for (let i = 0; i < 3; i++) {
    const r = await playBotGame(
      { game, program, spec: { actLagMs, speed: 1 }, seed: seedFrom(100 + i) },
      { sleep: instantSleep },
    )
    if (r.kind === "failed") throw new Error(`${game}: ${r.error.kind} ${r.error.message}`)
    total += r.score
  }
  return total / 3
}

describe.each(GAME_IDS)("blocks for %s", (id) => {
  const { bot, parScore } = gameById(id)
  const { blocks, starter, solution } = bot

  it("has a starter that a fresh FARMhand can run: free blocks, within the starting rule slots", () => {
    expect(checkProgram(blocks, starter, { tier: 0, maxRules: STARTING_RULES })).toEqual([])
  })

  it("has a solution that's valid once everything is bought", () => {
    expect(checkProgram(blocks, solution, { tier: 3, maxRules: 99 })).toEqual([])
  })

  it("describes every block and option in words, with each {param} declared", () => {
    for (const b of [...Object.values(blocks.conditions), ...Object.values(blocks.actions)]) {
      const holes = [...b.label.matchAll(/\{(\w+)\}/g)].map((m) => m[1])
      expect(holes.toSorted()).toEqual(Object.keys(b.params ?? {}).toSorted())
      for (const options of Object.values(b.params ?? {}))
        for (const o of options) expect(o.label.length).toBeGreaterThan(0)
    }
  })

  it("is botable with blocks: the solution beats par with maxed reflexes", async () => {
    expect(await averageScore(id, solution, 35)).toBeGreaterThan(parScore)
  })

  it("rewards better blocks: the solution beats the starter", async () => {
    expect(await averageScore(id, solution, 450)).toBeGreaterThan(
      await averageScore(id, starter, 450),
    )
  })
})
