import { describe, expect, it } from "vitest"
import { createFarm } from "../../src/farm/index.ts"
import { decodeSave } from "../../src/schema.ts"
import { createFakeBots, type FakeProgram } from "../support/fake-bots.ts"
import { flush, makeHarness } from "./support/farm.ts"
import { stubRegistry } from "./support/stub-games.ts"

const taps: FakeProgram = () => ({ tapped: 1 })

const roundTrip = async (save: unknown) => {
  const decoded = decodeSave(JSON.parse(JSON.stringify(save)))
  if (!decoded.ok) throw new Error(decoded.error)
  return decoded.save
}

describe("save and load", () => {
  it("round trips a busy farm to an identical view", async () => {
    const minigames = stubRegistry({ hop: { roundTicks: 600 } })
    const bots = createFakeBots({ taps })
    const h = await makeHarness({ cash: 800, siteBalance: 100, bots, minigames })
    h.game.dispatch({ type: "buyUpgrade", upgrade: "sdk.storage" })
    const running = h.botDevice({ game: "hop", source: "taps" })
    h.game.dispatch({ type: "setDeviceGame", deviceId: running, game: "hop" })

    const asleep = h.device("refurb", "hop")
    h.game.dispatch({ type: "buyUpgrade", upgrade: "cam.clip" })
    h.game.dispatch({ type: "buyUpgrade", upgrade: "ocr" })
    const asleepProgram = h.program("sleepy", "taps")
    h.game.dispatch({ type: "assignProgram", deviceId: asleep, programId: asleepProgram })
    await flush()
    await h.game.advance(60)
    h.game.dispatch({ type: "setPower", deviceId: asleep, on: false })

    await h.game.advance(60 * 90)
    h.game.dispatch({ type: "buyGame", game: "stack" })
    h.game.dispatch({ type: "input", deviceId: "personal", button: "tap", down: true })
    await h.game.advance(30)

    const before = h.game.view()
    expect(before.devices.some((device) => device.bot?.state === "paused")).toBe(true)
    expect(before.stats.adsCompleted).toBeGreaterThan(0)

    const save = await roundTrip(await h.game.save())
    const restored = await createFarm({ seed: 1, minigames, bots: createFakeBots({ taps }), save })
    expect(JSON.stringify(restored.view())).toBe(JSON.stringify(before))
  })

  it("keeps earning identically after a mid-run save", async () => {
    const minigames = stubRegistry({ hop: { roundTicks: 600 } })
    const h = await makeHarness({ cash: 500, minigames })
    h.device("burner", "hop")
    await h.game.advance(5000)
    const save = await roundTrip(await h.game.save())

    await h.game.advance(5000)
    const fresh = await createFarm({ seed: 1, minigames, bots: createFakeBots({}), save })
    await fresh.advance(5000)
    expect(JSON.stringify(fresh.view())).toBe(JSON.stringify(h.game.view()))
  })

  it("restarts running bots but resumes suspended ones", async () => {
    const minigames = stubRegistry({ hop: { roundTicks: 600 } })
    const source = createFakeBots({ taps })
    const h = await makeHarness({ cash: 500, bots: source, minigames })
    const awake = h.botDevice({ game: "hop", source: "taps" })
    const asleep = h.device("burner", "hop")
    const programId = h.game.view().devices.find((device) => device.id === awake)?.programId as string
    h.game.dispatch({ type: "assignProgram", deviceId: asleep, programId })
    await flush()
    await h.game.advance(30)
    h.game.dispatch({ type: "setPower", deviceId: asleep, on: false })
    await h.game.advance(1)

    const save = await roundTrip(await h.game.save())
    const bots = createFakeBots({ taps })
    const restored = await createFarm({ seed: 1, minigames, bots, save })
    await restored.advance(1)
    expect(bots.starts.some((start) => start.deviceId === awake)).toBe(true)
    expect(bots.resumes.some((resume) => resume.deviceId === asleep)).toBe(false)

    restored.dispatch({ type: "setPower", deviceId: asleep, on: true })
    await restored.advance(1)
    expect(bots.resumes.some((resume) => resume.deviceId === asleep)).toBe(true)
  })

  it("persists per-program storage", async () => {
    const seen: number[] = []
    const counter: FakeProgram = (_, ctx) => {
      const next = ((ctx.storage.get("n") as number | undefined) ?? 0) + 1
      ctx.storage.set("n", next)
      seen.push(next)
      return []
    }
    const minigames = stubRegistry()
    const h = await makeHarness({ cash: 500, programs: { counter }, minigames })
    h.game.dispatch({ type: "buyUpgrade", upgrade: "sdk.storage" })
    h.botDevice({ game: "hop", source: "counter" })
    await flush()
    await h.game.advance(24)
    const before = seen.at(-1) as number
    expect(before).toBeGreaterThan(0)

    const save = await roundTrip(await h.game.save())
    const restored = await createFarm({ seed: 1, minigames, bots: createFakeBots({ counter }), save })
    await restored.advance(60)
    expect(seen.at(-1)).toBeGreaterThan(before)
  })
})

