import { describe, expect, it } from "vitest"
import type { GameEvent } from "../../src/api.ts"
import type { BotActions } from "../../src/bots/types.ts"
import { createFakeBots, type FakeProgram } from "../support/fake-bots.ts"
import { flush, makeHarness, sleep } from "./support/farm.ts"
import { stubRegistry, type StubState } from "./support/stub-games.ts"

const taps: FakeProgram = () => ({ tapped: 1 })

const pressTicks = (state: unknown): readonly number[] => (state as StubState).pressTicks

async function running(h: Awaited<ReturnType<typeof makeHarness>>): Promise<void> {
  await flush()
  await h.game.advance(1)
}

describe("bot lifecycle", () => {
  it("runs only with power, a game and a deployable program", async () => {
    const h = await makeHarness({ cash: 100, programs: { taps } })
    const id = h.device("burner")
    const programId = h.program("p", "taps")
    h.game.dispatch({ type: "assignProgram", deviceId: id, programId })
    await flush()
    await h.game.advance(10)
    expect(h.bots.live()).not.toContain(id)
    expect(h.game.view().devices.find((device) => device.id === id)?.bot?.state).toBe("stopped")

    h.game.dispatch({ type: "setDeviceGame", deviceId: id, game: "hop" })
    await running(h)
    expect(h.bots.live()).toContain(id)

    h.game.dispatch({ type: "setPower", deviceId: id, on: false })
    await h.game.advance(1)
    expect(h.game.view().devices.find((device) => device.id === id)?.bot?.state).toBe("paused")

    h.game.dispatch({ type: "setPower", deviceId: id, on: true })
    await h.game.advance(1)
    expect(h.game.view().devices.find((device) => device.id === id)?.bot?.state).toBe("running")
    expect(h.bots.resumes.length).toBe(1)
  })

  it("passes sdk, seed, buttons, storage and fleet to the host", async () => {
    const h = await makeHarness({ cash: 5000, siteBalance: 200, programs: { taps } })
    h.game.dispatch({ type: "buyUpgrade", upgrade: "sdk.timing" })
    h.game.dispatch({ type: "buyUpgrade", upgrade: "sdk.storage" })
    h.game.dispatch({ type: "buyUpgrade", upgrade: "sdk.fleet" })
    h.game.dispatch({ type: "buyGame", game: "lanes" })
    const id = h.device("rackpro", "lanes")
    const programId = h.program("p", "taps")
    h.game.dispatch({ type: "assignProgram", deviceId: id, programId })
    await running(h)
    const start = h.bots.starts.find((entry) => entry.deviceId === id)
    expect(start?.options.buttons).toEqual(["left", "right"])
    expect(start?.options.sdk).toEqual(["sdk.core", "sdk.timing", "sdk.storage", "sdk.fleet"])
    expect(typeof start?.options.seed).toBe("number")
    expect(start?.options.storage).toBeDefined()
    expect(start?.options.fleet).toBeDefined()
  })

  it("restarts from the top on a program change and on a game change", async () => {
    const h = await makeHarness({ cash: 500, siteBalance: 200, programs: { taps } })
    const id = h.botDevice({ game: "hop" })
    await running(h)
    const before = h.bots.starts.length

    const programId = h.game.view().devices.find((device) => device.id === id)?.programId as string
    h.game.dispatch({ type: "saveProgram", programId, name: "again", source: "taps" })
    await flush()
    await h.game.advance(2)
    expect(h.bots.starts.length).toBe(before + 1)

    h.game.dispatch({ type: "buyGame", game: "lanes" })
    h.game.dispatch({ type: "setDeviceGame", deviceId: id, game: "lanes" })
    await h.game.advance(2)
    expect(h.bots.starts.at(-1)?.options.buttons).toEqual(["left", "right"])
  })

  it("polls at the model rate, scaled by the global Turbo Mode", async () => {
    const minigames = stubRegistry({ hop: { roundTicks: 600 } })
    const measure = async (overclocked: boolean): Promise<number> => {
      const h = await makeHarness({ cash: 1000, minigames })
      if (overclocked) {
        const bought = h.game.dispatch({ type: "buyUpgrade", upgrade: "overclock" })
        if (!bought.ok) throw new Error(bought.error)
      }
      const id = h.device("burner", "hop")
      const programId = h.program("p", "taps")
      h.game.dispatch({ type: "assignProgram", deviceId: id, programId })
      await flush()
      const before = h.bots.frames.length
      await h.game.advance(60)
      return h.bots.frames.slice(before).filter((frame) => frame.deviceId === id).length
    }
    const plain = await measure(false)
    const fast = await measure(true)
    expect(plain).toBeGreaterThanOrEqual(9)
    expect(plain).toBeLessThanOrEqual(11)
    expect(fast).toBeGreaterThanOrEqual(14)
    expect(fast).toBeLessThanOrEqual(16)
  })

  it("gives each poll the model cpu budget, scaled by Turbo Mode", async () => {
    const h = await makeHarness({ cash: 1000, programs: { taps } })
    const id = h.device("burner", "hop")
    const programId = h.program("p", "taps")
    h.game.dispatch({ type: "assignProgram", deviceId: id, programId })
    await flush()
    await h.game.advance(12)
    expect(h.bots.frames.find((frame) => frame.deviceId === id)?.budgetMs).toBe(1)

    h.game.dispatch({ type: "buyUpgrade", upgrade: "overclock" })
    const before = h.bots.frames.length
    await h.game.advance(60)
    const after = h.bots.frames.slice(before).find((frame) => frame.deviceId === id)
    expect(after?.budgetMs).toBe(1.5)
  })

  it("powers down and back up without losing the program", async () => {
    const h = await makeHarness({ cash: 100, programs: { taps } })
    const id = h.botDevice({ game: "hop" })
    await running(h)
    h.game.dispatch({ type: "setPower", deviceId: id, on: false })
    await h.game.advance(1)
    h.game.dispatch({ type: "setPower", deviceId: id, on: true })
    await h.game.advance(1)
    expect(h.bots.resumes.length).toBe(1)
  })

  it("does not restart bots for global functions, but does for an sdk upgrade", async () => {
    const h = await makeHarness({ cash: 5000, programs: { taps } })
    h.botDevice({ game: "hop" })
    await running(h)
    expect(h.bots.starts.length).toBe(1)

    expect(h.game.dispatch({ type: "buyUpgrade", upgrade: "ocr" }).ok).toBe(true)
    await h.game.advance(2)
    expect(h.bots.starts.length).toBe(1)

    expect(h.game.dispatch({ type: "buyUpgrade", upgrade: "sdk.timing" }).ok).toBe(true)
    await h.game.advance(2)
    expect(h.bots.starts.length).toBe(2)
    expect(h.bots.starts.at(-1)?.options.sdk).toContain("sdk.timing")
  })

  it("polls an overclocked 30 Hz device 45 times per 60 ticks", async () => {
    const h = await makeHarness({
      cash: 1000,
      programs: { taps },
      minigames: stubRegistry({ hop: { roundTicks: 600 } }),
    })
    const id = h.device("devboard", "hop")
    h.game.dispatch({ type: "buyUpgrade", upgrade: "overclock" })
    const programId = h.program("p", "taps")
    h.game.dispatch({ type: "assignProgram", deviceId: id, programId })
    await flush()
    const before = h.bots.frames.length
    await h.game.advance(600)
    const polls = h.bots.frames.slice(before).filter((frame) => frame.deviceId === id).length
    expect(polls).toBeGreaterThanOrEqual(440)
    expect(polls).toBeLessThanOrEqual(460)
  })
})

