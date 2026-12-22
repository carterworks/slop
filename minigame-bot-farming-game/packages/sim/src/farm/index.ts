import type { CreateGameOptions, Game } from "../api.ts"
import { createBotRuntime } from "../bots/index.ts"
import { minigames } from "../games/index.ts"
import { createFarm } from "./engine.ts"

/** The real game: real minigame rules, real psychoscript bot host unless one is injected. */
export async function createGame(options: CreateGameOptions): Promise<Game> {
  return createFarm({ ...options, minigames, bots: options.bots ?? createBotRuntime() })
}

/** Test seam: swap the minigame rules and the bot host. */
export { createFarm }
export type { FarmOptions } from "./engine.ts"
