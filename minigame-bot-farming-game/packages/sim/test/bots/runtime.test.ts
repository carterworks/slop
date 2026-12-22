import { describe, expect, it } from "vitest"
import type { Json } from "../../src/api.ts"
import { createBotRuntime } from "../../src/bots/index.ts"
import type { BotActions, BotFrame, BotRuntime, BotStartOptions } from "../../src/bots/types.ts"

const frame = (deviceId: string, t: number, budgetMs = 50, extra: Record<string, Json> = {}): BotFrame => ({
  deviceId,
  observation: { phase: "game", t, ...extra },
  budgetMs,
})

const adFrame = (deviceId: string, t: number, budgetMs = 50): BotFrame => ({
  deviceId,
  observation: { phase: "ad", t, ad: { left: 3, closable: true } },
  budgetMs,
})

const options = (overrides: Partial<BotStartOptions> = {}): BotStartOptions => ({
  sdk: [],
  seed: 1,
  buttons: ["a", "b"],
  ...overrides,
})

const actionsFor = (map: ReadonlyMap<string, BotActions>, deviceId: string): BotActions => {
  const actions = map.get(deviceId)
  if (actions === undefined) throw new Error(`no actions for ${deviceId}`)
  return actions
}

interface TestHost {
  readonly performance: { now(): number }
  setTimeout(callback: () => void, ms: number): unknown
}

const host = globalThis as unknown as TestHost
const now = (): number => host.performance.now()
const waitABit = (ms: number): Promise<void> => new Promise((resolve) => host.setTimeout(resolve, ms))

const withRuntime = async (run: (runtime: BotRuntime) => Promise<void>, watchdogMs?: number): Promise<void> => {
  const runtime = createBotRuntime(watchdogMs === undefined ? {} : { watchdogMs })
  try {
    await run(runtime)
  } finally {
    await runtime.dispose()
  }
}

describe("bot lifecycle", () => {
  it("starts parked in see, exchanges actions and stops", () =>
    withRuntime(async (runtime) => {
      const status = await runtime.start("d1", "while (true) { const s = await see(); tap() }", options())
      expect(status).toEqual({ state: "running", error: null })
      expect(runtime.status("d1")).toEqual({ state: "running", error: null })

      const actions = actionsFor(await runtime.exchange([frame("d1", 0)]), "d1")
      expect(actions).toMatchObject({ held: 0, tapped: 1, closeAd: false, clickAd: false, lagged: false })
      expect(actions.logs).toEqual([])

      runtime.stop("d1")
      expect(runtime.status("d1")).toEqual({ state: "stopped", error: null })

      const after = actionsFor(await runtime.exchange([frame("d1", 0.1)]), "d1")
      expect(after).toMatchObject({ held: 0, tapped: 0, lagged: false })
    }))

  it("leaves devices that are not in the frame list alone", () =>
    withRuntime(async (runtime) => {
      const program = "while (true) { const s = await see(); tap() }"
      await runtime.start("a", program, options())
      await runtime.start("b", program, options())

      const exchanged = await runtime.exchange([frame("a", 0)])
      expect(exchanged.has("b")).toBe(false)
      expect(actionsFor(exchanged, "a").tapped).toBe(1)

      const second = await runtime.exchange([frame("b", 0)])
      expect(actionsFor(second, "b").tapped).toBe(1)
      expect(runtime.status("a")?.state).toBe("running")
    }))

  it("restarts a device that already has a bot", () =>
    withRuntime(async (runtime) => {
      await runtime.start("d1", "while (true) { const s = await see(); tap() }", options())
      await runtime.exchange([frame("d1", 0)])
      await runtime.start("d1", "while (true) { const s = await see(); tap('b') }", options())
      expect(actionsFor(await runtime.exchange([frame("d1", 0)]), "d1").tapped).toBe(2)
    }))
})

