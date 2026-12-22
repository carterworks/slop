import { describe, expect, it } from "vitest"
import { seedFrom } from "../../lib/rng.ts"
import { advance } from "../contract.ts"
import { memory, type MemoryState } from "./model.ts"

const seed = seedFrom(1234)

describe("memory", () => {
  it("clears a board with perfect recall and deals a new one", () => {
    let s: MemoryState = memory.init(seed)
    const bySymbol = new Map<string, number[]>()
    s.cards.forEach((c, i) => bySymbol.set(c.symbol, [...(bySymbol.get(c.symbol) ?? []), i]))
    for (const [a, b] of bySymbol.values()) {
      s = memory.act(s, { flip: a ?? 0 })
      s = memory.act(s, { flip: b ?? 0 })
    }
    expect(s.board).toBe(2)
    expect(s.score).toBe(8 * 40 + 150)
  })

  it("hides a mismatched pair after the reveal delay", () => {
    let s: MemoryState = memory.init(seed)
    const first = 0
    const other = s.cards.findIndex((c, i) => i !== first && c.symbol !== s.cards[first]?.symbol)
    s = memory.act(memory.act(s, { flip: first }), { flip: other })
    expect(s.peek.kind).toBe("two")
    s = advance(memory, s, 1000)
    expect(s.peek.kind).toBe("none")
  })
})
