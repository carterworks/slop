import { describe, expect, it } from "vitest"
import { seedFrom } from "../../lib/rng.ts"
import { advance } from "../contract.ts"
import { answerOf, math, NEXT_QUESTION_MS, type MathState } from "./model.ts"

const seed = seedFrom(1234)

describe("math", () => {
  it("always has exactly one correct choice", () => {
    let s: MathState = math.init(seed)
    for (let i = 0; i < 50; i++) {
      const answer = answerOf(s.problem)
      expect(s.problem.choices.filter((c) => c === answer)).toHaveLength(1)
      s = math.act(advance(math, s, NEXT_QUESTION_MS), { pick: s.problem.choices.indexOf(answer) })
    }
    expect(s.solved).toBe(50)
  })

  it("ends after five wrong answers", () => {
    let s: MathState = math.init(seed)
    while (!math.finished(s)) {
      const wrong = s.problem.choices.findIndex((c) => c !== answerOf(s.problem))
      s = math.act(advance(math, s, NEXT_QUESTION_MS), { pick: wrong })
    }
    expect(s.wrong).toBe(5)
  })

  it("ignores answers while the next question is loading", () => {
    const s = math.act(math.init(seed), { pick: 0 })
    expect(math.act(s, { pick: 0 })).toBe(s)
  })
})
