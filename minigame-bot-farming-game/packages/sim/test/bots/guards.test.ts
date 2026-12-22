import { describe, expect, it } from "vitest"
import type { Json } from "../../src/api.ts"
import { createBotRuntime } from "../../src/bots/index.ts"
import type { BotActions, BotFrame, BotRuntime, BotStartOptions, BotStorage } from "../../src/bots/types.ts"

const frame = (t: number, budgetMs = 50, extra: Record<string, Json> = {}): BotFrame => ({
  deviceId: "d1",
  observation: { phase: "game", t, ...extra },
  budgetMs,
})

const options = (overrides: Partial<BotStartOptions> = {}): BotStartOptions => ({
  sdk: [],
  seed: 1,
  buttons: ["a", "b"],
  ...overrides,
})

const actionsFor = (map: ReadonlyMap<string, BotActions>, deviceId = "d1"): BotActions => {
  const actions = map.get(deviceId)
  if (actions === undefined) throw new Error(`no actions for ${deviceId}`)
  return actions
}

interface GuardHost {
  setTimeout(callback: () => void, ms: number): unknown
}

const host = globalThis as unknown as GuardHost

const withRuntime = async (run: (runtime: BotRuntime) => Promise<void>): Promise<void> => {
  const runtime = createBotRuntime()
  try {
    await run(runtime)
  } finally {
    await runtime.dispose()
  }
}

const withTimeout = <T>(promise: Promise<T>, ms: number): Promise<T> =>
  Promise.race([
    promise,
    new Promise<T>((_, reject) => {
      host.setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms)
    }),
  ])

const mapStorage = (data = new Map<string, Json>()): BotStorage & { readonly keys: () => readonly string[] } => ({
  get: (key) => data.get(key),
  set: (key, value) => {
    data.set(key, value)
  },
  keys: () => [...data.keys()],
})

describe("yielding guards", () => {
  it("makes wait(0) wait for the next delivered frame", () =>
    withRuntime(async (runtime) => {
      const source = "while (true) { const s = await see(); await wait(0); log(s.t) }"
      await runtime.start("d1", source, options({ sdk: ["sdk.timing"] }))

      expect(actionsFor(await runtime.exchange([frame(0)])).logs).toEqual([])
      expect(actionsFor(await runtime.exchange([frame(0.1)])).logs).toEqual(["0"])
      expect(actionsFor(await runtime.exchange([frame(0.2)])).logs).toEqual([])
      expect(actionsFor(await runtime.exchange([frame(0.3)])).logs).toEqual(["0.2"])
    }))

  it("rejects a second see() while one is pending", () =>
    withRuntime(async (runtime) => {
      const source = `
        const first = see()
        const second = see()
        await first
        await second
        while (true) { await see() }
      `
      await runtime.start("d1", source, options())
      if (runtime.status("d1")?.state !== "crashed") await runtime.exchange([frame(0)])
      const status = runtime.status("d1")
      expect(status?.state).toBe("crashed")
      expect(status?.error).toContain("already pending")
    }))

  it("rejects a wait() that overlaps a pending see()", () =>
    withRuntime(async (runtime) => {
      const source = `
        ;(async () => { while (true) { await wait(0) } })()
        while (true) { const s = await see() }
      `
      await runtime.start("d1", source, options({ sdk: ["sdk.timing"] }))
      if (runtime.status("d1")?.state !== "crashed") await runtime.exchange([frame(0)])
      const status = runtime.status("d1")
      expect(status?.state).toBe("crashed")
      expect(status?.error).toContain("already pending")
    }))

  it("counts host calls from another loop as lag and keeps the watchdog alive", () =>
    withRuntime(async (runtime) => {
      const source = `
        ;(async () => { while (true) { tap(); await Promise.resolve() } })()
        while (true) { const s = await see() }
      `
      await runtime.start("d1", source, options())
      let lagged = false
      for (let i = 0; i < 8 && !lagged; i++) {
        lagged = actionsFor(await runtime.exchange([frame(i / 10)])).lagged
      }
      expect(lagged).toBe(true)
      expect(runtime.status("d1")?.state).toBe("running")
    }))

  it("does not hand see() a frame buffered before wait()", () =>
    withRuntime(async (runtime) => {
      const source = `
        while (true) {
          const s = await see()
          if (s.t === 0) {
            const end = Date.now() + 50
            while (Date.now() < end) {}
            await wait(0)
            log("after", (await see()).t)
          } else {
            log("see", s.t)
          }
        }
      `
      await runtime.start("d1", source, options({ sdk: ["sdk.timing"] }))

      await runtime.exchange([frame(0, 1)])
      const logs: string[] = []
      for (const t of [0.1, 0.2, 0.3, 0.4]) logs.push(...actionsFor(await runtime.exchange([frame(t, 100)])).logs)
      expect(logs).not.toContain("after 0.1")
      expect(logs).toContain("after 0.3")
    }))
})

