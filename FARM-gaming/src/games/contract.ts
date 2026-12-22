import type { GameBlocks, Program } from "./blocks.ts"
import type { Seed } from "../lib/rng.ts"

export type Json =
  | null
  | boolean
  | number
  | string
  | readonly Json[]
  | { readonly [k: string]: Json }

/**
 * A minigame is a pure state machine over elapsed time and player actions.
 * The same model drives the human UI (ticked by requestAnimationFrame) and the
 * FARMhand bots (ticked by `game.wait()` inside a worker), so both always play
 * by identical rules. No React, no DOM, no randomness except through `seed`.
 */
export interface GameModel<S, A> {
  readonly durationMs: number
  init(seed: Seed): S
  /** Advance by dt milliseconds. Must be safe to call with large dt. */
  tick(state: S, dtMs: number): S
  act(state: S, action: A): S
  elapsed(state: S): number
  score(state: S): number
  /** The game may end before the clock runs out (e.g. no lives left). */
  finished(state: S): boolean
  /**
   * This game's part of what a bot's blocks see: plain JSON. The engine adds the
   * shared fields (msLeft, score, over, lag), so don't repeat them. Durations are milliseconds
   * and start with `ms`: `msLeft` (until it ends or leaves), `msToNext` (until the next one).
   */
  view(state: S): { readonly [k: string]: Json }
  /**
   * Every verb a bot's blocks can act with, keyed by verb. An action is always the one-key object
   * `{ [verb]: arg }` (`true` for a verb with no argument), so the human UI and bots send the
   * same thing and one parser checks both.
   */
  readonly actions: Verbs
}

/** What a verb's argument is, for checking bot input, error messages and docs. */
export type Arg<T> = {
  /** The parameter name in docs: `act("bonk", hole)`. Empty for a verb with no argument. */
  readonly name: string
  /** Its allowed values, in words: "0 to 8". */
  readonly describe: string
  parse(value: unknown): T | undefined
}

export type Verb = { readonly arg: Arg<unknown>; readonly doc: string }
export type Verbs = Readonly<Record<string, Verb>>

export const verb = <T>(arg: Arg<T>, doc: string): Verb => ({ arg, doc })

export const range = (name: string, min: number, max: number): Arg<number> => ({
  name,
  describe: `${min} to ${max}`,
  parse: (v) => (isIntIn(v, min, max) ? v : undefined),
})

/** Something the view names by a number that only grows, like a pop-up's id. */
export const ref = (name: string): Arg<number> => ({
  name,
  describe: "an id from the view",
  parse: (v) => (isIntIn(v, 0, Number.MAX_SAFE_INTEGER) ? v : undefined),
})

export const choice = <T extends string>(name: string, values: readonly T[]): Arg<T> => ({
  name,
  describe: values.map((v) => JSON.stringify(v)).join(" or "),
  parse: (v) => values.find((x) => x === v),
})

/** A verb that is the whole action: `act("stop")`. */
export const noArg: Arg<true> = {
  name: "",
  describe: "",
  parse: (v) => (v === undefined || v === true ? true : undefined),
}

const signature = (name: string, v: Verb) =>
  v.arg.name ? `game.act("${name}", ${v.arg.name})` : `game.act("${name}")`

export type ParsedAction<A> = { ok: true; action: A } | { ok: false; message: string }

/** An action a bot's blocks chose, as verb and argument, checked against the game's declared verbs. */
export function parseAction<S, A>(
  model: GameModel<S, A>,
  name: unknown,
  arg?: unknown,
): ParsedAction<A> {
  const verbs = Object.entries(model.actions)
  const v =
    typeof name === "string" && Object.hasOwn(model.actions, name) ? model.actions[name] : undefined
  if (typeof name !== "string" || !v) {
    const list = verbs.map(([n, x]) => signature(n, x)).join(", ")
    return { ok: false, message: `This game's actions are ${list}. Got ${JSON.stringify(name)}.` }
  }
  const value = v.arg.parse(arg)
  if (value === undefined) {
    return {
      ok: false,
      message: v.arg.name
        ? `${signature(name, v)}: ${v.arg.name} must be ${v.arg.describe}. Got ${JSON.stringify(arg)}.`
        : `${signature(name, v)} takes nothing else. Got ${JSON.stringify(arg)}.`,
    }
  }
  return { ok: true, action: { [name]: value } as A }
}

