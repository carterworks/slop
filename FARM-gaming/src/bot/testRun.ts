import { defaultWorkerFactory, WORKER_DIDNT_START, type WorkerFactory } from "./farm.ts"
import type { BotGameResult } from "./engine.ts"
import type { FromWorker, ToWorker } from "./protocol.ts"

export type TestRun = { readonly result: BotGameResult; readonly logs: readonly string[] }

const HARD_LIMIT_MS = 10_000
const LOG_LIMIT = 200

/** Plays one game with no real-time waits, for the editor's "Test run" button. Earns nothing. */
export function testRun(
  msg: Omit<ToWorker, "type" | "instant">,
  workers: WorkerFactory = defaultWorkerFactory,
  options: { limitMs?: number } = {},
): Promise<TestRun> {
  return new Promise((resolve) => {
    const worker = workers()
    const logs: string[] = []
    // The worker says "ready" once its code loads; silence means it never did.
    let heard = false
    const finish = (result: BotGameResult) => {
      clearTimeout(timer)
      worker.terminate()
      resolve({ result, logs })
    }
    const timer = setTimeout(
      () =>
        finish({
          kind: "failed",
          score: 0,
          error: heard
            ? {
                kind: "Timeout",
                message: "Test run took more than 10 seconds. Try again.",
              }
            : { kind: "WorkerCrashed", message: WORKER_DIDNT_START },
        }),
      options.limitMs ?? HARD_LIMIT_MS,
    )
    worker.addEventListener("message", (event: MessageEvent<FromWorker>) => {
      heard = true
      const m = event.data
      if (m.type === "log" && logs.length < LOG_LIMIT) logs.push(m.line)
      else if (m.type === "done") finish(m.result)
      else if (m.type === "crash")
        finish({ kind: "failed", score: 0, error: { kind: "Crash", message: m.message } })
    })
    worker.addEventListener("error", (e) =>
      finish({ kind: "failed", score: 0, error: { kind: "Crash", message: e.message } }),
    )
    const full: ToWorker = { type: "play", instant: true, ...msg }
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Worker.postMessage has no targetOrigin
    worker.postMessage(full)
  })
}