describe("memory guards", () => {
  it("rejects a storage value over 4 KB", () =>
    withRuntime(async (runtime) => {
      const storage = mapStorage()
      const source = `while (true) { await see(); store.set("big", "x".repeat(5000)) }`
      await runtime.start("d1", source, options({ sdk: ["sdk.storage"], storage }))
      await runtime.exchange([frame(0)])
      const status = runtime.status("d1")
      expect(status?.state).toBe("crashed")
      expect(status?.error).toMatch(/4096|4 KB/)
    }))

  it("caps a program's storage at 256 keys", () =>
    withRuntime(async (runtime) => {
      const storage = mapStorage()
      const source = `while (true) { await see(); for (let i = 0; i < 300; i++) store.set("k" + i, i) }`
      await runtime.start("d1", source, options({ sdk: ["sdk.storage"], storage }))
      await runtime.exchange([frame(0)])
      const status = runtime.status("d1")
      expect(status?.state).toBe("crashed")
      expect(status?.error).toContain("256")
      expect(storage.keys().length).toBeLessThanOrEqual(256)
    }))

  it("rejects prototype keys instead of rewiring the backing object", () =>
    withRuntime(async (runtime) => {
      const data: Record<string, Json> = {}
      const storage: BotStorage & { keys(): readonly string[] } = {
        get: (key) => data[key],
        set: (key, value) => {
          data[key] = value
        },
        keys: () => Object.keys(data),
      }
      await runtime.start(
        "d1",
        `while (true) { await see(); store.set("__proto__", { polluted: true }) }`,
        options({ sdk: ["sdk.storage"], storage }),
      )
      await runtime.exchange([frame(0)])
      expect(runtime.status("d1")?.state).toBe("crashed")
      expect(runtime.status("d1")?.error).toMatch(/reserved/i)
      expect(Object.getPrototypeOf(data)).toBe(Object.prototype)

      await runtime.start(
        "d2",
        `while (true) { await see(); log(store.get("constructor")) }`,
        options({ sdk: ["sdk.storage"], storage }),
      )
      await runtime.exchange([{ ...frame(0), deviceId: "d2" }])
      expect(runtime.status("d2")?.state).toBe("crashed")
      expect(runtime.status("d2")?.error).toMatch(/reserved/i)
    }))

  it("truncates a long crash message to 300 characters", () =>
    withRuntime(async (runtime) => {
      await runtime.start("d1", `throw new Error("x".repeat(1000))`, options())
      const error = runtime.status("d1")?.error ?? ""
      expect(error.length).toBeLessThanOrEqual(300)
    }))

  it("refuses to pause a bot whose snapshot would exceed 256 KB", () =>
    withRuntime(async (runtime) => {
      await runtime.start("d1", `let big = "x".repeat(1000000)\nwhile (true) { await see() }`, options())
      expect(runtime.status("d1")).toEqual({ state: "running", error: null })
      expect(await runtime.pause("d1")).toBeNull()
      expect(runtime.status("d1")).toEqual({ state: "running", error: null })
    }))
})

describe("settle listeners", () => {
  it("lets start() and exchange() overlap without deadlocking", () =>
    withRuntime(async (runtime) => {
      await runtime.check("return 1")
      const started = runtime.start("d1", "while (true) { await see(); tap() }", options())
      await Promise.resolve()
      const exchanged = runtime.exchange([frame(0)])
      const [status, actions] = await withTimeout(Promise.all([started, exchanged]), 1500)
      expect(status.state).toBe("running")
      expect(actionsFor(actions).tapped).toBe(1)
    }))
})