describe("story saves", () => {
  it("round trips a mid-story save byte-identically", async () => {
    const minigames = stubRegistry({ hop: { roundTicks: 300 } })
    const h = await makeHarness({
      ready: false,
      minigames,
      patch: (save) => {
        save.siteBalance = 10
      },
    })
    h.game.dispatch({ type: "createEmail", username: "mid.story" })
    h.game.dispatch({ type: "joinSite" })
    h.game.dispatch({ type: "openBank" })
    h.game.dispatch({ type: "linkBank" })
    h.game.dispatch({ type: "cashOut", amount: 6 })
    await h.game.advance(90)
    h.game.dispatch({ type: "readEmail", emailId: h.game.view().inbox[0]!.id })
    const saved = await h.game.save()
    const frozen = JSON.stringify(saved)

    const restored = await createFarm({ seed: 1, minigames, bots: createFakeBots({}), save: await roundTrip(saved) })
    expect(JSON.stringify(await restored.save())).toBe(frozen)
    expect(JSON.stringify(restored.view())).toBe(JSON.stringify(h.game.view()))
    expect(restored.view().pendingCashOuts).toEqual([{ amount: 6, ticksLeft: 90 }])
    expect(restored.view().inbox[0]?.read).toBe(true)
  })
})

describe("save isolation", () => {
  it("does not mutate a save when the game keeps running", async () => {
    const minigames = stubRegistry({ hop: { roundTicks: 600 } })
    const h = await makeHarness({ cash: 500, minigames })
    h.device("burner", "hop")
    await h.game.advance(30)
    const save = await h.game.save()
    const frozen = JSON.stringify(save)
    await h.game.advance(50)
    expect(JSON.stringify(save)).toBe(frozen)
  })

  it("gives each game its own copy of a shared save", async () => {
    const minigames = stubRegistry({ hop: { roundTicks: 600 } })
    const h = await makeHarness({ cash: 500, minigames })
    h.device("burner", "hop")
    await h.game.advance(20)
    const save = await roundTrip(await h.game.save())
    const first = await createFarm({ seed: 1, minigames, bots: createFakeBots({}), save })
    const second = await createFarm({ seed: 1, minigames, bots: createFakeBots({}), save })
    const untouched = JSON.stringify(await second.save())
    await first.advance(30)
    expect(JSON.stringify(await second.save())).toBe(untouched)
  })
})

