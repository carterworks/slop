import { bux, type Bux } from "../lib/money.ts"
import type { GameDefinition } from "./contract.ts"
import { GAME_DEFINITIONS } from "./registry.gen.ts"

export type { GameDefinition } from "./contract.ts"

/**
 * A game's folder name. Every folder in src/games/ with a game.ts is a game
 * (scripts/codegen.ts writes registry.gen.ts from them); nothing else lists
 * games. Pure: safe to import from the bot worker.
 */
export type GameId = keyof typeof GAME_DEFINITIONS

type AnyGame = GameDefinition<unknown, unknown>

const sorted = (Object.entries(GAME_DEFINITIONS) as [GameId, AnyGame][]).toSorted(
  ([, a], [, b]) => a.order - b.order || a.title.localeCompare(b.title),
)

for (const [folder, game] of sorted) {
  if (game.id !== folder) {
    throw new Error(`src/games/${folder}/game.ts has id "${game.id}"; it must be "${folder}"`)
  }
}

/** Display order: by `order`, then title. */
export const GAME_IDS: readonly GameId[] = sorted.map(([id]) => id)

export const isGameId = (id: unknown): id is GameId =>
  typeof id === "string" && Object.hasOwn(GAME_DEFINITIONS, id)

export const gameById = (id: GameId): AnyGame => GAME_DEFINITIONS[id] as unknown as AnyGame

/** No single game pays more than this multiple of par, however inhuman the score. */
export const MAX_PAYOUT_MULTIPLE = 3

/**
 * Score to Bux. Linear up to par, then square-root up to a cap so a perfect
 * bot can't print infinite money from one game.
 */
export function payoutFor(id: GameId, score: number): Bux {
  const { parScore, parBux } = gameById(id)
  if (score <= 0) return bux(0)
  const ratio = score / parScore
  const curve = ratio <= 1 ? ratio : Math.min(MAX_PAYOUT_MULTIPLE, 1 + Math.sqrt(ratio - 1) * 0.8)
  return bux(parBux * curve)
}
