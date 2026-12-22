import { describe, expect, it } from "vitest"
import type { Game } from "../../src/api.ts"
import { makeHarness } from "./support/farm.ts"
import { stubRegistry } from "./support/stub-games.ts"

const longRounds = () => stubRegistry({ hop: { roundTicks: 600 } })

const suspicionOf = (game: Game, deviceId: string): number =>
  game.view().devices.find((device) => device.id === deviceId)?.suspicion ?? 0

async function toSessionEnd(game: Game, deviceId: string): Promise<void> {
  for (let index = 0; index < 20_000; index++) {
    const phase = game.screen(deviceId)?.phase
    if (phase === "over" || phase === "ad") return
    await game.advance(1)
  }
  throw new Error("session never ended")
}

async function pressRhythm(game: Game, deviceId: string, count: number): Promise<void> {
  for (let index = 0; index < count; index++) {
    game.dispatch({ type: "input", deviceId, button: "tap", down: true })
    game.dispatch({ type: "input", deviceId, button: "tap", down: false })
    await game.advance(1)
  }
}

describe("session signals", () => {
  it("applies robotic-rhythm suspicion for machine-precise presses", async () => {
    const h = await makeHarness({ cash: 100, minigames: longRounds() })
    const id = h.device("burner", "hop")
    await pressRhythm(h.game, id, 8)
    await toSessionEnd(h.game, id)
    expect(suspicionOf(h.game, id)).toBeCloseTo(4, 6)
  })

  it("softens robotic rhythm with a humanizer", async () => {
    const h = await makeHarness({ cash: 100, minigames: longRounds() })
    const id = h.device("burner", "hop")
    h.game.dispatch({ type: "buyUpgrade", upgrade: "humanizer" })
    await pressRhythm(h.game, id, 8)
    await toSessionEnd(h.game, id)
    expect(suspicionOf(h.game, id)).toBeCloseTo(1.2, 6)
  })

  it("multiplies every signal by the network strictness", async () => {
    const h = await makeHarness({ cash: 1000, siteBalance: 300, minigames: stubRegistry({ hop: { roundTicks: 60 } }) })
    expect(h.game.dispatch({ type: "buyUpgrade", upgrade: "network.plus" }).ok).toBe(true)
    const id = h.device("burner", "hop")
    await toSessionEnd(h.game, id)
    expect(suspicionOf(h.game, id)).toBeCloseTo(8 * 1.3, 6)
  })

  it("adds IP-crowding suspicion past the proxy capacity", async () => {
    const h = await makeHarness({ cash: 1000, minigames: longRounds() })
    const ids = [
      h.device("burner", "hop"),
      h.device("burner", "hop"),
      h.device("burner", "hop"),
      h.device("burner", "hop"),
    ]
    for (const id of ids) await toSessionEnd(h.game, id)
    expect(ids.map((id) => suspicionOf(h.game, id))).toEqual([0, 0, 0, 2])
  })

  it("never suspects the personal phone", async () => {
    const h = await makeHarness({ minigames: stubRegistry({ hop: { roundTicks: 60 } }) })
    await toSessionEnd(h.game, "personal")
    expect(suspicionOf(h.game, "personal")).toBe(0)
    for (let index = 0; index < 10; index++) {
      h.game.dispatch({ type: "input", deviceId: "personal", button: "clickAd", down: true })
      await h.game.advance(1)
    }
    expect(suspicionOf(h.game, "personal")).toBe(0)
  })
})

describe("decay and flags", () => {
  it("keeps decaying while a device is powered off (going dark)", async () => {
    const h = await makeHarness({ cash: 100, minigames: stubRegistry({ hop: { roundTicks: 180 } }) })
    const id = h.device("burner", "hop")
    await toSessionEnd(h.game, id)
    const before = suspicionOf(h.game, id)
    const earned = h.game.view().devices.find((device) => device.id === id)?.earnings ?? 0
    h.game.dispatch({ type: "setPower", deviceId: id, on: false })
    await h.game.advance(10 * 60)
    expect(suspicionOf(h.game, id)).toBeCloseTo(before - 1, 6)
    // Cooling off costs the device's income, which is the price of the tactic.
    expect(h.game.view().devices.find((device) => device.id === id)?.earnings).toBe(earned)
  })

  it("decays one point per 10 s down to zero", async () => {
    const h = await makeHarness({ cash: 100, minigames: stubRegistry({ hop: { roundTicks: 180 } }) })
    const id = h.device("burner", "hop")
    await toSessionEnd(h.game, id)
    expect(suspicionOf(h.game, id)).toBeCloseTo(3, 6)
    h.game.dispatch({ type: "setPower", deviceId: id, on: false })
    await h.game.advance(10 * 60)
    expect(suspicionOf(h.game, id)).toBeCloseTo(2, 6)
    await h.game.advance(30 * 60)
    expect(suspicionOf(h.game, id)).toBe(0)
  })

  it("flags at 100 and stops earning until reset", async () => {
    const h = await makeHarness({ cash: 100, minigames: longRounds() })
    const id = h.device("burner", "hop")
    for (let index = 0; index < 2000; index++) {
      if (h.game.screen(id)?.phase === "ad") break
      await h.game.advance(1)
    }
    for (let index = 0; index < 40 && suspicionOf(h.game, id) < 100; index++) {
      h.game.dispatch({ type: "input", deviceId: id, button: "closeAd", down: true })
      await h.game.advance(1)
    }
    expect(h.game.view().devices.find((device) => device.id === id)?.status).toBe("flagged")
    const earnings = h.game.view().devices.find((device) => device.id === id)?.earnings ?? 0
    await h.game.advance(60 * 60)
    expect(h.game.view().devices.find((device) => device.id === id)?.earnings).toBe(earnings)
  })
})
