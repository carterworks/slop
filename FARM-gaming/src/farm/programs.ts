import type { Program } from "../games/blocks.ts"
import { gameById, type GameId } from "../games/registry.ts"
import type { Farm } from "../world/types.ts"

/** The player's saved rules for a game, or the game's starter rules if they never saved any. */
export const programFor = (farm: Pick<Farm, "programs">, game: GameId): Program =>
  farm.programs[game] ?? gameById(game).bot.starter

const same = (a: Program, b: Program) => JSON.stringify(a) === JSON.stringify(b)

/** Whether the player has changed any game's rules from its starter (saving it unchanged doesn't count). */
export const changedAnyProgram = (farm: Pick<Farm, "programs">): boolean =>
  Object.entries(farm.programs).some(
    ([game, program]) =>
      program !== undefined && !same(program, gameById(game as GameId).bot.starter),
  )
