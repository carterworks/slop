import { describe, expect, it } from "vitest"
import {
  badgesFor,
  cashOutBreakdown,
  GAME_META,
  isGameId,
  matchesCategory,
  memberNumber,
  memberSince,
  memberSinceTick,
  playerHandle,
  rankedPlayers,
  starGlyphs,
} from "./data.ts"

describe("cash-out math", () => {
  it("takes a 5% fee rounded to cents", () => {
    expect(cashOutBreakdown(2)).toEqual({ amount: 2, fee: 0.1, net: 1.9 })
    expect(cashOutBreakdown(10)).toEqual({ amount: 10, fee: 0.5, net: 9.5 })
    expect(cashOutBreakdown(2.55)).toEqual({ amount: 2.55, fee: 0.13, net: 2.42 })
  })

  it("never produces a negative or fractional-cent result", () => {
    for (const amount of [0, 2.01, 3.33, 99.99, 1234.56]) {
      const split = cashOutBreakdown(amount)
      expect(split.amount).toBeGreaterThanOrEqual(0)
      expect(split.fee).toBeGreaterThanOrEqual(0)
      expect(split.net).toBeGreaterThanOrEqual(0)
      expect(Math.round(split.net * 100)).toBe(Math.round((split.amount - split.fee) * 100))
      expect(Math.round(split.fee * 100)).toBe(split.fee * 100)
    }
  })

  it("survives nonsense input", () => {
    expect(cashOutBreakdown(Number.NaN)).toEqual({ amount: 0, fee: 0, net: 0 })
    expect(cashOutBreakdown(-5)).toEqual({ amount: 0, fee: 0, net: 0 })
  })
})

describe("portal players", () => {
  it("ranks the player by earnings and marks them", () => {
    const low = rankedPlayers("newbie", 0)
    const you = low.find((player) => player.you)
    expect(you?.name).toBe("newbie")
    expect(low.at(-1)?.you).toBe(true)

    const high = rankedPlayers("whale", 9999)
    expect(high[0]).toEqual({ name: "whale", weekly: 9999, you: true })
  })

  it("returns a bounded, sorted board", () => {
    const board = rankedPlayers("someone", 220)
    expect(board.length).toBeLessThanOrEqual(8)
    for (let index = 1; index < board.length; index++) {
      expect(board[index - 1]!.weekly).toBeGreaterThanOrEqual(board[index]!.weekly)
    }
    expect(board.filter((player) => player.you)).toHaveLength(1)
  })
})

describe("badges", () => {
  it("earns First Blood on the first paid ad and Payday after a cash-out lands", () => {
    const first = badgesFor({ ads: 1, cash: 0, ownedGames: 1, extension: false, siteBalance: 0 })
    expect(first.find((badge) => badge.id === "first-blood")?.earned).toBe(true)
    expect(first.find((badge) => badge.id === "payday")?.earned).toBe(false)

    const paid = badgesFor({ ads: 4, cash: 1.9, ownedGames: 2, extension: true, siteBalance: 120 })
    expect(paid.every((badge) => badge.earned)).toBe(true)
  })
})

describe("portal copy helpers", () => {
  it("filters by tab", () => {
    expect(matchesCategory(GAME_META.hop, "hot")).toBe(true)
    expect(matchesCategory(GAME_META.stack, "hot")).toBe(true)
    expect(matchesCategory(GAME_META.stack, "new")).toBe(true)
    expect(matchesCategory(GAME_META.stack, "action")).toBe(false)
    expect(matchesCategory(GAME_META.lanes, "action")).toBe(true)
    expect(matchesCategory(GAME_META.catch, "paid")).toBe(false)
  })

  it("derives stable profile trivia from the email", () => {
    expect(memberSince("pcfan2008@zoomail.net")).toBe(memberSince("pcfan2008@zoomail.net"))
    expect(memberNumber("pcfan2008@zoomail.net")).toMatch(/^PC-\d{8}$/)
    expect(memberSinceTick("pcfan2008@zoomail.net")).toBe(memberSinceTick("pcfan2008@zoomail.net"))
    expect(memberSinceTick("pcfan2008@zoomail.net")).toBeGreaterThanOrEqual(120)
    expect(playerHandle("pcfan2008@zoomail.net")).toBe("pcfan2008")
    expect(playerHandle(null)).toBe("guest_1337")
  })

  it("draws five stars", () => {
    expect(starGlyphs(4.6)).toBe("★★★★★")
    expect(starGlyphs(3.5)).toBe("★★★★☆")
    expect(starGlyphs(0)).toBe("☆☆☆☆☆")
  })

  it("knows its game ids", () => {
    expect(isGameId("hop")).toBe(true)
    expect(isGameId("poker")).toBe(false)
  })
})