describe("bot crashes during start and resume", () => {
  const errorOfCrash = (events: readonly GameEvent[]): string => {
    const crash = events.find((event) => event.type === "botCrashed")
    return crash !== undefined && crash.type === "botCrashed" ? crash.error : ""
  }

  it("reports a start() crash once and stays crashed", async () => {
    const h = await makeHarness({ cash: 100 })
    const id = h.device("burner", "hop")
    const programId = h.program("p", "crash-on-start: kaboom")
    h.game.dispatch({ type: "assignProgram", deviceId: id, programId })
    h.game.drainEvents()
    await flush()
    await h.game.advance(2)

    const crashes = h.game.drainEvents().filter((event) => event.type === "botCrashed")
    expect(crashes).toHaveLength(1)
    expect(errorOfCrash(crashes)).toContain("kaboom")
    const bot = h.game.view().devices.find((device) => device.id === id)?.bot
    expect(bot?.state).toBe("crashed")
    expect(bot?.lastError).toContain("kaboom")

    const starts = h.bots.starts.length
    await h.game.advance(30)
    expect(h.bots.starts.length).toBe(starts)
    expect(h.game.drainEvents().filter((event) => event.type === "botCrashed")).toHaveLength(0)
  })

  it("reports a resume() crash once", async () => {
    const h = await makeHarness({ cash: 100 })
    const id = h.device("burner", "hop")
    const programId = h.program("p", "crash-on-resume: kaboom")
    h.game.dispatch({ type: "assignProgram", deviceId: id, programId })
    await running(h)
    h.game.drainEvents()

    h.game.dispatch({ type: "setPower", deviceId: id, on: false })
    await h.game.advance(1)
    expect(h.bots.resumes).toHaveLength(0)
    h.game.dispatch({ type: "setPower", deviceId: id, on: true })
    await h.game.advance(1)

    const crashes = h.game.drainEvents().filter((event) => event.type === "botCrashed")
    expect(crashes).toHaveLength(1)
    expect(errorOfCrash(crashes)).toContain("kaboom")
    expect(h.game.view().devices.find((device) => device.id === id)?.bot?.state).toBe("crashed")
  })
})

