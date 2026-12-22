import { assign, setup } from "xstate"
import { randomSeed, type Seed } from "../lib/rng.ts"
import { advance, checkAction, isOver } from "./contract.ts"
import { gameById, type GameId } from "./registry.ts"

/** The running round. State and action types belong to the game's own folder. */
export type Play = { readonly game: GameId; readonly state: unknown }

export type GameAction = unknown

export const COUNTDOWN_FROM = 3
export const COUNTDOWN_STEP_MS = 700

export type SessionInput = {
  readonly game: GameId
  readonly onFinish: (score: number) => void
  readonly seed?: () => Seed
}

type Context = {
  readonly game: GameId
  readonly onFinish: (score: number) => void
  readonly seed: () => Seed
  readonly play: Play
  readonly count: number
}

export type SessionEvent =
  | { readonly type: "START" }
  | { readonly type: "TICK"; readonly dt: number }
  | { readonly type: "ACT"; readonly action: GameAction }
  | { readonly type: "AGAIN" }

const fresh = (game: GameId, seed: Seed): Play => ({ game, state: gameById(game).model.init(seed) })

const over = (play: Play) => isOver(gameById(play.game).model, play.state)

export const sessionMachine = setup({
  types: {
    context: {} as Context,
    events: {} as SessionEvent,
    input: {} as SessionInput,
  },
  actions: {
    tick: assign({
      play: ({ context, event }) => {
        if (event.type !== "TICK") return context.play
        const model = gameById(context.play.game).model
        return { ...context.play, state: advance(model, context.play.state, event.dt) }
      },
    }),
    act: assign({
      play: ({ context, event }) => {
        if (event.type !== "ACT") return context.play
        const model = gameById(context.play.game).model
        // Views only send the right action shape, but a stale key handler
        // from another game must not corrupt the state.
        const parsed = checkAction(model, event.action)
        if (!parsed.ok) return context.play
        return { ...context.play, state: model.act(context.play.state, parsed.action) }
      },
    }),
    deal: assign({
      play: ({ context }) => fresh(context.game, context.seed()),
      count: COUNTDOWN_FROM,
    }),
    countDown: assign({ count: ({ context }) => context.count - 1 }),
    resetCount: assign({ count: COUNTDOWN_FROM }),
    finish: ({ context }) =>
      context.onFinish(gameById(context.play.game).model.score(context.play.state)),
  },
  guards: {
    isOver: ({ context }) => over(context.play),
    moreToCount: ({ context }) => context.count > 1,
  },
}).createMachine({
  id: "gameSession",
  context: ({ input }) => {
    const seed = input.seed ?? randomSeed
    return {
      game: input.game,
      onFinish: input.onFinish,
      seed,
      play: fresh(input.game, seed()),
      count: COUNTDOWN_FROM,
    }
  },
  initial: "title",
  states: {
    title: {
      on: { START: { target: "countdown", actions: "resetCount" } },
    },
    countdown: {
      after: {
        [COUNTDOWN_STEP_MS]: [
          { guard: "moreToCount", target: "countdown", reenter: true, actions: "countDown" },
          { target: "playing" },
        ],
      },
    },
    playing: {
      always: { guard: "isOver", target: "over" },
      on: {
        TICK: { actions: "tick" },
        ACT: { actions: "act" },
      },
    },
    over: {
      entry: "finish",
      on: { AGAIN: { target: "countdown", actions: "deal" } },
    },
  },
})
