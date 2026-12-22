import { describe, expect, it } from "vitest"
import { seedFrom } from "../../lib/rng.ts"
import { advance } from "../contract.ts"
import { popblock, type PopState } from "./model.ts"

const seed = seedFrom(1234)

const firstOf = (s: PopState, kind: string) => {
  let st = s
  for (let i = 0; i < 400; i++) {
    const p = st.popups.find((x) => x.kind === kind)
    if (p) return [st, p] as const
    st = advance(popblock, st, 50)
    st = st.popups.reduce(
      (acc, x) => (x.kind === kind ? acc : popblock.act(acc, { close: x.id })),
      st,
    )
  }
  throw new Error(`no ${kind} spawned`)
}

describe("popblock", () => {
  it("pays for closing an ad", () => {
    const [s, ad] = firstOf(popblock.init(seed), "ad")
    const after = popblock.act(s, { close: ad.id })
    expect(after.score).toBeGreaterThan(s.score)
    expect(after.popups.some((p) => p.id === ad.id)).toBe(false)
  })

  it("punishes the fake alert's [x] with two more ads", () => {
    const [s, fake] = firstOf(popblock.init(seed), "fake")
    const after = popblock.act(s, { close: fake.id })
    expect(after.score).toBe(s.score)
    expect(after.popups.length).toBe(s.popups.length + 1)
    expect(after.streak).toBe(0)
  })

  it("pays for clicking a bonus or a fake's Cancel", () => {
    for (const kind of ["bonus", "fake"]) {
      const [s, p] = firstOf(popblock.init(seed), kind)
      expect(popblock.act(s, { click: p.id }).score).toBeGreaterThan(s.score)
    }
  })

  it("multiplies ignored pop-ups until the RAM runs out", () => {
    const s = advance(popblock, popblock.init(seed), 40_000)
    expect(s.lives).toBe(0)
    expect(popblock.finished(s)).toBe(true)
  })

  it("plays the same with one big tick or many small ones", () => {
    const big = popblock.tick(popblock.init(seed), 6_000)
    const small = advance(popblock, popblock.init(seed), 6_000)
    expect(popblock.view(big)).toEqual(popblock.view(small))
  })
})