describe("ad actions from bots", () => {
  const strayClose: FakeProgram = (_, ctx) => (ctx.poll === 1 ? { closeAd: true } : [])
  const strayClick: FakeProgram = (_, ctx) => (ctx.poll === 1 ? { clickAd: true } : [])

  const stray = async (source: string) => {
    const h = await makeHarness({
      cash: 100,
      programs: { [source]: source === "strayClose" ? strayClose : strayClick },
      minigames: stubRegistry({ hop: { roundTicks: 600 } }),
    })
    const id = h.device("burner", "hop")
    const programId = h.program("p", source)
    h.game.dispatch({ type: "assignProgram", deviceId: id, programId })
    await flush()
    await h.game.advance(2400)
    return h.game.view().devices.find((device) => device.id === id)
  }

  it("ignores closeAd queued outside an ad", async () => {
    const device = await stray("strayClose")
    expect(device?.adsCompleted).toBe(1)
    expect(device?.suspicion).toBe(0)
  })

  it("ignores clickAd queued outside an ad", async () => {
    const device = await stray("strayClick")
    expect(device?.suspicion).toBe(0)
  })
})

describe("held buttons", () => {
  const holds: FakeProgram = () => ({ held: 1, tapped: 1 })

  for (const humanized of [false, true]) {
    it(`keeps a tapped button held${humanized ? " with a humanizer" : ""}`, async () => {
      const h = await makeHarness({
        cash: 100,
        programs: { holds },
        minigames: stubRegistry({ hop: { roundTicks: 600 } }),
      })
      const id = h.device("burner", "hop")
      if (humanized) h.game.dispatch({ type: "buyUpgrade", upgrade: "humanizer" })
      const programId = h.program("p", "holds")
      h.game.dispatch({ type: "assignProgram", deviceId: id, programId })
      await flush()
      await h.game.advance(60)

      const screenState = h.game.screen(id)?.state
      expect(screenState).not.toBeNull()
      const history = (screenState as StubState).heldHistory
      expect(history.length).toBeGreaterThan(40)
      expect(history.slice(20).every((held) => held === 1)).toBe(true)
    })
  }
})

