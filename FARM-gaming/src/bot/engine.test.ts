import { describe, expect, it } from "vitest"
import type { Program } from "../games/blocks.ts"
import { gameById } from "../games/registry.ts"
import { seedFrom } from "../lib/rng.ts"
import { instantSleep, playBotGame } from "./engine.ts"

const seed = seedFrom(42)
const rule = (when: string, params: Record<string, string>, act: string, actParams = {}) => ({
  when: { block: when, params },
  do: { block: act, params: actParams },
})

const play = (program: Program, logs: string[] = [], actLagMs = 35) =>
  playBotGame(
    { game: "bonk", program, spec: { actLagMs, speed: 1 }, seed },
    { sleep: instantSleep, onLog: (l) => logs.push(l) },
  )

describe("bot engine", () => {
  it("plays a whole game with a game's starter rules", async () => {
    const r = await play(gameById("bonk").bot.starter)
    expect(r.kind).toBe("finished")
  })

  it("an empty program just waits out the clock", async () => {
    const r = await play([])
    expect(r).toEqual({ kind: "finished", score: 0, actions: 0 })
  })

  it("logs how often each rule fired", async () => {
    const logs: string[] = []
    await play(
      [
        rule("critter", { kind: "gopher", which: "first" }, "bonk"),
        rule("always", {}, "wait", { ms: "50" }),
      ],
      logs,
    )
    expect(logs.at(-1)).toMatch(/^rule 1 x\d+, rule 2 x\d+$/)
  })

  it("takes the game's real time, at the bot's speed, whatever the rules do", async () => {
    let slept = 0
    await playBotGame(
      { game: "bonk", program: [], spec: { actLagMs: 35, speed: 2 }, seed },
      { sleep: async (ms) => void (slept += ms) },
    )
    expect(slept).toBe(gameById("bonk").model.durationMs / 2)
  })

  it("lands each action one Reflex lag after it decides", async () => {
    const frames: number[] = []
    await playBotGame(
      {
        game: "bonk",
        program: [rule("critter", { kind: "any", which: "first" }, "bonk")],
        spec: { actLagMs: 450, speed: 1 },
        seed,
      },
      { sleep: instantSleep, onFrame: (f) => frames.push(f.timeLeft) },
    )
    const steps = frames.slice(1).map((t, i) => (frames[i] ?? 0) - t)
    expect(steps.filter((s) => s !== 50 && s !== 16)).toContain(450)
  })

  it("stops when aborted", async () => {
    const controller = new AbortController()
    const r = await playBotGame(
      { game: "bonk", program: [], spec: { actLagMs: 35, speed: 1 }, seed },
      {
        signal: controller.signal,
        sleep: (_ms, signal) =>
          new Promise((resolve, reject) => {
            controller.abort()
            if (signal.aborted) reject(new DOMException("aborted", "AbortError"))
            else resolve()
          }),
      },
    )
    expect(r).toMatchObject({ kind: "failed", error: { kind: "Aborted" } })
  })
})