describe("buttons", () => {
  it("resolves tap, press and release into held and tapped bitmasks", () =>
    withRuntime(async (runtime) => {
      const source = `
        while (true) {
          const s = await see()
          press("a")
          if (s.t >= 0.1) release("a")
          tap("b")
        }
      `
      await runtime.start("d1", source, options({ buttons: ["a", "b"] }))

      const first = actionsFor(await runtime.exchange([frame("d1", 0)]), "d1")
      expect(first.held).toBe(1)
      expect(first.tapped).toBe(2)

      const second = actionsFor(await runtime.exchange([frame("d1", 0.1)]), "d1")
      expect(second.held).toBe(0)
      expect(second.tapped).toBe(2)
    }))

  it("defaults tap() to the first game button", () =>
    withRuntime(async (runtime) => {
      await runtime.start("d1", "while (true) { await see(); tap() }", options({ buttons: ["jump", "duck"] }))
      expect(actionsFor(await runtime.exchange([frame("d1", 0)]), "d1").tapped).toBe(1)
    }))

  it("reports no action for a game with no buttons", () =>
    withRuntime(async (runtime) => {
      await runtime.start("d1", "while (true) { await see(); tap() }", options({ buttons: [] }))
      await runtime.exchange([frame("d1", 0)])
      expect(runtime.status("d1")?.state).toBe("crashed")
      expect(runtime.status("d1")?.error).toMatch(/no buttons/)
    }))

  it("rejects unknown buttons with the valid names", () =>
    withRuntime(async (runtime) => {
      await runtime.start("d1", "while (true) { await see(); tap('nope') }", options({ buttons: ["jump", "duck"] }))
      await runtime.exchange([frame("d1", 0)])
      const status = runtime.status("d1")
      expect(status?.state).toBe("crashed")
      expect(status?.error).toContain('Unknown button "nope"')
      expect(status?.error).toContain("jump, duck")

      const after = actionsFor(await runtime.exchange([frame("d1", 0.1)]), "d1")
      expect(after.tapped).toBe(0)
      expect(after.held).toBe(0)
    }))
})

describe("ads", () => {
  it("reports closeAd and clickAd for the exchange they are called in", () =>
    withRuntime(async (runtime) => {
      const source = `
        while (true) {
          const s = await see()
          if (s.phase === "ad") {
            if (s.ad.closable) closeAd()
            clickAd()
          }
        }
      `
      await runtime.start("d1", source, options())
      const ad = actionsFor(await runtime.exchange([adFrame("d1", 0)]), "d1")
      expect(ad.closeAd).toBe(true)
      expect(ad.clickAd).toBe(true)

      const game = actionsFor(await runtime.exchange([frame("d1", 0.1)]), "d1")
      expect(game.closeAd).toBe(false)
      expect(game.clickAd).toBe(false)
    }))
})

describe("logging", () => {
  it("stringifies values and caps each line at 200 characters", () =>
    withRuntime(async (runtime) => {
      await runtime.start("d1", "while (true) { await see(); log('x'.repeat(300)); log({ a: 1 }, 2) }", options())
      const logs = actionsFor(await runtime.exchange([frame("d1", 0)]), "d1").logs
      expect(logs).toHaveLength(2)
      expect(logs[0]?.length).toBe(200)
      expect(logs[1]).toBe('{"a":1} 2')
    }))

  it("keeps the last 20 lines of a frame", () =>
    withRuntime(async (runtime) => {
      await runtime.start("d1", "while (true) { await see(); for (let i = 0; i < 25; i++) log('line' + i) }", options())
      const logs = actionsFor(await runtime.exchange([frame("d1", 0)]), "d1").logs
      expect(logs).toHaveLength(20)
      expect(logs[0]).toBe("line5")
      expect(logs[19]).toBe("line24")
    }))

  it("only reports lines added since the last exchange", () =>
    withRuntime(async (runtime) => {
      await runtime.start("d1", "while (true) { const s = await see(); log(s.t) }", options())
      expect(actionsFor(await runtime.exchange([frame("d1", 0)]), "d1").logs).toEqual(["0"])
      expect(actionsFor(await runtime.exchange([frame("d1", 0.1)]), "d1").logs).toEqual(["0.1"])
    }))
})

describe("crashes", () => {
  it("reports a thrown error with its source location", () =>
    withRuntime(async (runtime) => {
      await runtime.start(
        "d1",
        `while (true) {
           const s = await see()
           null.x
         }`,
        options(),
      )
      expect(runtime.status("d1")?.state).toBe("running")
      await runtime.exchange([frame("d1", 0)])
      const status = runtime.status("d1")
      expect(status?.state).toBe("crashed")
      expect(status?.error).toMatch(/line 3, col 12/)
    }))

  it("reports a returned program as crashed", () =>
    withRuntime(async (runtime) => {
      const status = await runtime.start("d1", "return 1", options())
      expect(status.state).toBe("crashed")
      expect(status.error).toMatch(/must loop forever/)
    }))

  it("reports syntax errors from check and start", () =>
    withRuntime(async (runtime) => {
      const diagnostics = await runtime.check("let x = ;")
      expect(diagnostics).toHaveLength(1)
      expect(diagnostics[0]?.line).toBe(1)
      expect(diagnostics[0]?.column).toBe(9)
      expect(diagnostics[0]?.message).toMatch(/Unexpected token/)

      expect(await runtime.check("while (true) { const s = await see() }")).toEqual([])

      const status = await runtime.start("d1", "let x = ;", options())
      expect(status.state).toBe("crashed")
      expect(status.error).toMatch(/Unexpected token/)
    }))
})

