import { describe, expect, it } from "vitest"
import { seedFrom } from "../../lib/rng.ts"
import { gradeOf, timing, type TimingState } from "./model.ts"

describe("timing", () => {
  it("grades the needle against the zone", () => {
    const zone = { start: 0.4, end: 0.6 }
    expect(gradeOf(0.5, zone)).toBe("perfect")
    expect(gradeOf(0.42, zone)).toBe("good")
    expect(gradeOf(0.7, zone)).toBe("miss")
  })

  it("bounces the needle inside the track even with huge dt", () => {
    const s: TimingState = timing.tick(timing.init(seedFrom(1)), 123_456)
    expect(s.needle).toBeGreaterThanOrEqual(0)
    expect(s.needle).toBeLessThanOrEqual(1)
  })
})
