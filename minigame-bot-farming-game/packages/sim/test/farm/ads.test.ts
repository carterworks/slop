import { describe, expect, it } from "vitest"
import type { Game, GameEvent } from "../../src/api.ts"
import { makeHarness } from "./support/farm.ts"
import { stubRegistry } from "./support/stub-games.ts"

async function toAd(game: Game, deviceId: string): Promise<void> {
  for (let index = 0; index < 20_000; index++) {
    if (game.screen(deviceId)?.phase === "ad") return
    await game.advance(1)
  }
  throw new Error("device never reached an ad")
}

const paid = (events: readonly GameEvent[], deviceId: string) =>
  events.filter(
    (event): event is Extract<GameEvent, { type: "adPaid" }> => event.type === "adPaid" && event.deviceId === deviceId,
  )

const rejected = (events: readonly GameEvent[], deviceId: string) =>
  events.filter(
    (event): event is Extract<GameEvent, { type: "adRejected" }> =>
      event.type === "adRejected" && event.deviceId === deviceId,
  )

/** A round long enough and a score high enough for a fully-paid impression. */
const qualityRegistry = () => stubRegistry({ hop: { roundTicks: 600, scorePerPress: 20 } })

async function qualityDevice(h: Awaited<ReturnType<typeof makeHarness>>) {
  const id = h.device("burner", "hop")
  h.game.dispatch({ type: "input", deviceId: id, button: "tap", down: true })
  h.game.dispatch({ type: "input", deviceId: id, button: "tap", down: false })
  await toAd(h.game, id)
  return id
}

describe("ad flow", () => {
  it("draws a 5, 10 or 15 second ad", async () => {
    const h = await makeHarness({ cash: 100, minigames: stubRegistry() })
    const id = h.device("burner", "hop")
    await toAd(h.game, id)
    const duration = h.game.screen(id)?.ad?.durationTicks
    expect([300, 600, 900]).toContain(duration)
    expect(h.game.view().devices.find((device) => device.id === id)?.status).toBe("ad")
  })

  it("only becomes closable after its duration", async () => {
    const h = await makeHarness({ cash: 100 })
    const id = h.device("burner", "hop")
    await toAd(h.game, id)
    const duration = h.game.screen(id)?.ad?.durationTicks ?? 0
    await h.game.advance(duration - 1)
    expect(h.game.screen(id)?.ad?.closable).toBe(false)
    await h.game.advance(1)
    expect(h.game.screen(id)?.ad?.closable).toBe(true)
  })

  it("pays the formula value when closed", async () => {
    const h = await makeHarness({ cash: 100, minigames: qualityRegistry() })
    const id = await qualityDevice(h)
    h.game.drainEvents()
    const duration = h.game.screen(id)?.ad?.durationTicks ?? 0
    await h.game.advance(duration)
    h.game.dispatch({ type: "input", deviceId: id, button: "closeAd", down: true })
    await h.game.advance(1)
    const events = paid(h.game.drainEvents(), id)
    expect(events).toHaveLength(1)
    expect(events[0]?.quality).toBeCloseTo(0.5, 6)
    expect(events[0]?.amount).toBeCloseTo(1.5, 6)
    expect(h.game.screen(id)?.phase).toBe("game")
  })

  it("counts a close before closable as a misclick and keeps the ad", async () => {
    const h = await makeHarness({ cash: 100 })
    const id = h.device("burner", "hop")
    await toAd(h.game, id)
    const suspicion = h.game.view().devices.find((device) => device.id === id)?.suspicion ?? 0
    h.game.dispatch({ type: "input", deviceId: id, button: "closeAd", down: true })
    await h.game.advance(1)
    expect(h.game.screen(id)?.phase).toBe("ad")
    expect(h.game.view().devices.find((device) => device.id === id)?.suspicion).toBeCloseTo(suspicion + 3, 6)
    expect(h.game.view().stats.adsCompleted).toBe(0)
  })

  it("pays +150% and adds 8 suspicion on clickAd", async () => {
    const h = await makeHarness({ cash: 1000, minigames: qualityRegistry() })
    const id = await qualityDevice(h)
    h.game.drainEvents()
    h.game.dispatch({ type: "input", deviceId: id, button: "clickAd", down: true })
    await h.game.advance(1)
    const events = paid(h.game.drainEvents(), id)
    expect(events[0]?.amount).toBeCloseTo(3.75, 6)
    expect(h.game.view().devices.find((device) => device.id === id)?.suspicion).toBeCloseTo(8, 6)
    expect(h.game.screen(id)?.phase).toBe("game")
  })

  it("auto-dismisses a closable ad for half pay after 10 s", async () => {
    const h = await makeHarness({ cash: 100, minigames: qualityRegistry() })
    const id = await qualityDevice(h)
    h.game.drainEvents()
    const duration = h.game.screen(id)?.ad?.durationTicks ?? 0
    await h.game.advance(duration + 10 * 60 - 1)
    expect(paid(h.game.drainEvents(), id)).toHaveLength(0)
    await h.game.advance(1)
    const events = paid(h.game.drainEvents(), id)
    expect(events[0]?.amount).toBeCloseTo(0.75, 6)
    expect(h.game.screen(id)?.phase).toBe("game")
  })
})

describe("payout quality", () => {
  it("scales with session length and score", async () => {
    const short = await makeHarness({ cash: 100, minigames: stubRegistry({ hop: { roundTicks: 120 } }) })
    const shortId = short.device("burner", "hop")
    await toAd(short.game, shortId)
    short.game.drainEvents()
    const shortDuration = short.game.screen(shortId)?.ad?.durationTicks ?? 0
    await short.game.advance(shortDuration)
    short.game.dispatch({ type: "input", deviceId: shortId, button: "closeAd", down: true })
    await short.game.advance(1)
    const events = paid(short.game.drainEvents(), shortId)
    // 2 s session => durationFactor 0.1, no score => 0.1 * 0.6
    expect(events[0]?.quality).toBeCloseTo(0.06, 6)
    expect(events[0]?.amount).toBeCloseTo(0.18, 6)
  })
})

describe("invalid traffic", () => {
  it("rejects an ad under 2 s and adds 8 suspicion", async () => {
    const h = await makeHarness({ cash: 100, minigames: stubRegistry({ hop: { roundTicks: 60 } }) })
    const id = h.device("burner", "hop")
    await toAd(h.game, id)
    h.game.drainEvents()
    const duration = h.game.screen(id)?.ad?.durationTicks ?? 0
    await h.game.advance(duration)
    h.game.dispatch({ type: "input", deviceId: id, button: "closeAd", down: true })
    await h.game.advance(1)
    const events = h.game.drainEvents()
    expect(paid(events, id)).toHaveLength(0)
    expect(rejected(events, id)[0]?.reason).toBe("invalid traffic")
    const device = h.game.view().devices.find((entry) => entry.id === id)
    expect(device?.suspicion).toBeCloseTo(8, 6)
    expect(h.game.view().stats.adsRejected).toBe(1)
    expect(h.game.view().cash).toBe(92)
  })

  it("adds 3 suspicion for a session between 2 and 5 s", async () => {
    const h = await makeHarness({ cash: 100, minigames: stubRegistry({ hop: { roundTicks: 180 } }) })
    const id = h.device("burner", "hop")
    await toAd(h.game, id)
    const device = h.game.view().devices.find((entry) => entry.id === id)
    expect(device?.suspicion).toBeCloseTo(3, 6)
  })
})
