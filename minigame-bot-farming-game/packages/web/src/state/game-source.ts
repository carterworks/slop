import { createGame as createSimGame, type CreateGameOptions, type Game } from "@farm/sim"
import { createWorkerBotRuntime } from "../bots/worker-runtime.ts"

/** One seam for the UI: swap the sim (or a fake in tests) without touching pages. */
export function createGame(options: CreateGameOptions): Promise<Game> {
  if (options.bots !== undefined) return createSimGame(options)

  let game: Game | null = null
  // Bots run in a module Worker so a hostile program cannot freeze the UI thread. Storage belongs
  // to the sim program, so the worker needs the program id to share one mirror across devices.
  const bots = createWorkerBotRuntime({
    programFor: (deviceId) => game?.view().devices.find((device) => device.id === deviceId)?.programId ?? undefined,
  })
  return createSimGame({ ...options, bots }).then((created) => {
    game = created
    return created
  })
}
