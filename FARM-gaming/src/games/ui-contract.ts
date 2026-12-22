import type { ComponentType } from "react"
import type { Json } from "./contract.ts"

/**
 * Everything React needs to show a game. Lives in src/games/<id>/ui.tsx as
 * `export default defineGameUi({...})` and is discovered automatically.
 */
export interface GameUi<S = unknown, A = unknown> {
  /** The playfield. `act` sends an action into the model. */
  readonly View: ComponentType<{ state: S; act: (a: A) => void }>
  /** One short HUD readout besides score and time, e.g. "COMBO x3". */
  readonly status: (state: S) => string
  /** Art for the BuxBonanza game tile (about 16:9). */
  readonly Thumb: ComponentType
  /** Tiny live view of a bot playing, drawn from the bot's view JSON (botView). */
  readonly Mini: ComponentType<{ view: Json }>
  /**
   * A CSS-module class for the stage. It sets the --stage-* custom properties
   * (see GameStage.module.css) so the title card, HUD and game over screen look
   * like this game's own Flash movie, not a shared template.
   */
  readonly skin: string
  /** Optional art on the default title card, above the play button. */
  readonly TitleArt?: ComponentType
  /**
   * Optional full replacements for the shared frame, for games that want their
   * own look. Each must keep the contract noted on its props.
   */
  readonly Title?: ComponentType<TitleProps>
  readonly Hud?: ComponentType<HudProps<S>>
  readonly Over?: ComponentType<OverProps<S>>
  /** Optional replacement for the shared 3-2-1 countdown overlay. */
  readonly Countdown?: ComponentType<{ readonly count: number }>
}

export type TitleProps = {
  readonly title: string
  readonly howToPlay: string
  readonly keysHint: string | undefined
  /** Must be wired to a <button> whose accessible name contains "play" (tests click it). */
  readonly start: () => void
}

/** A custom HUD must show the score in an element with data-testid="score" (browser tests read it). */
export type HudProps<S = unknown> = {
  readonly state: S
  readonly score: number
  readonly timeLeftMs: number
  readonly durationMs: number
}

/** A custom game-over screen must show the score in an element with data-testid="final-score". */
export type OverProps<S = unknown> = {
  /** The final game state, for stats like "best streak". */
  readonly state: S
  readonly score: number
  /** True when the game ended early (no lives left), false when time ran out. */
  readonly finished: boolean
  /** Must be wired to a <button> whose accessible name contains "play again". */
  readonly again: () => void
}

export function defineGameUi<S, A>(ui: GameUi<S, A>): GameUi<S, A> {
  return ui
}