/** A UI's action object (`{ bonk: 3 }`), checked by the same rules as a bot's. */
export function checkAction<S, A>(model: GameModel<S, A>, action: unknown): ParsedAction<A> {
  const entries = isRecord(action) ? Object.entries(action) : []
  const [only] = entries
  if (entries.length !== 1 || !only) return { ok: false, message: "not an action" }
  return parseAction(model, only[0], only[1])
}

/** Each verb as a comment and the call it explains, for FARMhand's docs and the b0tfarm forum. */
export const describeActions = <S, A>(model: GameModel<S, A>): string[] =>
  Object.entries(model.actions).map(([name, v]) => {
    const arg = v.arg.name ? `${v.arg.name}: ${v.arg.describe}. ` : ""
    return `// ${arg}${v.doc}\nview = await ${signature(name, v)}`
  })

/** What a bot's blocks look at: the shared fields first, then the game's own. */
export function botView<S, A>(
  model: GameModel<S, A>,
  state: S,
  lag: number,
): { readonly [k: string]: Json } {
  return {
    msLeft: timeLeft(model, state),
    score: model.score(state),
    over: isOver(model, state),
    lag,
    ...model.view(state),
  }
}

/** Keys the engine owns in a bot's view; a game's own view must not use them. */
export const SHARED_VIEW_KEYS = ["msLeft", "score", "over", "lag"] as const

/**
 * Everything BuxBonanza and FARMhand need to know about a game, in one object.
 * Lives in src/games/<id>/game.ts and is discovered automatically.
 */
export interface GameDefinition<S = unknown, A = unknown> {
  /** Must equal the folder name (the registry checks). */
  readonly id: string
  readonly title: string
  /** One or two hype sentences for the BuxBonanza game tile, in BuxBonanza's voice. */
  readonly blurb: string
  /** Shown on the title card. Say what to tap. */
  readonly howToPlay: string
  /** Extra line for keyboard players; hidden on touch screens. */
  readonly keysHint?: string
  /** Corner ribbon on the tile, e.g. "HOT!!", "NEW!". */
  readonly badge: string
  /** Fake play counter on the tile. */
  readonly plays: number
  /** Lower sorts first on BuxBonanza. */
  readonly order: number
  /** Score a decent human reaches; payouts scale against it. */
  readonly parScore: number
  /** Bux paid at par. */
  readonly parBux: number
  readonly model: GameModel<S, A>
  readonly bot: BotDocs
}

export interface BotDocs {
  /** The game's FARMhand blocks, in its blocks.ts (see src/games/blocks.ts). */
  readonly blocks: GameBlocks<unknown, unknown>
  /**
   * The rules every new FARMhand has for this game: free blocks only, within the starting
   * rule slots, and mediocre on purpose so better blocks visibly pay.
   */
  readonly starter: Program
  /** Good rules. Never shown to players; tests prove the game is botable with blocks. */
  readonly solution: Program
  /** Hints shown in FARMhand's docs and as a b0tfarm forum thread. */
  readonly tips: readonly string[]
}

export function defineGame<S, A>(game: GameDefinition<S, A>): GameDefinition<S, A> {
  return game
}

export const isOver = <S, A>(model: GameModel<S, A>, state: S) =>
  model.finished(state) || model.elapsed(state) >= model.durationMs

export const timeLeft = <S, A>(model: GameModel<S, A>, state: S) =>
  Math.max(0, model.durationMs - model.elapsed(state))

/** Ticks in fixed steps so outcomes don't depend on frame rate. */
export function advance<S, A>(model: GameModel<S, A>, state: S, dtMs: number, stepMs = 16): S {
  let s = state
  let remaining = Math.min(dtMs, model.durationMs - model.elapsed(s))
  while (remaining > 0 && !isOver(model, s)) {
    const step = Math.min(stepMs, remaining)
    s = model.tick(s, step)
    remaining -= step
  }
  return s
}

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v)

export const isIntIn = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max
