import { describe, expect, it } from "vitest"
import { decide, type Program } from "../blocks.ts"
import { blocks } from "./blocks.ts"
import type { Kind } from "./model.ts"

const popup = (id: number, kind: Kind, msLeft: number) => ({
  id,
  kind,
  title: "",
  slot: id,
  corner: "tl",
  msLeft,
})

const view = {
  msLeft: 30_000,
  lag: 450,
  popups: [
    popup(1, "ad", 2000),
    popup(2, "fake", 300),
    popup(3, "bonus", 900),
    popup(4, "ad", 800),
  ],
}

const pick = (when: Record<string, string>, act = "close", v = view) => {
  const program: Program = [
    { when: { block: "popup", params: when }, do: { block: act, params: {} } },
  ]
  return decide(blocks, program, v, undefined).step
}

describe("popblock blocks", () => {
  it("picks the oldest pop-up of a kind", () => {
    expect(pick({ kind: "any", which: "oldest" })).toEqual({ act: ["close", 1] })
    expect(pick({ kind: "bonus", which: "oldest" }, "click")).toEqual({ act: ["click", 3] })
  })

  it("picks the one leaving soonest", () => {
    expect(pick({ kind: "any", which: "soonest" })).toEqual({ act: ["close", 2] })
    expect(pick({ kind: "ad", which: "soonest" })).toEqual({ act: ["close", 4] })
  })

  it("skips pop-ups that will be gone before the bot's action lands", () => {
    expect(pick({ kind: "any", which: "reachable" })).toEqual({ act: ["close", 4] })
    expect(pick({ kind: "fake", which: "reachable" })).toEqual({ wait: 50 })
  })

  it("uses the right button for each kind", () => {
    const right = (kind: string) => pick({ kind, which: "oldest" }, "handle")
    expect(right("ad")).toEqual({ act: ["close", 1] })
    expect(right("fake")).toEqual({ act: ["click", 2] })
    expect(right("bonus")).toEqual({ act: ["click", 3] })
  })

  it("knows when the desktop is clear", () => {
    const program: Program = [
      { when: { block: "clear", params: {} }, do: { block: "wait", params: { ms: "16" } } },
    ]
    expect(decide(blocks, program, view, undefined).rule).toBeNull()
    expect(decide(blocks, program, { ...view, popups: [] }, undefined).rule).toBe(0)
  })
})