describe("lag", () => {
  it("returns lagged for a frame over budget and reports those actions next exchange", () =>
    withRuntime(async (runtime) => {
      const source = `
        while (true) {
          const s = await see()
          const end = Date.now() + 40
          while (Date.now() < end) {}
          tap("a")
        }
      `
      await runtime.start("d1", source, options({ buttons: ["a"] }))

      const first = actionsFor(await runtime.exchange([frame("d1", 0, 5)]), "d1")
      expect(first.lagged).toBe(true)
      expect(first.tapped).toBe(0)

      // let the over-budget frame finish its work outside the exchange
      await waitABit(60)
      const second = actionsFor(await runtime.exchange([frame("d1", 0.1, 5)]), "d1")
      expect(second.tapped).toBe(1)
    }))
})

describe("watchdog", () => {
  it("kills a program that never reaches see()", () =>
    withRuntime(async (runtime) => {
      const started = now()
      const status = await runtime.start("d1", "while (true) {}", options())
      expect(status.state).toBe("crashed")
      expect(status.error).toMatch(/watchdog/)
      expect(now() - started).toBeLessThan(2000)
    }, 80))

  it("does not kill a bot that keeps polling", () =>
    withRuntime(async (runtime) => {
      await runtime.start("d1", "while (true) { await see(); tap() }", options())
      for (let i = 0; i < 6; i++) {
        await waitABit(25)
        const actions = actionsFor(await runtime.exchange([frame("d1", i / 10)]), "d1")
        expect(actions.lagged).toBe(false)
      }
      expect(runtime.status("d1")?.state).toBe("running")
    }, 80))
})

describe("pause and resume", () => {
  it("continues the program where it was", () =>
    withRuntime(async (runtime) => {
      const source = "let n = 0\nwhile (true) { const s = await see(); n++; log(n) }"
      await runtime.start("d1", source, options())
      expect(actionsFor(await runtime.exchange([frame("d1", 0)]), "d1").logs).toEqual(["1"])
      expect(actionsFor(await runtime.exchange([frame("d1", 0.1)]), "d1").logs).toEqual(["2"])

      const bytes = await runtime.pause("d1")
      expect(bytes).toBeInstanceOf(Uint8Array)
      expect(runtime.status("d1")).toEqual({ state: "paused", error: null })
      expect(actionsFor(await runtime.exchange([frame("d1", 0.2)]), "d1").tapped).toBe(0)

      const status = await runtime.resume("d1", bytes as Uint8Array, options())
      expect(status).toEqual({ state: "running", error: null })
      expect(actionsFor(await runtime.exchange([frame("d1", 0.3)]), "d1").logs).toEqual(["3"])
    }))

  it("resumes from bytes in a new runtime instance", () =>
    withRuntime(async (first) => {
      const source = "let n = 0\nwhile (true) { const s = await see(); n++; log(n) }"
      await first.start("d1", source, options())
      await first.exchange([frame("d1", 0)])
      const bytes = await first.pause("d1")
      expect(bytes).not.toBeNull()

      const second = createBotRuntime()
      try {
        const status = await second.resume("d1", bytes as Uint8Array, options())
        expect(status).toEqual({ state: "running", error: null })
        expect(actionsFor(await second.exchange([frame("d1", 0.1)]), "d1").logs).toEqual(["2"])
      } finally {
        await second.dispose()
      }
    }))

  it("returns null when there is no running bot", () =>
    withRuntime(async (runtime) => {
      expect(await runtime.pause("missing")).toBeNull()
      await runtime.start("d1", "while (true) { await see() }", options())
      runtime.stop("d1")
      expect(await runtime.pause("d1")).toBeNull()
    }))

  it("continues a wait where it was paused", () =>
    withRuntime(async (runtime) => {
      const source = "let n = 0\nwhile (true) { const s = await see(); await wait(0.5); n++; log(n) }"
      const timing = options({ sdk: ["sdk.timing"] })
      await runtime.start("d1", source, timing)
      expect(actionsFor(await runtime.exchange([frame("d1", 0)]), "d1").logs).toEqual([])
      expect(actionsFor(await runtime.exchange([frame("d1", 0.1)]), "d1").logs).toEqual([])
      expect(actionsFor(await runtime.exchange([frame("d1", 0.2)]), "d1").logs).toEqual([])

      const bytes = await runtime.pause("d1")
      expect(bytes).toBeInstanceOf(Uint8Array)
      const status = await runtime.resume("d1", bytes as Uint8Array, timing)
      expect(status.state).toBe("running")

      // 0.3 s of the wait were left; restarting it would need the full 0.5 s again (two more polls).
      const logs: string[] = []
      for (const t of [0.3, 0.4, 0.5, 0.6])
        logs.push(...actionsFor(await runtime.exchange([frame("d1", t)]), "d1").logs)
      expect(logs).toEqual(["1"])
    }))
})

