import { afterEach, describe, expect, it } from "vitest"
import { createBotRuntime } from "../../src/bots/index.ts"
import type { BotActions, BotFrame, BotRuntime } from "../../src/bots/types.ts"

/**
 * A Workers-style runtime can install a monotonic "fuel clock" for performance.now() (frozen wall
 * time that advances at least 2 µs per call). These tests install the same shape of clock after the
 * runtime module has loaded, so a cached function reference would show up as real-clock behaviour.
 */

interface ClockHost {
  readonly performance: { now(): number }
}

const clockHost = globalThis as unknown as ClockHost
const realNow = clockHost.performance.now.bind(clockHost.performance)
let restore: (() => void) | null = null

const installClock = (stepMs = 0.002): void => {
  let value = realNow()
  clockHost.performance.now = () => {
    const current = value
    value += stepMs
    return current
  }
  restore = () => {
    clockHost.performance.now = realNow
  }
}

afterEach(() => {
  restore?.()
  restore = null
})

const frame = (t: number, budgetMs = 50): BotFrame => ({
  deviceId: "d1",
  observation: { phase: "game", t },
  budgetMs,
})

const options = { sdk: [], seed: 1, buttons: ["a", "b"] }

const actionsFor = (map: ReadonlyMap<string, BotActions>): BotActions => {
  const actions = map.get("d1")
  if (actions === undefined) throw new Error("no actions for d1")
  return actions
}

const withRuntime = async (
  watchdogMs: number | undefined,
  run: (runtime: BotRuntime) => Promise<void>,
): Promise<void> => {
  const runtime = createBotRuntime(watchdogMs === undefined ? {} : { watchdogMs })
  try {
    await run(runtime)
  } finally {
    await runtime.dispose()
  }
}

describe("fake monotonic clock", () => {
  it("measures a budget against the clock as it is when the exchange runs", () =>
    withRuntime(undefined, async (runtime) => {
      installClock()
      await runtime.start("d1", "while (true) { await see(); tap() }", options)

      const roomy = actionsFor(await runtime.exchange([frame(0, 50)]))
      expect(roomy.lagged).toBe(false)
      expect(roomy.tapped).toBe(1)

      const tiny = actionsFor(await runtime.exchange([frame(0.1, 0.001)]))
      expect(tiny.lagged).toBe(true)
      expect(tiny.tapped).toBe(1)
    }))

  it("reads the clock on every call, not once at start", () =>
    withRuntime(undefined, async (runtime) => {
      installClock()
      await runtime.start("d1", "while (true) { await see(); tap() }", options)
      expect(actionsFor(await runtime.exchange([frame(0, 50)])).lagged).toBe(false)

      // Returns 0 for the exchange start, then jumps a second; only a runtime reading this
      // function now (not a reference cached earlier) sees the frame as over budget.
      let calls = 0
      clockHost.performance.now = () => {
        calls += 1
        return calls === 1 ? 0 : 1000
      }
      expect(actionsFor(await runtime.exchange([frame(0.1, 50)])).lagged).toBe(true)
    }))

  it("force-settles a bot that blocks the loop past its budget when the clock barely moves", () =>
    withRuntime(undefined, async (runtime) => {
      installClock()
      await runtime.start("d1", "while (true) { await see(); for (let i = 0; i < 20000000; i++) {} tap() }", options)

      const started = Date.now()
      const actions = actionsFor(await runtime.exchange([frame(0, 1)]))
      expect(actions.lagged).toBe(true)
      expect(Date.now() - started).toBeLessThan(2000)
    }))

  it("runs the watchdog on the fake clock even though the clock is behind the timer", () =>
    withRuntime(40, async (runtime) => {
      installClock()
      const started = Date.now()
      const status = await runtime.start("d1", "while (true) {}", options)
      expect(status.state).toBe("crashed")
      expect(status.error).toMatch(/watchdog/)
      expect(Date.now() - started).toBeLessThan(2000)
    }))
})
