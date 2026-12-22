import type { GameId } from "./registry.ts"
import type { GameUi } from "./ui-contract.ts"
import { GAME_UIS } from "./ui.gen.ts"

export type { GameUi } from "./ui-contract.ts"

/** The React side of a game, from src/games/<id>/ui.tsx. */
export function uiFor(id: GameId): GameUi {
  return GAME_UIS[id as keyof typeof GAME_UIS] as unknown as GameUi
}