describe("bot actions", () => {
  it("taps for exactly one tick per poll", async () => {
    const h = await makeHarness({
      cash: 100,
      programs: { taps },
      minigames: stubRegistry({ hop: { roundTicks: 600 } }),
    })
    const id = h.device("burner", "hop")
    const programId = h.program("p", "taps")
    h.game.dispatch({ type: "assignProgram", deviceId: id, programId })
    await running(h)
    await h.game.advance(60)
    const ticks = pressTicks(h.game.screen(id)?.state)
    expect(ticks.length).toBeGreaterThan(5)
    for (let index = 1; index < ticks.length; index++) {
      expect((ticks[index] as number) - (ticks[index - 1] as number)).toBe(6)
    }
  })

  it("jitters press timing with a humanizer", async () => {
    const h = await makeHarness({
      cash: 100,
      programs: { taps },
      minigames: stubRegistry({ hop: { roundTicks: 600 } }),
    })
    const id = h.device("burner", "hop")
    h.game.dispatch({ type: "buyUpgrade", upgrade: "humanizer" })
    const programId = h.program("p", "taps")
    h.game.dispatch({ type: "assignProgram", deviceId: id, programId })
    await running(h)
    await h.game.advance(240)
    const ticks = pressTicks(h.game.screen(id)?.state)
    expect(ticks.length).toBeGreaterThan(8)
    let jittered = 0
    for (let index = 1; index < ticks.length; index++) {
      const gap = (ticks[index] as number) - (ticks[index - 1] as number)
      expect(gap).toBeGreaterThanOrEqual(3)
      expect(gap).toBeLessThanOrEqual(9)
      if (gap !== 6) jittered++
    }
    expect(jittered).toBeGreaterThan(0)
  })

  it("closes ads from the bot", async () => {
    const closer: FakeProgram = (observation) => {
      const ad = observation.ad as { readonly closable?: boolean } | undefined
      return ad?.closable === true ? ({ closeAd: true } as Partial<BotActions>) : []
    }
    const h = await makeHarness({ cash: 100, programs: { closer } })
    const id = h.device("burner", "hop")
    h.game.dispatch({ type: "buyUpgrade", upgrade: "ocr" })
    const programId = h.program("p", "closer")
    h.game.dispatch({ type: "assignProgram", deviceId: id, programId })
    await flush()
    await h.game.advance(60 * 40)
    const device = h.game.view().devices.find((entry) => entry.id === id)
    expect(device?.adsCompleted).toBeGreaterThan(0)
    expect(device?.earnings).toBeGreaterThan(0)
  })

  it("reports lag and clears it after ten seconds", async () => {
    const laggy: FakeProgram = (_, ctx) => ({ lagged: ctx.poll <= 10 })
    const h = await makeHarness({ cash: 100, programs: { laggy } })
    const id = h.device("burner", "hop")
    const programId = h.program("p", "laggy")
    h.game.dispatch({ type: "assignProgram", deviceId: id, programId })
    await flush()
    await h.game.advance(24)
    let bot = h.game.view().devices.find((device) => device.id === id)?.bot
    expect(bot?.state).toBe("lagging")
    expect(bot?.lagFrames).toBeGreaterThan(0)
    await h.game.advance(60 * 11)
    bot = h.game.view().devices.find((device) => device.id === id)?.bot
    expect(bot?.lagFrames).toBe(0)
    expect(bot?.state).toBe("running")
  })

  it("surfaces a crash without restarting the program", async () => {
    const boom: FakeProgram = () => {
      throw new Error("kaboom")
    }
    const h = await makeHarness({ cash: 100, programs: { boom } })
    const id = h.device("burner", "hop")
    const programId = h.program("p", "boom")
    h.game.dispatch({ type: "assignProgram", deviceId: id, programId })
    h.game.drainEvents()
    await flush()
    await h.game.advance(12)
    const events = h.game.drainEvents()
    expect(events.some((event) => event.type === "botCrashed" && event.error.includes("kaboom"))).toBe(true)
    const bot = h.game.view().devices.find((device) => device.id === id)?.bot
    expect(bot?.state).toBe("crashed")
    expect(bot?.lastError).toContain("kaboom")
    const starts = h.bots.starts.length
    await h.game.advance(60)
    expect(h.bots.starts.length).toBe(starts)
  })
})

