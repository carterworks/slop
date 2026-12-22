import { describe, expect, it } from "vitest"
import { decide, type Program } from "../blocks.ts"
import { blocks, type Memory } from "./blocks.ts"

const H = "hidden"
const M = "matched"

const view = (cards: string[], opts: { board?: number; msLeft?: number; lag?: number } = {}) => ({
  msLeft: opts.msLeft ?? 50_000,
  lag: opts.lag ?? 100,
  board: opts.board ?? 1,
  cards: [...cards, ...Array<string>(16 - cards.length).fill(H)],
})
type View = ReturnType<typeof view>

const memoryApi = blocks.memory!
const watch = (...views: View[]): Memory =>
  views.reduce((m, v) => memoryApi.observe(v, m), memoryApi.init())

const rule = (block: string, params: Record<string, string> = {}, timing = "now") => ({
  when: { block, params },
  do: { block: "flip", params: { timing } },
})
const step = (program: Program, v: View, m: Memory) => decide(blocks, program, v, m).step
const fires = (program: Program, v: View, m: Memory) => decide(blocks, program, v, m).rule !== null

describe("memory blocks: remembering", () => {
  it("remembers the cards it has seen face up, oldest first", () => {
    const m = watch(view([H, "cd"]), view(["disk", "cd"]), view([]))
    expect(m.seen).toEqual([
      { card: 1, symbol: "cd" },
      { card: 0, symbol: "disk" },
    ])
  })

  it("moves a card it sees again to the front of its memory", () => {
    const m = watch(view(["disk"]), view(["disk", "cd"]), view([]), view(["disk"]))
    expect(m.seen.map((s) => s.card)).toEqual([1, 0])
  })

  it("forgets cards once they're matched", () => {
    const m = watch(view(["disk"]), view(["disk", H, "disk"]), view([M, H, M]))
    expect(m.seen).toEqual([])
  })

  it("forgets everything on a new board", () => {
    const m = watch(view(["disk"]), view(["disk", "cd"]), view([], { board: 2 }))
    expect(m.seen).toEqual([])
    expect(m.last).toBe(-1)
    expect(m.board).toBe(2)
  })

  it("knows which card turned up last", () => {
    expect(watch(view([H, H, "disk"]), view([H, "cd", "disk"])).last).toBe(1)
  })

  it("notes when a wrong pair first showed, and keeps that time while it stays up", () => {
    const m = watch(
      view(["disk"], { msLeft: 9_000 }),
      view(["disk", "cd"], { msLeft: 8_000 }),
      view(["disk", "cd"], { msLeft: 7_800 }),
    )
    expect(m.upAt).toBe(8_000)
    expect(memoryApi.observe(view([]), m).upAt).toBeNull()
  })
})

describe("memory blocks: picking a card", () => {
  it("goes down the line", () => {
    const m = watch(view([H, "disk"]), view([]))
    expect(step([rule("hidden")], view([]), m)).toEqual({ act: ["flip", 2] })
  })

  it("wraps back to the start of the line", () => {
    const cards = [...Array<string>(15).fill(H), "disk"]
    expect(step([rule("hidden")], view(cards), watch(view(cards)))).toEqual({ act: ["flip", 0] })
  })

  it("flips the twin of the card that's up when it remembers it", () => {
    const m = watch(view([H, H, "cd"]), view([]), view(["cd"]))
    expect(step([rule("twin", { span: "2" })], view(["cd"]), m)).toEqual({ act: ["flip", 2] })
  })

  it("only remembers as far back as its span", () => {
    const views = [
      view([H, H, "cd"]),
      view([H, H, "cd", "disk"]),
      view([]),
      view([H, H, H, H, "globe"]),
      view([H, H, H, H, "globe", "modem"]),
      view([]),
      view(["cd"]),
    ]
    const m = watch(...views)
    const now = views.at(-1)!
    expect(fires([rule("twin", { span: "2" })], now, m)).toBe(false)
    expect(fires([rule("twin", { span: "4" })], now, m)).toBe(true)
    expect(fires([rule("twin", { span: "board" })], now, m)).toBe(true)
  })

  it("has no twin to pick when it hasn't seen one", () => {
    expect(fires([rule("twin", { span: "board" })], view(["cd"]), watch(view(["cd"])))).toBe(false)
  })
})

describe("memory blocks: flipping", () => {
  it("won't flip right away while a wrong pair is showing", () => {
    const v = view(["disk", "cd"])
    expect(fires([rule("hidden")], v, watch(v))).toBe(false)
  })

  it("waits for a wrong pair to turn back, then flips one lag early so it lands just after", () => {
    const program = [rule("hidden", {}, "early")]
    const up = view(["disk", "cd"], { msLeft: 10_000, lag: 450 })
    const m = watch(view(["disk"], { msLeft: 10_100, lag: 450 }), up)
    expect(step(program, up, m)).toEqual({ wait: 100 })
    const later = view(["disk", "cd"], { msLeft: 9_900, lag: 450 })
    expect(step(program, later, memoryApi.observe(later, m))).toEqual({ act: ["flip", 2] })
  })
})
