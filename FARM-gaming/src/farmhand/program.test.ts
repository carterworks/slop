import { expect, it } from "vitest"
import { blocks } from "../games/bonk/blocks.ts"
import type { Program } from "../games/blocks.ts"
import { addRule, moveRule, removeRule, setBlock, setParam } from "./program.ts"

const start: Program = [
  {
    when: { block: "critter", params: { kind: "any", which: "first" } },
    do: { block: "bonk", params: {} },
  },
  { when: { block: "always", params: {} }, do: { block: "wait", params: { ms: "400" } } },
]

it("adds a rule that just waits, at the end", () => {
  expect(addRule(start).at(-1)).toEqual({
    when: { block: "always", params: {} },
    do: { block: "wait", params: { ms: "50" } },
  })
})

it("moves and removes rules", () => {
  expect(moveRule(start, 1, 0).map((r) => r.when.block)).toEqual(["always", "critter"])
  expect(moveRule(start, 0, 5).map((r) => r.when.block)).toEqual(["always", "critter"])
  expect(removeRule(start, 0).map((r) => r.when.block)).toEqual(["always"])
})

it("switching a block picks each option's first choice the player has unlocked", () => {
  const p = setBlock(blocks, start, 1, "when", "critter", 0)
  expect(p[1]?.when).toEqual({ block: "critter", params: { kind: "any", which: "first" } })
  const q = setBlock(blocks, start, 0, "do", "wait", 0)
  expect(q[0]?.do).toEqual({ block: "wait", params: { ms: "16" } })
})

it("sets one option", () => {
  expect(setParam(start, 0, "when", "kind", "gopher")[0]?.when.params).toEqual({
    kind: "gopher",
    which: "first",
  })
})
