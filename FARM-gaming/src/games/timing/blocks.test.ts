import { describe, expect, it } from "vitest"
import { advance } from "../contract.ts"
import { seedFrom } from "../../lib/rng.ts"
import { blocks, msUntil, needleAfter, type View } from "./blocks.ts"
import { timing } from "./model.ts"

const view = (over: Partial<View> = {}): View => ({
  msLeft: 30_000,
  lag: 100,
  needle: 0.5,
  direction: 1,
  speed: 1,
  zone: { start: 0.4, end: 0.6 },
  ...over,
})

describe("needleAfter", () => {
  it("matches the model, bounces included", () => {
    let s = timing.init(seedFrom(7))
    for (const ms of [0, 120, 700, 1900, 2600]) {
      s = advance(timing, s, 333)
      const after = advance(timing, s, ms)
      expect(needleAfter(s.needle, s.direction, s.speed, ms)).toBeCloseTo(after.needle, 6)
    }
  })

  it("bounces off the right end", () => {
    expect(needleAfter(0.9, 1, 1, 300)).toBeCloseTo(0.8)
  })
})

describe("msUntil", () => {
  it("is the straight run when the needle is heading for the target", () => {
    expect(msUntil(0.2, 1, 0.5, 0.7, 0)).toBeCloseTo(1000)
  })

  it("follows the bounce when the target is behind", () => {
    expect(msUntil(0.6, 1, 1, 0.4, 0)).toBeCloseTo(1000)
  })

  it("skips a pass that comes too soon", () => {
    expect(msUntil(0.45, 1, 1, 0.5, 100)).toBeCloseTo(1050)
  })
})

describe("timing blocks", () => {
  const { landing, needle } = blocks.conditions
  const { lineUp } = blocks.actions

  it("reads where the needle is now", () => {
    expect(needle!.test(view({ needle: 0.45 }), { where: "near" }, undefined)).not.toBeNull()
    expect(needle!.test(view({ needle: 0.3 }), { where: "green" }, undefined)).toBeNull()
  })

  it("sees the needle coming up on the middle, not leaving it", () => {
    const coming = { where: "coming" }
    expect(needle!.test(view({ needle: 0.46, direction: 1 }), coming, undefined)).not.toBeNull()
    expect(needle!.test(view({ needle: 0.46, direction: -1 }), coming, undefined)).toBeNull()
    expect(needle!.test(view({ needle: 0.54, direction: -1 }), coming, undefined)).not.toBeNull()
  })

  it("predicts where a stop lands after the lag", () => {
    const v = view({ needle: 0.3, speed: 1, lag: 200 })
    expect(landing!.test(v, { where: "perfect" }, undefined)).not.toBeNull()
    expect(needle!.test(v, { where: "green" }, undefined)).toBeNull()
  })

  it("waits so the stop lands dead center", () => {
    const v = view({ needle: 0.1, speed: 0.5, lag: 200 })
    expect(lineUp!.run(v, {}, undefined, undefined)).toEqual({ wait: 600 })
  })
})
