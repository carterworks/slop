import { describe, expect, it } from "vitest"
import { gameStamp, timeAgo } from "./time.ts"

const SECOND = 60
const MINUTE = 60 * SECOND

describe("game-time mail labels", () => {
  it("counts from the sim tick, not a wall clock", () => {
    expect(timeAgo(MINUTE * 10, MINUTE * 10)).toBe("just now")
    expect(timeAgo(0, SECOND * 30)).toBe("just now")
    expect(timeAgo(0, MINUTE)).toBe("1 min ago")
    expect(timeAgo(0, MINUTE * 12)).toBe("12 min ago")
    expect(timeAgo(0, MINUTE * 60 * 3)).toBe("3 h ago")
    expect(timeAgo(0, MINUTE * 60 * 24 * 2)).toBe("2 d ago")
  })

  it("never shows a negative age after a save is reloaded", () => {
    expect(timeAgo(MINUTE * 15, MINUTE * 2)).toBe("just now")
  })

  it("formats a stable stamp for the message header", () => {
    expect(gameStamp(0)).toBe("00:00")
    expect(gameStamp(MINUTE * (9 * 60 + 41))).toBe("09:41")
  })
})
