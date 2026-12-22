import type { GameDef, GameId, Json } from "../../../src/api.ts"
import { minigames as realGames } from "../../../src/games/index.ts"
import type { InputFrame, Minigame, MinigameRegistry } from "../../../src/games/types.ts"
import type { Rng } from "../../../src/rng.ts"

export interface StubState {
  ticks: number
  held: number
  pressed: number
  score: number
  over: boolean
  pressTicks: number[]
  /** `input.held` after every step, so tests can pin hold/release semantics. */
  heldHistory: number[]
}

export interface StubOptions {
  /** Ticks before the round ends by itself. */
  readonly roundTicks?: number
  /** Score gained per pressed edge. */
  readonly scorePerPress?: number
  /** Overrides the observed vision channel. */
  readonly vision?: { readonly [key: string]: Json }
  /** Overrides the observed motion channel. */
  readonly motion?: { readonly [key: string]: Json }
}

const DEFAULT_VISION = { value: 3.3, nested: { x: 1.2 }, list: [{ x: 1.5 }] }
const DEFAULT_MOTION = { velocity: 7 }

/**
 * A minigame with predictable rules: it scores on press edges and ends after a fixed
 * number of ticks, so farm tests can steer rounds without real-game randomness.
 */
export function stubGame(def: GameDef, options: StubOptions = {}): Minigame<StubState> {
  const roundTicks = options.roundTicks ?? 120
  const scorePerPress = options.scorePerPress ?? 1
  return {
    def,
    create: (_rng: Rng): StubState => ({
      ticks: 0,
      held: 0,
      pressed: 0,
      score: 0,
      over: false,
      pressTicks: [],
      heldHistory: [],
    }),
    step(state: StubState, input: InputFrame): boolean {
      state.ticks++
      state.held = input.held
      state.pressed = input.pressed
      state.heldHistory.push(input.held)
      if (input.pressed !== 0) {
        state.score += scorePerPress
        state.pressTicks.push(state.ticks)
      }
      state.over = state.ticks >= roundTicks
      return state.over
    },
    score: (state) => state.score,
    observe: () => ({ vision: options.vision ?? DEFAULT_VISION, motion: options.motion ?? DEFAULT_MOTION }),
  }
}

export function stubRegistry(): MinigameRegistry
export function stubRegistry(options: StubOptions): MinigameRegistry
export function stubRegistry(perGame: Readonly<Partial<Record<GameId, StubOptions>>>): MinigameRegistry
export function stubRegistry(
  options: StubOptions | Readonly<Partial<Record<GameId, StubOptions>>> = {},
): MinigameRegistry {
  const perGame = (id: GameId): StubOptions => {
    const candidate = (options as Readonly<Partial<Record<GameId, StubOptions>>>)[id]
    return candidate ?? (options as StubOptions)
  }
  return {
    hop: stubGame(realGames.hop.def, perGame("hop")),
    stack: stubGame(realGames.stack.def, perGame("stack")),
    lanes: stubGame(realGames.lanes.def, perGame("lanes")),
    catch: stubGame(realGames.catch.def, perGame("catch")),
  }
}
