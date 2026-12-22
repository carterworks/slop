import { describe, expect, it } from "vitest"
import { playBotGame, instantSleep } from "./bot/engine.ts"
import { ECONOMY, cashoutValue } from "./economy.ts"
import { botSpec, canBotPlay, emptyUpgrades, quote, type UpgradeId } from "./farm/catalog.ts"
import { GAME_IDS, type GameId } from "./games/registry.ts"
import { gameById, payoutFor } from "./games/registry.ts"
import { bux } from "./lib/money.ts"
import { seedFrom } from "./lib/rng.ts"

/** A human who plays well but not perfectly earns about par each game. */
const HUMAN_SECONDS_PER_GAME = 50
const humanDollarsPerMinute = () => {
  const perGame = GAME_IDS.map((id) => cashoutValue(payoutFor(id, gameById(id).parScore)) / 100)
  const avg = perGame.reduce((a, b) => a + b, 0) / perGame.length
  return avg * (60 / HUMAN_SECONDS_PER_GAME)
}

const scoreCache = new Map<string, number>()
async function botScore(game: GameId, lag: number): Promise<number> {
  const key = `${game}:${lag}`
  const hit = scoreCache.get(key)
  if (hit !== undefined) return hit
  let total = 0
  for (let i = 0; i < 2; i++) {
    const r = await playBotGame(
      {
        game,
        program: gameById(game).bot.solution,
        spec: { actLagMs: lag, speed: 1 },
        seed: seedFrom(7 + i),
      },
      { sleep: instantSleep },
    )
    total += r.score
  }
  scoreCache.set(key, total / 2)
  return total / 2
}

/** Dollars per minute from all bots, given owned upgrades, assuming good rules. */
async function botDollarsPerMinute(owned: Record<UpgradeId, number>) {
  const spec = botSpec(owned)
  if (spec.slotCount === 0) return 0
  let best = 0
  for (const id of GAME_IDS) {
    if (!canBotPlay(id, owned)) continue
    const score = await botScore(id, spec.actLagMs)
    const gameMinutes = gameById(id).model.durationMs / 1000 / 60 / spec.speed
    const perGame = cashoutValue(bux(payoutFor(id, score) * ECONOMY.botPayoutFactor)) / 100
    best = Math.max(best, perGame / gameMinutes)
  }
  const captchaLoss = owned.captcha > 0 ? 1 : 0.85
  return best * spec.slotCount * captchaLoss
}

const ORDER: readonly UpgradeId[] = [
  "farmhand",
  "reflex",
  "slots",
  "reflex",
  "slots",
  "turbo",
  "captcha",
  "autocash",
  "slots",
  "turbo",
  "reflex",
  "slots",
  "turbo",
  "hunter2",
]

describe("economy pacing", () => {
  it("a good player can win in roughly 40-120 minutes", async () => {
    const owned = emptyUpgrades()
    let minutes = 0
    let cash = ECONOMY.bankWelcome / 100 + cashoutValue(ECONOMY.signupBonusBux) / 100
    const timeline: string[] = []
    for (const id of ORDER) {
      const q = quote(id, owned)
      if (q.kind !== "available") continue
      const price = q.price / 100
      const rate = humanDollarsPerMinute() * 0.5 + (await botDollarsPerMinute(owned))
      const wait = Math.max(0, (price - cash) / rate)
      minutes += wait
      cash = Math.max(0, cash - price)
      owned[id] = q.level
      timeline.push(`${minutes.toFixed(1)}m ${id} lvl ${q.level} (rate $${rate.toFixed(2)}/min)`)
    }
    console.info(timeline.join("\n"))
    expect(owned.hunter2).toBe(1)
    expect(minutes).toBeGreaterThan(40)
    expect(minutes).toBeLessThan(120)
  }, 30_000)

  it("the first purchase takes a few minutes of human play, not an hour", () => {
    const start = ECONOMY.bankWelcome / 100 + cashoutValue(ECONOMY.signupBonusBux) / 100
    const minutes = (9.99 - start) / humanDollarsPerMinute()
    expect(minutes).toBeGreaterThan(3)
    expect(minutes).toBeLessThan(15)
  })
})

describe("cashoutValue", () => {
  it("takes the fee in whole cents, never a cent short from float rounding", () => {
    expect(cashoutValue(bux(530))).toBe(477)
    for (let amount = 500; amount <= 20_000; amount++) {
      expect(cashoutValue(bux(amount))).toBe(Math.floor((amount * 9) / 10))
    }
  })
})