describe("screens", () => {
  it("restores a live screen for every device with a game", async () => {
    const minigames = stubRegistry({ hop: { roundTicks: 600 } })
    const h = await makeHarness({ cash: 500, minigames })
    const on = h.device("burner", "hop")
    const off = h.device("burner", "hop")
    await h.game.advance(40)
    h.game.dispatch({ type: "setPower", deviceId: off, on: false })
    await h.game.advance(2)
    const running = JSON.stringify(h.game.screen(on)?.state)
    const save = await roundTrip(await h.game.save())
    const restored = await createFarm({ seed: 1, minigames, bots: createFakeBots({}), save })
    expect(restored.screen(on)?.state).not.toBeNull()
    expect(JSON.stringify(restored.screen(on)?.state)).toBe(running)
    expect(restored.screen(off)?.state).not.toBeNull()
  })

  it("keeps a screen renderable after the device is flagged", async () => {
    const minigames = stubRegistry({ hop: { roundTicks: 600 } })
    const h = await makeHarness({ cash: 100, minigames })
    const id = h.device("burner", "hop")
    for (let click = 0; click < 30; click++) {
      for (let spin = 0; spin < 4000; spin++) {
        if (h.game.screen(id)?.phase === "ad") break
        await h.game.advance(1)
      }
      h.game.dispatch({ type: "input", deviceId: id, button: "clickAd", down: true })
      await h.game.advance(1)
      if ((h.game.view().devices.find((device) => device.id === id)?.suspicion ?? 0) >= 100) break
    }
    expect(h.game.view().devices.find((device) => device.id === id)?.status).toBe("flagged")
    expect(h.game.screen(id)?.state).not.toBeNull()
    const save = await roundTrip(await h.game.save())
    const restored = await createFarm({ seed: 1, minigames, bots: createFakeBots({}), save })
    expect(restored.screen(id)?.state).not.toBeNull()
  })
})

describe("program checks on load", () => {
  it("re-checks saved programs before deploying them", async () => {
    const bots = createFakeBots({}, { checkDelayMs: 5 })
    const h = await makeHarness({ cash: 100, bots })
    const id = h.device("burner", "hop")
    const programId = h.program("p", "syntax error")
    h.game.dispatch({ type: "assignProgram", deviceId: id, programId })
    const save = await roundTrip(await h.game.save())
    expect(save.programs.find((program) => program.id === programId)?.diagnostics).toHaveLength(0)

    const restoredBots = createFakeBots({})
    const restored = await createFarm({ seed: 1, minigames: stubRegistry(), bots: restoredBots, save })
    expect(restored.view().programs.find((program) => program.id === programId)?.diagnostics).toHaveLength(1)
    await restored.advance(6)
    expect(restoredBots.starts).toHaveLength(0)
    expect(restored.view().devices.find((device) => device.id === id)?.bot?.state).toBe("stopped")
  })
})

describe("bot restarts", () => {
  it("does not resume stale code after a restart request", async () => {
    const minigames = stubRegistry({ hop: { roundTicks: 600 } })
    const source = createFakeBots({ taps, taps2: taps })
    const h = await makeHarness({ cash: 500, bots: source, minigames })
    const id = h.botDevice({ game: "hop", source: "taps" })
    await flush()
    await h.game.advance(30)
    const programId = h.game.view().devices.find((device) => device.id === id)?.programId as string

    h.game.dispatch({ type: "saveProgram", programId, name: "again", source: "taps2" })
    h.game.dispatch({ type: "setPower", deviceId: id, on: false })
    await h.game.advance(2)
    const save = await roundTrip(await h.game.save())
    expect(save.devices.find((device) => device.id === id)?.bot?.snapshot).toBeNull()

    const bots = createFakeBots({ taps, taps2: taps })
    const restored = await createFarm({ seed: 1, minigames, bots, save })
    restored.dispatch({ type: "setPower", deviceId: id, on: true })
    await restored.advance(2)
    expect(bots.resumes).toHaveLength(0)
    expect(bots.starts.at(-1)?.source).toBe("taps2")
  })
})

describe("decodeSave", () => {
  it("rejects garbage", () => {
    expect(decodeSave(null).ok).toBe(false)
    expect(decodeSave({}).ok).toBe(false)
    expect(decodeSave({ version: 2 }).ok).toBe(false)
    expect(decodeSave("nope").ok).toBe(false)
  })

  it("rejects a save with a corrupt device", async () => {
    const h = await makeHarness({ cash: 100 })
    const raw = JSON.parse(JSON.stringify(await h.game.save())) as {
      devices: { suspicion: unknown }[]
    }
    raw.devices[0]!.suspicion = "very"
    const decoded = decodeSave(raw)
    expect(decoded.ok).toBe(false)
    expect(decoded.ok ? "" : decoded.error.length).toBeGreaterThan(0)
  })
})
