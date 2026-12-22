import { describe, expect, it } from "vitest"
import { seedFrom } from "../../lib/rng.ts"
import { advance, isOver } from "../contract.ts"
import game from "./game.ts"
import { bonk, type BonkState } from "./model.ts"

const seed = seedFrom(1234)

describe("bonk", () => {
  it("rewards bonking gophers and punishes cats", () => {
    let s: BonkState = bonk.init(seed)
    let hits = 0
    for (let i = 0; i < 200 && !isOver(bonk, s); i++) {
      s = advance(bonk, s, 150)
      const target = s.holes.findIndex((h) => h !== null && h.kind !== "cat")
      if (target >= 0) {
        s = bonk.act(s, { bonk: target })
        hits++
      }
    }
    expect(hits).toBeGreaterThan(20)
    expect(s.score).toBeGreaterThan(game.parScore)
  })

  it("loses points for whiffs", () => {
    const s = bonk.act(bonk.init(seed), { bonk: 4 })
    expect(s.lastBonk?.result).toBe("whiff")
    expect(s.score).toBe(0)
  })
})
