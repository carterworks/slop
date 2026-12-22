import { describe, expect, it } from "vitest"
import type { GameView } from "@farm/sim"
import { formatSummary, summarize, toJson } from "../src/summary.ts"

const view = (overrides: Partial<GameView> = {}): GameView => ({
  tick: 3600,
  cash: 12.5,
  siteBalance: 4.25,
  lifetimeEarnings: 20,
  earningsPerMinute: 3,
  revenueHistory: [],
  rackSlots: 2,
  ipCapacity: 3,
  codeLimit: 600,
  sdk: [],
  devices: [
    {
      id: "personal",
      name: "Your tab",
      model: "personal",
      game: "hop",
      programId: null,
      status: "idle",
      score: 0,
      best: 0,
      sessions: 0,
      adsCompleted: 0,
      earnings: 0,
      earningsPerMinute: 0,
      suspicion: 0,
      resetTicksLeft: 0,
      bot: null,
    },
    {
      id: "burner-1",
      name: "Background Tab",
      model: "burner",
      game: "hop",
      programId: "p1",
      status: "idle",
      score: 0,
      best: 0,
      sessions: 0,
      adsCompleted: 0,
      earnings: 0,
      earningsPerMinute: 0,
      suspicion: 0,
      resetTicksLeft: 0,
      bot: null,
    },
  ],
  programs: [],
  ownedGames: ["hop"],
  ownedUpgrades: [],
  milestones: [],
  stats: { adsCompleted: 9, adsRejected: 0, sessions: 3, bestScores: { hop: 7, stack: 2 } },
  pendingCashOuts: [],
  account: {
    email: "player.one@zoomail.net",
    site: true,
    bank: { accountNumber: "1234567890" },
    bankLinked: true,
    extension: true,
  },
  inbox: [],
  unread: 0,
  bookmarks: ["zoomail", "playcash", "bank"],
  transactions: [],
  story: { beat: 10 },
  ...overrides,
})

describe("summarize", () => {
  it("counts purchased devices and keeps known best scores in catalog order", () => {
    const summary = summarize(view(), { wallMs: 60_000, ticks: 3600 })
    expect(summary.devices).toBe(1)
    expect(summary.bestScores).toEqual({ hop: 7, stack: 2 })
    expect(summary.simulatedMinutes).toBe(1)
    expect(summary.speed).toBe(1)
  })

  it("rounds nothing and reports zero speed when no wall time was measured", () => {
    const summary = summarize(view(), { wallMs: 0, ticks: 120 })
    expect(summary.cash).toBe(12.5)
    expect(summary.siteBalance).toBe(4.25)
    expect(summary.simulatedMinutes).toBeCloseTo(2 / 60)
    expect(summary.speed).toBe(0)
  })
})

describe("formatSummary", () => {
  it("renders a fixed table with money, scores and speed", () => {
    const text = formatSummary(summarize(view(), { wallMs: 60_000, ticks: 3600 }))
    expect(text).toContain("cash")
    expect(text).toContain("$12.50")
    expect(text).toContain("PlayCash")
    expect(text).toContain("$4.25")
    expect(text).toContain("hop 7 · stack 2")
    expect(text).toContain("1.0× realtime")
  })

  it("uses an em dash when no game has a score", () => {
    const empty = view({ stats: { adsCompleted: 0, adsRejected: 0, sessions: 0, bestScores: {} } })
    expect(formatSummary(summarize(empty, { wallMs: 1, ticks: 1 }))).toContain("best scores  —")
  })
})

describe("toJson", () => {
  it("is stable JSON for the same run", () => {
    const summary = summarize(view(), { wallMs: 1000, ticks: 3600 })
    expect(JSON.parse(toJson(summary))).toEqual(summary)
    expect(toJson(summary)).toBe(toJson(summarize(view(), { wallMs: 1000, ticks: 3600 })))
  })
})
