import { describe, expect, it } from "vitest"
import { decide, type Program } from "../blocks.ts"
import { blocks, type View } from "./blocks.ts"

const view: View = {
  msLeft: 30_000,
  lag: 100,
  strikesLeft: 5,
  msToNext: 0,
  question: { a: 7, b: 3, op: "-" },
  choices: [11, 21, 4, 5],
}

const rule = (when: string, wp: Record<string, string>, act: string, ap = {}) => ({
  when: { block: when, params: wp },
  do: { block: act, params: ap },
})
const step = (program: Program, v: View = view) => decide(blocks, program, v, undefined)

describe("math blocks", () => {
  it("works out the answer for every op", () => {
    const workItOut = [rule("question", { op: "any" }, "answer", { how: "work" })]
    expect(step(workItOut).step).toEqual({ act: ["pick", 2] })
    const times: View = { ...view, question: { a: 7, b: 3, op: "x" } }
    expect(step(workItOut, times).step).toEqual({ act: ["pick", 1] })
  })

  it("moves on when the sum it did isn't one of the choices", () => {
    const program = [
      rule("question", { op: "any" }, "answer", { how: "add" }),
      rule("question", { op: "any" }, "guess", { which: "biggest" }),
    ]
    expect(step(program)).toEqual({ step: { act: ["pick", 1] }, rule: 1 })
  })

  it("only matches the op it asks for", () => {
    const plus = [rule("question", { op: "+" }, "answer", { how: "add" })]
    expect(step(plus).rule).toBeNull()
  })

  it("sees a question once an answer sent now would land after the pause", () => {
    const program = [rule("question", { op: "any" }, "answer", { how: "work" })]
    expect(step(program, { ...view, msToNext: 100 }).rule).toBe(0)
    expect(step(program, { ...view, msToNext: 101 }).rule).toBeNull()
  })

  it("waits for the next question just long enough for the answer to land as it shows", () => {
    const program = [rule("always", {}, "waitNext")]
    expect(step(program, { ...view, msToNext: 350 }).step).toEqual({ wait: 250 })
    expect(step(program, { ...view, msToNext: 80 }).rule).toBeNull()
  })

  it("knows when one more wrong answer ends the game", () => {
    const program = [rule("lastStrike", {}, "wait", { ms: "16" })]
    expect(step(program).rule).toBeNull()
    expect(step(program, { ...view, strikesLeft: 1 }).rule).toBe(0)
  })
})
