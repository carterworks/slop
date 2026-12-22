import { expect, it } from "vitest"
import { WORKER_DIDNT_START, type WorkerFactory } from "./farm.ts"
import { testRun } from "./testRun.ts"

const silentWorkers: WorkerFactory = () =>
  ({ addEventListener: () => {}, postMessage: () => {}, terminate: () => {} }) as unknown as Worker

it("says the engine didn't start, not 'infinite loop', when the worker never loads", async () => {
  const run = await testRun(
    { game: "bonk", program: [], spec: { actLagMs: 450, speed: 1 }, seed: 1 },
    silentWorkers,
    { limitMs: 30 },
  )
  expect(run.result).toMatchObject({ kind: "failed", error: { message: WORKER_DIDNT_START } })
})
