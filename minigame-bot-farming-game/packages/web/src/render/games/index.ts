import type { GameId } from "@farm/sim"
import type { GameRenderer } from "../types.ts"
import { catchRenderer } from "./catch.ts"
import { hopRenderer } from "./hop.ts"
import { lanesRenderer } from "./lanes.ts"
import { stackRenderer } from "./stack.ts"

export const gameRenderers: Readonly<Record<GameId, GameRenderer>> = {
  hop: hopRenderer,
  stack: stackRenderer,
  lanes: lanesRenderer,
  catch: catchRenderer,
}
