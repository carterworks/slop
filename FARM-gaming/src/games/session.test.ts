import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createActor } from "xstate"
import { seedFrom } from "../lib/rng.ts"
import { answerOf, NEXT_QUESTION_MS, type MathState } from "./math/model.ts"
import { COUNTDOWN_FROM, COUNTDOWN_STEP_MS, sessionMachine } from "./session.ts"

function start(game: "math" | "bonk" = "math") {
  const finished: number[] = []
  const actor = createActor(sessionMachine, {
    input: { game, seed: () => seedFrom(99), onFinish: (score) => finished.push(score) },
  })
  actor.start()
  const snap = () => actor.getSnapshot()
  const countOut = () => vi.advanceTimersByTime(COUNTDOWN_FROM * COUNTDOWN_STEP_MS)
  return { actor, snap, finished, countOut }
}

describe("game session machine", () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it("starts on the title card and ignores input there", () => {
    const t = start()
    expect(t.snap().matches("title")).toBe(true)
    t.actor.send({ type: "ACT", action: { pick: 0 } })
    t.actor.send({ type: "TICK", dt: 5_000 })
    expect(t.snap().matches("title")).toBe(true)
    expect((t.snap().context.play.state as MathState).t).toBe(0)
  })

  it("counts down 3, 2, 1 and then plays", () => {
    const t = start()
    t.actor.send({ type: "START" })
    expect(t.snap().matches("countdown")).toBe(true)
    expect(t.snap().context.count).toBe(3)
    vi.advanceTimersByTime(COUNTDOWN_STEP_MS)
    expect(t.snap().context.count).toBe(2)
    vi.advanceTimersByTime(COUNTDOWN_STEP_MS)
    expect(t.snap().context.count).toBe(1)
    t.actor.send({ type: "TICK", dt: 500 })
    expect((t.snap().context.play.state as MathState).t).toBe(0)
    vi.advanceTimersByTime(COUNTDOWN_STEP_MS)
    expect(t.snap().matches("playing")).toBe(true)
  })

  it("applies ticks and actions through the model while playing", () => {
    const t = start()
    t.actor.send({ type: "START" })
    t.countOut()
    t.actor.send({ type: "TICK", dt: 250 })
    const play = t.snap().context.play
    const state = play.state as MathState
    expect(state.t).toBe(250)
    const pick = state.problem.choices.indexOf(answerOf(state.problem))
    t.actor.send({ type: "ACT", action: { pick } })
    expect((t.snap().context.play.state as MathState).score).toBeGreaterThan(0)
  })

  it("ends when the clock runs out and reports the score exactly once", () => {
    const t = start("bonk")
    t.actor.send({ type: "START" })
    t.countOut()
    for (let i = 0; i < 400; i++) t.actor.send({ type: "TICK", dt: 100 })
    expect(t.snap().matches("over")).toBe(true)
    t.actor.send({ type: "TICK", dt: 100 })
    t.actor.send({ type: "ACT", action: { bonk: 0 } })
    expect(t.finished).toEqual([(t.snap().context.play.state as MathState).score])
  })

  it("ends early when the model says so", () => {
    const t = start()
    t.actor.send({ type: "START" })
    t.countOut()
    for (let i = 0; i < 5; i++) {
      const state = t.snap().context.play.state as MathState
      const wrong = state.problem.choices.findIndex((c) => c !== answerOf(state.problem))
      t.actor.send({ type: "ACT", action: { pick: wrong } })
      t.actor.send({ type: "TICK", dt: NEXT_QUESTION_MS })
    }
    expect(t.snap().matches("over")).toBe(true)
    expect(t.finished).toHaveLength(1)
  })

  it("plays again with a fresh board and reports once per round", () => {
    const t = start()
    t.actor.send({ type: "START" })
    t.countOut()
    t.actor.send({ type: "TICK", dt: 100_000 })
    expect(t.snap().matches("over")).toBe(true)
    t.actor.send({ type: "AGAIN" })
    expect(t.snap().matches("countdown")).toBe(true)
    expect(t.snap().context.count).toBe(3)
    expect((t.snap().context.play.state as MathState).t).toBe(0)
    t.countOut()
    t.actor.send({ type: "TICK", dt: 100_000 })
    expect(t.finished).toHaveLength(2)
  })
})
