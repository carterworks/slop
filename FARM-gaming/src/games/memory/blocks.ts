import { defineBlocks, option, type Program } from "../blocks.ts"
import { REVEAL_MS } from "./model.ts"

type View = {
  readonly msLeft: number
  readonly lag: number
  readonly board: number
  readonly cards: readonly string[]
}

type Seen = { readonly card: number; readonly symbol: string }

export type Memory = {
  readonly board: number
  /** Unmatched cards it has seen face up, oldest first. */
  readonly seen: readonly Seen[]
  /** The card that most recently turned face up, or -1. */
  readonly last: number
  readonly up: readonly number[]
  /** msLeft when the wrong pair now showing first turned up. */
  readonly upAt: number | null
}

const fresh = (board: number): Memory => ({ board, seen: [], last: -1, up: [], upAt: null })

const faceUp = (v: View): Seen[] =>
  v.cards.flatMap((symbol, card) =>
    symbol !== "hidden" && symbol !== "matched" ? [{ card, symbol }] : [],
  )

const SPAN: Readonly<Record<string, number>> = { "2": 2, "4": 4, board: Infinity }

export const blocks = defineBlocks<View, Memory>({
  memory: {
    init: () => fresh(0),
    observe(v, prev) {
      const m = v.board === prev.board ? prev : fresh(v.board)
      const up = faceUp(v).map((s) => s.card)
      const turned = faceUp(v).find((s) => !m.up.includes(s.card))
      let seen = m.seen.filter((s) => v.cards[s.card] !== "matched")
      if (turned) seen = [...seen.filter((s) => s.card !== turned.card), turned]
      const samePair = up.length === 2 && m.up.length === 2 && up.every((i) => m.up.includes(i))
      return {
        board: v.board,
        seen,
        last: turned?.card ?? m.last,
        up,
        upAt: up.length < 2 ? null : samePair && m.upAt !== null ? m.upAt : v.msLeft,
      }
    },
  },
  conditions: {
    hidden: {
      label: "a card is face down, pick the next one in line",
      tier: 0,
      picks: "card",
      test(v, _p, m) {
        const down = v.cards.flatMap((c, i) => (c === "hidden" ? [i] : []))
        const card = down.find((i) => i > m.last) ?? down[0]
        return card === undefined ? null : { target: card }
      },
    },
    twin: {
      label: "I saw the up card's twin {span}, pick the twin",
      tier: 0,
      picks: "card",
      params: {
        span: [
          option("2", "in the last 2 cards"),
          option("4", "in the last 4 cards", 1),
          option("board", "anywhere on this board", 2),
        ],
      },
      test(v, p, m) {
        const [up, ...more] = faceUp(v)
        if (!up || more.length > 0) return null
        const before = m.seen.filter((s) => s.card !== up.card)
        const span = SPAN[p["span"] ?? ""] ?? 0
        const twin = before
          .slice(Math.max(0, before.length - span))
          .find((s) => s.symbol === up.symbol)
        return twin ? { target: twin.card } : null
      },
    },
  },
  actions: {
    flip: {
      label: "flip it {timing}",
      tier: 0,
      needsTarget: true,
      params: {
        timing: [
          option("now", "right away"),
          option("early", "the moment a wrong pair turns back", 3),
        ],
      },
      run(v, p, it, m) {
        const card = it as number
        if (v.cards[card] === "matched") return null
        if (faceUp(v).length < 2) return v.cards[card] === "hidden" ? { act: ["flip", card] } : null
        if (p["timing"] !== "early" || m.upAt === null) return null
        // The flip lands one lag from now, so send it while the pair is still up.
        const tooSoon = REVEAL_MS - (m.upAt - v.msLeft) - v.lag
        return tooSoon > 0 ? { wait: tooSoon } : { act: ["flip", card] }
      },
    },
  },
})

const rule = (
  when: string,
  whenParams: Record<string, string>,
  act: string,
  actParams: Record<string, string> = {},
) => ({ when: { block: when, params: whenParams }, do: { block: act, params: actParams } })

/** Flips cards in order and only remembers the last two it saw, like a goldfish. */
export const starterRules: Program = [
  rule("twin", { span: "2" }, "flip", { timing: "now" }),
  rule("hidden", {}, "flip", { timing: "now" }),
  rule("always", {}, "wait", { ms: "800" }),
]

export const solutionRules: Program = [
  rule("twin", { span: "board" }, "flip", { timing: "early" }),
  rule("hidden", {}, "flip", { timing: "early" }),
  rule("always", {}, "wait", { ms: "16" }),
]
