import type { GameDef } from "../api.ts"
import { catchGame } from "./catch.ts"
import { hop } from "./hop.ts"
import { lanes } from "./lanes.ts"
import { stack } from "./stack.ts"
import type { MinigameRegistry } from "./types.ts"

export const minigames: MinigameRegistry = { hop, stack, lanes, catch: catchGame }

export const gameDefs: readonly GameDef[] = [hop.def, stack.def, lanes.def, catchGame.def]

export type { HopState } from "./hop.ts"
export type { StackState } from "./stack.ts"
export type { LanesState } from "./lanes.ts"
export type { CatchState } from "./catch.ts"
