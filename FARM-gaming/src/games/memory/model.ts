import { shuffle, type Seed } from "../../lib/rng.ts"
import { range, verb, type GameModel } from "../contract.ts"

export const SYMBOLS = [
  "disk",
  "mouse",
  "modem",
  "cd",
  "phone",
  "camera",
  "joystick",
  "globe",
] as const
export type Symbol = (typeof SYMBOLS)[number]

export const CARDS = 16

export type Card = { readonly symbol: Symbol; readonly matched: boolean }

/**
 * `peek` is the pair currently face up. Exactly one of three shapes, so
 * "two cards up while a third is flipping" can't be represented.
 */
export type Peek =
  | { readonly kind: "none" }
  | { readonly kind: "one"; readonly first: number }
  | {
      readonly kind: "two"
      readonly first: number
      readonly second: number
      readonly hideAt: number
    }

export type MemoryState = {
  readonly seed: Seed
  readonly t: number
  readonly score: number
  readonly board: number
  readonly cards: readonly Card[]
  readonly peek: Peek
  readonly flips: number
  readonly misses: number
}

export type MemoryAction = { readonly flip: number }

const DURATION = 60_000
export const REVEAL_MS = 550

function deal(seed: Seed): readonly [Card[], Seed] {
  const [order, s] = shuffle(seed, [...SYMBOLS, ...SYMBOLS])
  return [order.map((symbol) => ({ symbol, matched: false })), s]
}

const settle = (state: MemoryState): MemoryState => {
  if (state.peek.kind !== "two" || state.t < state.peek.hideAt) return state
  return { ...state, peek: { kind: "none" } }
}

export const memory: GameModel<MemoryState, MemoryAction> = {
  durationMs: DURATION,
  init(seed) {
    const [cards, s] = deal(seed)
    return { seed: s, t: 0, score: 0, board: 1, cards, peek: { kind: "none" }, flips: 0, misses: 0 }
  },
  tick: (s, dt) => settle({ ...s, t: s.t + dt }),
  act(prev, { flip }) {
    const state = settle(prev)
    const card = state.cards[flip]
    if (!card || card.matched || state.peek.kind === "two") return state
    if (state.peek.kind === "none") {
      return { ...state, flips: state.flips + 1, peek: { kind: "one", first: flip } }
    }
    const first = state.peek.first
    if (first === flip) return state
    const firstCard = state.cards[first]
    if (firstCard?.symbol === card.symbol) {
      const cards = state.cards.map((c, i) =>
        i === first || i === flip ? { ...c, matched: true } : c,
      )
      const cleared = cards.every((c) => c.matched)
      const base = { ...state, flips: state.flips + 1, score: state.score + 40 }
      if (!cleared) return { ...base, cards, peek: { kind: "none" } }
      const [fresh, seed] = deal(state.seed)
      return {
        ...base,
        seed,
        cards: fresh,
        board: state.board + 1,
        score: base.score + 150,
        peek: { kind: "none" },
      }
    }
    return {
      ...state,
      flips: state.flips + 1,
      misses: state.misses + 1,
      score: Math.max(0, state.score - 5),
      peek: { kind: "two", first, second: flip, hideAt: state.t + REVEAL_MS },
    }
  },
  elapsed: (s) => s.t,
  score: (s) => s.score,
  finished: () => false,
  view(s) {
    const up = new Set(
      s.peek.kind === "one"
        ? [s.peek.first]
        : s.peek.kind === "two"
          ? [s.peek.first, s.peek.second]
          : [],
    )
    return {
      board: s.board,
      cards: s.cards.map((c, i) => (c.matched ? "matched" : up.has(i) ? c.symbol : "hidden")),
    }
  },
  actions: {
    flip: verb(
      range("card", 0, CARDS - 1),
      "Flip that card. The 4x4 grid goes left to right, top to bottom.",
    ),
  },
}