describe("sdk gating", () => {
  const gated: ReadonlyArray<readonly [string, string]> = [
    ["wait", "await wait(1)"],
    ["rng", "rng()"],
    ["store", "store.get('k')"],
    ["fleet", "fleet.post(1)"],
  ]

  it("leaves locked functions absent", () =>
    withRuntime(async (runtime) => {
      for (const [name, call] of gated) {
        const device = `lock-${name}`
        await runtime.start(device, `while (true) { const s = await see(); ${call} }`, options())
        await runtime.exchange([frame(device, 0)])
        const status = runtime.status(device)
        expect(status?.state).toBe("crashed")
        expect(status?.error).toContain(`Unknown identifier '${name}'`)
      }
    }))

  it("offers wait and rng when sdk.timing is owned", () =>
    withRuntime(async (runtime) => {
      const source = `
        while (true) {
          const s = await see()
          await wait(0.2)
          log("done", rng())
        }
      `
      await runtime.start("d1", source, options({ sdk: ["sdk.timing"] }))
      expect(actionsFor(await runtime.exchange([frame("d1", 0)]), "d1").logs).toEqual([])
      expect(actionsFor(await runtime.exchange([frame("d1", 0.1)]), "d1").logs).toEqual([])
      const logs = actionsFor(await runtime.exchange([frame("d1", 0.2)]), "d1").logs
      expect(logs).toHaveLength(1)
      expect(logs[0]).toMatch(/^done 0\./)
    }))

  it("offers store when sdk.storage is owned", () =>
    withRuntime(async (runtime) => {
      const data = new Map<string, Json>()
      const storage = {
        get: (key: string) => data.get(key),
        set: (key: string, value: Json) => {
          data.set(key, value)
        },
      }
      const source = `
        while (true) {
          const s = await see()
          store.set("n", (store.get("n") ?? 0) + 1)
          log(store.get("n"))
        }
      `
      await runtime.start("d1", source, options({ sdk: ["sdk.storage"], storage }))
      expect(actionsFor(await runtime.exchange([frame("d1", 0)]), "d1").logs).toEqual(["1"])
      expect(actionsFor(await runtime.exchange([frame("d1", 0.1)]), "d1").logs).toEqual(["2"])
      expect(data.get("n")).toBe(2)
    }))

  it("offers fleet when sdk.fleet is owned", () =>
    withRuntime(async (runtime) => {
      const posted: Json[] = []
      const pending: Json[] = [1, 2]
      const fleet = {
        post: (message: Json) => {
          posted.push(message)
        },
        inbox: () => pending.splice(0, pending.length),
      }
      const source = `
        while (true) {
          const s = await see()
          fleet.post(s.t)
          log(fleet.inbox().length)
        }
      `
      await runtime.start("d1", source, options({ sdk: ["sdk.fleet"], fleet }))
      expect(actionsFor(await runtime.exchange([frame("d1", 0)]), "d1").logs).toEqual(["2"])
      expect(posted).toEqual([0])
    }))
})

describe("rng", () => {
  const source = "while (true) { await see(); log([rng(), rng()]) }"

  const firstLog = async (seed: number): Promise<string> => {
    const runtime = createBotRuntime()
    try {
      await runtime.start("d1", source, options({ sdk: ["sdk.timing"], seed }))
      const logs = actionsFor(await runtime.exchange([frame("d1", 0)]), "d1").logs
      return logs[0] ?? ""
    } finally {
      await runtime.dispose()
    }
  }

  it("is reproducible per seed", async () => {
    expect(await firstLog(7)).toBe(await firstLog(7))
    expect(await firstLog(7)).not.toBe(await firstLog(8))
  })

  it("keeps its sequence across pause and resume", () =>
    withRuntime(async (runtime) => {
      await runtime.start("d1", source, options({ sdk: ["sdk.timing"], seed: 5 }))
      const one = actionsFor(await runtime.exchange([frame("d1", 0)]), "d1").logs[0]
      const bytes = await runtime.pause("d1")
      const status = await runtime.resume("d1", bytes as Uint8Array, options({ sdk: ["sdk.timing"], seed: 5 }))
      expect(status.state).toBe("running")
      const two = actionsFor(await runtime.exchange([frame("d1", 0.1)]), "d1").logs[0]

      const control = createBotRuntime()
      try {
        await control.start("d1", source, options({ sdk: ["sdk.timing"], seed: 5 }))
        const controlOne = actionsFor(await control.exchange([frame("d1", 0)]), "d1").logs[0]
        const controlTwo = actionsFor(await control.exchange([frame("d1", 0.1)]), "d1").logs[0]
        expect(one).toBe(controlOne)
        expect(two).toBe(controlTwo)
      } finally {
        await control.dispose()
      }
    }))
})
