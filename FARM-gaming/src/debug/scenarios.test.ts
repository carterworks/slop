import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { createWorldStore, memoryPersistence } from "../world/store.ts"
import { buildScenario, SCENARIOS } from "./scenarios.ts"
import { addBux, addCash, deliverMailNow, forceCaptcha, loadScenario } from "./actions.ts"

const NOW = Date.UTC(2026, 0, 1)

describe.each(SCENARIOS.map((s) => [s.id, s] as const))("scenario %s", (_id, scenario) => {
  it("reaches the state it promises, with nothing dated in the future", () => {
    const world = buildScenario(scenario.id, NOW)
    expect(scenario.check(world)).toBe(null)
    const times = [
      ...(world.profile?.mail.map((m) => m.receivedAt) ?? []),
      ...(world.profile?.bank.transactions.map((t) => t.at) ?? []),
    ]
    for (const t of times) expect(t).toBeLessThanOrEqual(NOW)
  })
})

describe("debug actions", () => {
  const setup = () => {
    const store = createWorldStore({ persistence: memoryPersistence(), now: () => NOW })
    return store
  }

  it("loads a scenario but keeps the player's open tabs", () => {
    const store = setup()
    store.dispatch({ type: "browser", command: { type: "openTab", url: "http://b0tfarm.tk/" } })
    const tabs = store.getState().browser.tabs.length
    expect(Result.isSuccess(loadScenario(store, "farmer", NOW))).toBe(true)
    expect(store.getState().profile?.farm?.installed).toBe(true)
    expect(store.getState().browser.tabs.length).toBe(tabs)
  })

  it("adds Bux and cash through real games and cash-outs", () => {
    const store = setup()
    loadScenario(store, "member", NOW)
    const bux = store.getState().profile?.bux?.balance ?? 0
    expect(Result.isSuccess(addBux(store, 1000))).toBe(true)
    expect(store.getState().profile?.bux?.balance ?? 0).toBeGreaterThanOrEqual(bux + 1000)
    const bank = store.getState().profile?.bank.balance ?? 0
    expect(Result.isSuccess(addCash(store, 100))).toBe(true)
    expect(store.getState().profile?.bank.balance ?? 0).toBeGreaterThanOrEqual(bank + 100_00)
  })

  it("forces a CAPTCHA and delivers queued mail immediately", () => {
    const store = setup()
    loadScenario(store, "signed", NOW)
    expect(store.getState().profile?.story.queue.length).toBeGreaterThan(0)
    deliverMailNow(store)
    expect(store.getState().profile?.story.queue.length).toBe(0)
    loadScenario(store, "farmer", NOW)
    expect(Result.isSuccess(forceCaptcha(store))).toBe(true)
    expect(store.getState().profile?.bux?.captcha.status).toBe("required")
  })

  it("reports why an action can't run instead of throwing", () => {
    const store = setup()
    const r = addBux(store, 1000)
    expect(Result.isFailure(r)).toBe(true)
  })
})
