/// <reference lib="webworker" />
import { seedFrom } from "../lib/rng.ts"
import { instantSleep, playBotGame, realSleep } from "./engine.ts"
import type { FromWorker, ToWorker } from "./protocol.ts"

const post = (m: FromWorker) => postMessage(m)
post({ type: "ready" })
const FRAME_EVERY_MS = 90

addEventListener("message", (event: MessageEvent<ToWorker>) => {
  const msg = event.data
  let lastFrame = 0
  playBotGame(
    {
      game: msg.game,
      program: msg.program,
      spec: msg.spec,
      seed: seedFrom(msg.seed),
    },
    {
      sleep: msg.instant ? instantSleep : realSleep,
      onLog: (line) => post({ type: "log", line }),
      onFrame: (frame) => {
        const now = performance.now()
        if (now - lastFrame < FRAME_EVERY_MS) return
        lastFrame = now
        post({ type: "frame", frame })
      },
    },
  )
    .then((result) => post({ type: "done", result }))
    .catch((e: unknown) =>
      post({ type: "crash", message: e instanceof Error ? e.message : String(e) }),
    )
})
