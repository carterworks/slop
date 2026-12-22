import { describe, expect, it } from "vitest"
import { createBotRuntime } from "../../src/bots/index.ts"
import type { BotFrame } from "../../src/bots/types.ts"

const BOTS = 64
const EXCHANGES = 300
const RUNS = 3

/** One realistic poll: read the observation, do a little arithmetic, tap, and log every time. */
const SOURCE = `
  while (true) {
    const s = await see()
    let y = 0
    for (let i = 0; i < 24; i++) y += i
    if (s.t >= 0) tap("a")
    if (y > 1000) log(y)
  }
`

const makeFrames = (t: number): readonly BotFrame[] => {
  const frames: BotFrame[] = []
  for (let i = 0; i < BOTS; i++) {
    frames.push({ deviceId: `device-${i}`, observation: { phase: "game", t }, budgetMs: 4 })
  }
  return frames
}

interface BenchHost {
  readonly performance: { now(): number }
  readonly console: { info(message: string): void }
}

const host = globalThis as unknown as BenchHost
const now = (): number => host.performance.now()

const median = (values: readonly number[]): number => {
  const sorted = values.toSorted((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 0 ? ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2 : (sorted[middle] ?? 0)
}

describe("bot exchange performance", () => {
  it("averages at most 1.5 ms per exchange for 64 bots", { timeout: 60_000 }, async () => {
    const runtime = createBotRuntime()
    try {
      const options = { sdk: [], seed: 1, buttons: ["a", "b"] }
      for (let i = 0; i < BOTS; i++) {
        const status = await runtime.start(`device-${i}`, SOURCE, options)
        if (status.state !== "running") throw new Error(`bot ${i} did not start: ${status.error}`)
      }

      for (let i = 0; i < 40; i++) await runtime.exchange(makeFrames(i / 10))

      const samples: number[] = []
      for (let run = 0; run < RUNS; run++) {
        const frames = makeFrames(run / 10)
        const started = now()
        for (let i = 0; i < EXCHANGES; i++) await runtime.exchange(frames)
        samples.push((now() - started) / EXCHANGES)
      }

      const average = median(samples)
      host.console.info(
        `64-bot exchange: ${samples.map((sample) => sample.toFixed(3)).join(", ")} ms -> median ${average.toFixed(3)} ms`,
      )
      expect(average).toBeLessThanOrEqual(1.5)
    } finally {
      await runtime.dispose()
    }
  })
})