describe("program storage and fleet", () => {
  it("persists storage per program across restarts", async () => {
    const values: number[] = []
    const counter: FakeProgram = (_, ctx) => {
      const next = ((ctx.storage.get("n") as number | undefined) ?? 0) + 1
      ctx.storage.set("n", next)
      values.push(next)
      return []
    }
    const h = await makeHarness({ cash: 100, programs: { counter } })
    const id = h.device("burner", "hop")
    h.game.dispatch({ type: "buyUpgrade", upgrade: "sdk.storage" })
    const programId = h.program("p", "counter")
    h.game.dispatch({ type: "assignProgram", deviceId: id, programId })
    await flush()
    await h.game.advance(24)
    expect(values.at(-1)).toBeGreaterThanOrEqual(2)
    const last = values.at(-1) as number
    h.game.dispatch({ type: "assignProgram", deviceId: id, programId })
    await flush()
    await h.game.advance(12)
    expect(values.at(-1)).toBeGreaterThan(last)
  })

  it("backs storage with own keys only and enumerates them", async () => {
    const seen: unknown[] = []
    const probe: FakeProgram = (_, ctx) => {
      ctx.storage.set("a", 1)
      ctx.storage.set("__proto__", { polluted: 1 } as never)
      seen.push(ctx.storage.get("constructor"), ctx.storage.get("polluted"), ctx.storage.keys?.())
      return []
    }
    const h = await makeHarness({ cash: 100, programs: { probe } })
    const id = h.device("burner", "hop")
    h.game.dispatch({ type: "buyUpgrade", upgrade: "sdk.storage" })
    const programId = h.program("p", "probe")
    h.game.dispatch({ type: "assignProgram", deviceId: id, programId })
    await flush()
    await h.game.advance(12)
    expect(seen.slice(0, 3)).toEqual([undefined, undefined, ["a"]])
    const saved = JSON.stringify(await h.save())
    expect(saved).not.toContain("polluted")
  })

  it("shares fleet messages between devices on the same program", async () => {
    const heard: string[] = []
    const chatty: FakeProgram = (_, ctx) => {
      const inbox = ctx.fleet?.inbox() ?? []
      for (const message of inbox) heard.push(String(message))
      ctx.fleet?.post(ctx.deviceId)
      return []
    }
    const h = await makeHarness({ cash: 100, programs: { chatty } })
    h.game.dispatch({ type: "buyUpgrade", upgrade: "sdk.storage" })
    h.game.dispatch({ type: "buyUpgrade", upgrade: "sdk.fleet" })
    const a = h.device("burner", "hop")
    const b = h.device("burner", "hop")
    const programId = h.program("p", "chatty")
    h.game.dispatch({ type: "assignProgram", deviceId: a, programId })
    h.game.dispatch({ type: "assignProgram", deviceId: b, programId })
    await flush()
    await h.game.advance(60)
    expect(heard).toContain(a)
    expect(heard).toContain(b)
  })

  it("keeps only the newest 1000 fleet messages", async () => {
    let first = ""
    const seen: { length: number; first: number; last: number }[] = []
    const spam: FakeProgram = (_, ctx) => {
      if (ctx.deviceId === first && ctx.poll === 1) {
        for (let index = 0; index < 1200; index++) ctx.fleet?.post(index)
        return []
      }
      if (ctx.poll === 5) {
        const inbox = ctx.fleet?.inbox() ?? []
        if (inbox.length > 0) seen.push({ length: inbox.length, first: Number(inbox[0]), last: Number(inbox.at(-1)) })
      }
      return []
    }
    const h = await makeHarness({ cash: 100, programs: { spam } })
    first = h.device("burner", "hop")
    const reader = h.device("burner", "hop")
    const programId = h.program("p", "spam")
    h.game.dispatch({ type: "assignProgram", deviceId: first, programId })
    h.game.dispatch({ type: "assignProgram", deviceId: reader, programId })
    await flush()
    await h.game.advance(120)
    expect(seen[0]).toEqual({ length: 1000, first: 200, last: 1199 })
  })
})

describe("program checks", () => {
  it("checks size and syntax", async () => {
    const h = await makeHarness({ programs: { ok: () => [] } })
    expect(await h.game.checkProgram("ok")).toEqual([])
    const syntax = await h.game.checkProgram("syntax error here")
    expect(syntax[0]?.message).toContain("Unexpected token")
    const tooLong = await h.game.checkProgram("x".repeat(601))
    expect(tooLong[0]?.message).toContain("limit is 600")
  })

  it("updates diagnostics asynchronously and restarts once valid", async () => {
    const bots = createFakeBots({ ok: () => [] }, { checkDelayMs: 5 })
    const h = await makeHarness({ cash: 100, bots })
    const id = h.device("burner", "hop")
    const programId = h.program("p", "ok")
    h.game.dispatch({ type: "assignProgram", deviceId: id, programId })
    await sleep(20)
    await h.game.advance(6)
    expect(h.bots.live()).toContain(id)

    h.game.dispatch({ type: "saveProgram", programId, name: "p", source: "syntax error" })
    await sleep(20)
    expect(h.game.view().programs.find((program) => program.id === programId)?.diagnostics).toHaveLength(1)
    await h.game.advance(6)
    expect(h.game.view().devices.find((device) => device.id === id)?.bot?.state).toBe("stopped")

    h.game.dispatch({ type: "saveProgram", programId, name: "p", source: "ok" })
    await sleep(20)
    expect(h.game.view().programs.find((program) => program.id === programId)?.diagnostics).toEqual([])
    await h.game.advance(6)
    expect(h.bots.live()).toContain(id)
  })
})
