import type { GameDef, GameId, Json } from "../api.ts"
import type { Rng } from "../rng.ts"

/**
 * One minigame's rules. Pure and deterministic: all randomness comes from `rng`, no
 * clocks, no DOM. `step` mutates `state` in place and must not allocate per tick
 * (reuse arrays/objects; pool entities). The virtual screen is 90 x 160 units,
 * origin top-left, y grows downward.
 */
export interface Minigame<S> {
  readonly def: GameDef
  create(rng: Rng): S
  /** Advances one 1/60s tick. Returns true on the tick the round ends (game over). */
  step(state: S, input: InputFrame, rng: Rng): boolean
  score(state: S): number
  /**
   * Full-fidelity observation, split by the sensor channel that reveals it. The farm
   * deep-merges the channels a device has sensors for, quantizing/noising `vision`.
   * Both objects must be fresh plain JSON (they are handed to bot programs).
   */
  observe(state: S): {
    readonly vision: { readonly [k: string]: Json }
    readonly motion: { readonly [k: string]: Json }
  }
}

/** Buttons as bitmasks in `GameDef.buttons` order (bit i = buttons[i]). */
export interface InputFrame {
  /** Buttons held this tick. */
  readonly held: number
  /** Buttons that went down this tick (edges). */
  readonly pressed: number
}

export const SCREEN_W = 90
export const SCREEN_H = 160

export type AnyMinigame = Minigame<unknown>
export type MinigameRegistry = Readonly<Record<GameId, AnyMinigame>>
