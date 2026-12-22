import type { BotSpec } from "../farm/catalog.ts"
import type { Program } from "../games/blocks.ts"
import { type GameId } from "../games/registry.ts"
import type { BotFrame, BotGameResult } from "./engine.ts"

export type ToWorker = {
  readonly type: "play"
  readonly game: GameId
  readonly program: Program
  readonly spec: Pick<BotSpec, "actLagMs" | "speed">
  readonly seed: number
  /** Test runs skip real-time waiting and finish as fast as the CPU allows. */
  readonly instant?: boolean
}

export type FromWorker =
  /** Sent once the worker's code has loaded, so a worker that never loads can be told apart. */
  | { readonly type: "ready" }
  | { readonly type: "frame"; readonly frame: BotFrame }
  | { readonly type: "log"; readonly line: string }
  | { readonly type: "done"; readonly result: BotGameResult }
  | { readonly type: "crash"; readonly message: string }
