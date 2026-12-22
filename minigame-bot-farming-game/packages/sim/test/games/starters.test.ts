import { describe, expect, it } from "vitest"
import type { GameId, Json } from "../../src/api.ts"
import { createBotRuntime } from "../../src/bots/index.ts"
import type { BotActions, BotRuntime } from "../../src/bots/types.ts"
import { minigames } from "../../src/games/index.ts"
import type { Minigame } from "../../src/games/types.ts"
import { createRng, type Rng } from "../../src/rng.ts"

const IDS: readonly GameId[] = ["hop", "stack", "lanes", "catch"]
const ROUNDS = 10
const POLL_TICKS = 6
const MAX_TICKS = 2400
const CLIP_GRID = 4
const CLIP_NOISE = 1.5
const SPATIAL: ReadonlySet<string> = new Set(["x", "y", "w", "h"])

const isObject = (value: Json | undefined): value is { readonly [key: string]: Json } =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const quantize = (value: Json, rng: Rng, spatial: boolean): Json => {
  if (typeof value === "number")
    return spatial ? Math.round(value / CLIP_GRID) * CLIP_GRID + rng.range(-CLIP_NOISE, CLIP_NOISE) : value
  if (Array.isArray(value)) return value.map((entry) => quantize(entry, rng, spatial))
  if (isObject(value)) {
    const out: Record<string, Json> = {}
    for (const key in value) {
      const entry = value[key]
      if (entry !== undefined) out[key] = quantize(entry, rng, SPATIAL.has(key))
    }
    return out
  }
  return value
}

const mergeValue = (left: Json | undefined, right: Json): Json => {
  if (isObject(left) && isObject(right)) {
    const out: Record<string, Json> = {}
    for (const key in left) out[key] = left[key] as Json
    for (const key in right) out[key] = mergeValue(left[key], right[key] as Json)
    return out
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.map((value, index) => (index < right.length ? mergeValue(value, right[index] as Json) : value))
  }
  return right
}

/** The same clip-camera view a cheap device produces, at the bot's poll rate. */
const observation = <S>(game: Minigame<S>, state: S, noise: Rng, seconds: number): Json => {
  const channels = game.observe(state)
  const out: Record<string, Json> = { phase: "game", t: Math.round(seconds * 10) / 10 }
  const vision = quantize(channels.vision, noise, false) as { readonly [key: string]: Json }
  for (const key in vision) out[key] = vision[key] as Json
  for (const key in channels.motion) out[key] = mergeValue(out[key], channels.motion[key] as Json)
  return out
}

const actionsFor = (map: ReadonlyMap<string, BotActions>): BotActions => {
  const actions = map.get("d1")
  if (actions === undefined) throw new Error("no actions for d1")
  return actions
}

const seedFor = (gameIndex: number, round: number): number => gameIndex * 1000 + round * 17 + 3

const playRound = async <S>(
  runtime: BotRuntime,
  game: Minigame<S>,
  seed: number,
  maxTicks: number,
): Promise<number> => {
  const gameRng = createRng(seed)
  const noise = createRng(seed ^ 0x9e3779b9)
  const state = game.create(gameRng)
  let previousHeld = 0
  let tick = 0
  let ended = false
  while (tick < maxTicks && !ended) {
    const actions = actionsFor(
      await runtime.exchange([
        {
          deviceId: "d1",
          observation: observation(game, state, noise, tick / 60),
          budgetMs: 8,
        },
      ]),
    )
    const hold = actions.held
    const tap = actions.tapped
    const firstHeld = hold | tap
    const firstPressed = tap | (hold & ~previousHeld)
    previousHeld = hold
    for (let step = 0; step < POLL_TICKS && tick < maxTicks && !ended; step++) {
      const first = step === 0
      ended = game.step(state, first ? { held: firstHeld, pressed: firstPressed } : { held: hold, pressed: 0 }, gameRng)
      tick++
    }
  }
  return game.score(state)
}

const idleRound = <S>(game: Minigame<S>, seed: number, maxTicks: number): number => {
  const rng = createRng(seed)
  const state = game.create(rng)
  let ended = false
  for (let tick = 0; tick < maxTicks && !ended; tick++) ended = game.step(state, { held: 0, pressed: 0 }, rng)
  return game.score(state)
}

const mean = (values: readonly number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length

describe("starter programs through the real bot host", () => {
  it("beats the no-input baseline on every game at clip-camera quality", { timeout: 20_000 }, async () => {
    const rows: string[] = []
    const results: { id: GameId; meanScore: number; meanIdle: number; good: number }[] = []
    for (let index = 0; index < IDS.length; index++) {
      const id = IDS[index]!
      const game = minigames[id] as Minigame<unknown>
      const runtime = createBotRuntime()
      try {
        const status = await runtime.start("d1", game.def.starterProgram, {
          sdk: [],
          seed: 1,
          buttons: game.def.buttons,
        })
        expect(status.state).toBe("running")

        const ad = actionsFor(
          await runtime.exchange([
            {
              deviceId: "d1",
              observation: { phase: "ad", t: 0, ad: { left: 3, closable: true } },
              budgetMs: 8,
            },
          ]),
        )
        expect(ad.closeAd).toBe(true)

        const scores: number[] = []
        for (let round = 0; round < ROUNDS; round++) {
          scores.push(await playRound(runtime, game, seedFor(index, round), MAX_TICKS))
        }
        const idle: number[] = []
        for (let round = 0; round < ROUNDS; round++) idle.push(idleRound(game, seedFor(index, round), MAX_TICKS))

        const meanScore = mean(scores)
        const meanIdle = mean(idle)
        rows.push(
          `${id.padEnd(5)} starter ${meanScore.toFixed(1).padStart(5)}  idle ${meanIdle.toFixed(1).padStart(5)}  good ${game.def.goodScore}`,
        )
        results.push({ id, meanScore, meanIdle, good: game.def.goodScore })
        expect(runtime.status("d1")?.state).toBe("running")
      } finally {
        await runtime.dispose()
      }
    }
    const host = globalThis as unknown as { console: { info(message: string): void } }
    host.console.info(`starter benchmark\n${rows.join("\n")}`)
    for (const result of results) {
      expect(result.meanScore, `${result.id} starter`).toBeGreaterThanOrEqual(
        Math.max(result.meanIdle * 2, result.good * 0.3),
      )
    }
    expect(results).toHaveLength(IDS.length)
  })
})
