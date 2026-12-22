import { describe, expect, it } from "vitest"
import { checkProgram, decide, defineBlocks, option, programText, type Program } from "./blocks.ts"

type View = {
  msLeft: number
  lag: number
  critters: { hole: number; kind: string; msLeft: number }[]
}

const blocks = defineBlocks<View, { seen: number }>({
  memory: { init: () => ({ seen: 0 }), observe: (v, m) => ({ seen: m.seen + v.critters.length }) },
  conditions: {
    critter: {
      label: "a {kind} is up, pick {which}",
      tier: 0,
      picks: "critter",
      params: {
        kind: [
          option("any", "anything", 0),
          option("gopher", "gopher", 0),
          option("cat", "cat", 1),
        ],
        which: [
          option("first", "the first one", 0),
          option("soonest", "the one leaving soonest", 1),
        ],
      },
      test: (v, p) => {
        const found = v.critters.filter((c) => p.kind === "any" || c.kind === p.kind)
        if (p.which === "soonest") found.sort((a, b) => a.msLeft - b.msLeft)
        return found[0] ? { target: found[0] } : null
      },
    },
    seenLots: { label: "I've seen lots", tier: 2, test: (_v, _p, m) => (m.seen > 3 ? {} : null) },
  },
  actions: {
    bonk: {
      label: "bonk it",
      tier: 0,
      needsTarget: true,
      run: (_v, _p, target) => ({ act: ["bonk", (target as { hole: number }).hole] }),
    },
  },
})

const view: View = {
  msLeft: 9000,
  lag: 450,
  critters: [
    { hole: 1, kind: "cat", msLeft: 900 },
    { hole: 4, kind: "gopher", msLeft: 200 },
  ],
}
const rule = (when: string, params: Record<string, string>, act: string, actParams = {}) => ({
  when: { block: when, params },
  do: { block: act, params: actParams },
})

describe("rule programs", () => {
  it("fires the first rule that matches, top to bottom", () => {
    const program: Program = [
      rule("critter", { kind: "gopher", which: "first" }, "bonk"),
      rule("always", {}, "wait", { ms: "400" }),
    ]
    expect(decide(blocks, program, view, { seen: 0 })).toEqual({
      step: { act: ["bonk", 4] },
      rule: 0,
    })
    const empty = { ...view, critters: [] }
    expect(decide(blocks, program, empty, { seen: 0 })).toEqual({ step: { wait: 400 }, rule: 1 })
  })

  it("waits a moment when no rule matches", () => {
    expect(decide(blocks, [], view, { seen: 0 })).toEqual({ step: { wait: 50 }, rule: null })
  })

  it("lets an option change which thing a condition picks", () => {
    const soonest = [rule("critter", { kind: "any", which: "soonest" }, "bonk")]
    expect(decide(blocks, soonest, view, { seen: 0 }).step).toEqual({ act: ["bonk", 4] })
    const first = [rule("critter", { kind: "any", which: "first" }, "bonk")]
    expect(decide(blocks, first, view, { seen: 0 }).step).toEqual({ act: ["bonk", 1] })
  })

  it("has shared blocks: always, wait and time left", () => {
    const late = [rule("timeLeft", { s: "10" }, "wait", { ms: "16" })]
    expect(decide(blocks, late, view, { seen: 0 }).step).toEqual({ wait: 16 })
    expect(decide(blocks, late, { ...view, msLeft: 20_000 }, { seen: 0 }).rule).toBeNull()
  })

  it("rejects locked blocks and options, unknown blocks, too many rules, and 'it' with nothing picked", () => {
    const ok: Program = [rule("critter", { kind: "gopher", which: "first" }, "bonk")]
    expect(checkProgram(blocks, ok, { tier: 0, maxRules: 3 })).toEqual([])
    expect(
      checkProgram(blocks, [rule("critter", { kind: "cat", which: "first" }, "bonk")], {
        tier: 0,
        maxRules: 3,
      }),
    ).toEqual(['rule 1: "cat" needs Block Pack 1'])
    expect(
      checkProgram(blocks, [rule("seenLots", {}, "wait", { ms: "50" })], { tier: 1, maxRules: 3 }),
    ).toEqual(['rule 1: "I\'ve seen lots" needs Block Pack 2'])
    expect(checkProgram(blocks, [rule("nope", {}, "bonk")], { tier: 3, maxRules: 3 })[0]).toMatch(
      /unknown/,
    )
    expect(checkProgram(blocks, [rule("always", {}, "bonk")], { tier: 3, maxRules: 3 })).toEqual([
      'rule 1: "bonk it" needs a WHEN that picks something',
    ])
    expect(checkProgram(blocks, [ok[0]!, ok[0]!], { tier: 3, maxRules: 1 })).toEqual([
      "2 rules, but you have 1 rule slot",
    ])
  })

  it("remembers across moments when the game gives bots a memory", () => {
    const program = [rule("seenLots", {}, "wait", { ms: "16" })]
    let memory = blocks.memory!.init()
    memory = blocks.memory!.observe(view, memory)
    expect(decide(blocks, program, view, memory).rule).toBeNull()
    memory = blocks.memory!.observe(view, memory)
    expect(decide(blocks, program, view, memory).rule).toBe(0)
  })
})

it("writes a program out as numbered rules", () => {
  const program: Program = [
    {
      when: { block: "critter", params: { kind: "gopher", which: "soonest" } },
      do: { block: "bonk", params: {} },
    },
    { when: { block: "always", params: {} }, do: { block: "wait", params: { ms: "50" } } },
  ]
  expect(programText(blocks, program)).toBe(
    "1. WHEN a gopher is up, pick the one leaving soonest DO bonk it\n2. WHEN always DO wait 50 ms",
  )
})
