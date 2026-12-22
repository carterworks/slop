import { describe, expect, it } from "vitest"
import type { Game } from "../../src/api.ts"
import { makeHarness } from "./support/farm.ts"
import { stubRegistry } from "./support/stub-games.ts"

async function toAd(game: Game, deviceId: string): Promise<void> {
  for (let index = 0; index < 20_000; index++) {
    if (game.screen(deviceId)?.phase === "ad") return
    await game.advance(1)
  }
  throw new Error("no ad")
}

describe("revenue", () => {
  it("buckets ad payouts into five second slots and rates the trailing minute", async () => {
    const h = await makeHarness({ cash: 100, minigames: stubRegistry({ hop: { roundTicks: 600, scorePerPress: 20 } }) })
    const id = h.device("burner", "hop")
    h.game.dispatch({ type: "input", deviceId: id, button: "tap", down: true })
    await toAd(h.game, id)
    const duration = h.game.screen(id)?.ad?.durationTicks ?? 0
    await h.game.advance(duration)
    h.game.dispatch({ type: "input", deviceId: id, button: "closeAd", down: true })
    await h.game.advance(1)

    const view = h.game.view()
    const device = view.devices.find((entry) => entry.id === id)
    expect(device?.earnings).toBeCloseTo(1.5, 6)
    expect(device?.earningsPerMinute).toBeCloseTo(1.5, 6)
    expect(view.earningsPerMinute).toBeGreaterThanOrEqual(1.5)
    expect(view.revenueHistory.at(-1)).toBeGreaterThanOrEqual(1.5)
    // Ads pay PlayCash; only a cash-out moves money into the bank.
    expect(view.siteBalance).toBeCloseTo(1.5, 6)
    expect(view.cash).toBe(92)
    expect(view.transactions.at(-1)).toMatchObject({ account: "site", amount: 1.5 })

    h.game.dispatch({ type: "setPower", deviceId: id, on: false })
    await h.game.advance(60 * 70)
    const later = h.game.view()
    expect(later.devices.find((entry) => entry.id === id)?.earningsPerMinute).toBe(0)
  })

  it("caps history at 120 buckets", async () => {
    const h = await makeHarness()
    await h.game.advance(60 * 60 * 12)
    expect(h.game.view().revenueHistory).toHaveLength(120)
  })
})

describe("milestones and events", () => {
  it("awards first ad, first bot and first suspension once", async () => {
    const h = await makeHarness({ cash: 500, plan: "free", minigames: stubRegistry({ hop: { roundTicks: 600 } }) })
    const id = h.botDevice({ game: "hop" })
    h.game.drainEvents()
    await h.game.advance(60 * 40)
    const milestones = h.game.view().milestones
    expect(milestones).toContain("first-bot")
    await h.game.advance(60 * 120)
    expect(h.game.view().milestones).toContain("first-ad")

    for (let index = 0; index < 2000; index++) {
      const screen = h.game.screen(id)
      if (screen?.phase === "ad" && (screen.ad?.elapsedTicks ?? 0) < 5) break
      await h.game.advance(1)
    }
    h.game.drainEvents()
    for (let index = 0; index < 60 && (h.game.view().devices.find((d) => d.id === id)?.suspicion ?? 0) < 100; index++) {
      h.game.dispatch({ type: "input", deviceId: id, button: "closeAd", down: true })
      await h.game.advance(1)
    }
    expect(h.game.view().milestones).toContain("first-flag")
    const events = h.game.drainEvents()
    expect(events.filter((event) => event.type === "milestone" && event.id === "first-flag")).toHaveLength(1)
    expect(events.filter((event) => event.type === "accountSuspended" && event.deviceId === id)).toHaveLength(1)
  })

  it("awards lifetime, instance-count and all-games milestones", async () => {
    const h = await makeHarness({
      cash: 20_000,
      siteBalance: 1000,
      lifetimeEarnings: 2000,
      plan: "free",
      patch: (save) => {
        save.ownedGames = ["hop", "stack", "lanes", "catch"]
      },
    })
    h.game.dispatch({ type: "buyUpgrade", upgrade: "rack.2" })
    h.game.dispatch({ type: "buyUpgrade", upgrade: "rack.3" })
    h.game.dispatch({ type: "buyUpgrade", upgrade: "rack.4" })
    for (let index = 0; index < 10; index++) h.device("burner")
    const milestones = h.game.view().milestones
    expect(milestones).toEqual(expect.arrayContaining(["lifetime-100", "lifetime-1k", "devices-10", "all-games"]))
    expect(milestones).not.toContain("lifetime-10k")
  })

  it("drains events and caps the queue at 500", async () => {
    const h = await makeHarness({ minigames: stubRegistry({ hop: { roundTicks: 2000 } }) })
    h.game.drainEvents()
    for (let index = 0; index < 600; index++) {
      h.game.dispatch({ type: "input", deviceId: "personal", button: "tap", down: true })
      h.game.dispatch({ type: "input", deviceId: "personal", button: "tap", down: false })
      await h.game.advance(1)
    }
    const events = h.game.drainEvents()
    expect(events.length).toBe(500)
    expect(h.game.drainEvents()).toEqual([])
  })
})
