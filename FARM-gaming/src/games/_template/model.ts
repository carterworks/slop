import { int, type Seed } from "../../lib/rng.ts"
import { range, verb, type GameModel } from "../contract.ts"

/**
 * TEMPLATE: "Tap the right button". Replace this whole file with your game.
 * Rules for every model: pure functions only, all randomness from `seed`,
 * time only moves in `tick`.
 */
export type TemplateState = {
  readonly seed: Seed
  readonly t: number
  readonly score: number
  readonly lit: number
}

export type TemplateAction = { readonly press: number }

const DURATION = 30_000
export const BUTTONS = 4

export const template: GameModel<TemplateState, TemplateAction> = {
  durationMs: DURATION,
  init(seed) {
    const [lit, s] = int(seed, 0, BUTTONS)
    return { seed: s, t: 0, score: 0, lit }
  },
  tick: (s, dt) => ({ ...s, t: s.t + dt }),
  act(s, { press }) {
    if (press !== s.lit) return { ...s, score: Math.max(0, s.score - 5) }
    const [lit, seed] = int(s.seed, 0, BUTTONS)
    return { ...s, seed, lit, score: s.score + 10 }
  },
  elapsed: (s) => s.t,
  score: (s) => s.score,
  finished: () => false,
  view: (s) => ({ lit: s.lit }),
  actions: {
    press: verb(range("button", 0, BUTTONS - 1), "Press that button."),
  },
}
