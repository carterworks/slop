import { describe, expect, it } from "vitest"
import { gameById } from "../games/registry.ts"
import { bux } from "../lib/money.ts"
import type { Command } from "../world/commands.ts"
import { createWorldStore, memoryPersistence } from "../world/store.ts"
import { createBotFarm, type WorkerFactory } from "./farm.ts"
import type { FromWorker, ToWorker } from "./protocol.ts"

/** A stand-in for the bot Web Worker that finishes each game after a tick. */
function fakeWorkers(score = 100) {
  let made = 0
  let terminated = 0
  const factory: WorkerFactory = () => {
    made++
    const listeners: ((e: MessageEvent<FromWorker>) => void)[] = []
    let alive = true
    const worker = {
      addEventListener: (type: string, l: (e: MessageEvent<FromWorker>) => void) => {
        if (type === "message") listeners.push(l)
      },
      postMessage: (_msg: ToWorker) => {
        setTimeout(() => {
          if (!alive) return
          const data: FromWorker = { type: "done", result: { kind: "finished", score, actions: 1 } }
          for (const l of listeners) l({ data } as MessageEvent<FromWorker>)
        }, 1)
      },
      terminate: () => {
        if (alive) terminated++
        alive = false
      },
    }
    return worker as unknown as Worker
  }
  return { factory, counts: () => ({ made, terminated }) }
}

const rich: readonly Command[] = [
  { type: "signUp", username: "botter", displayName: "B", password: "hunter22" },
  { type: "joinBux" },
  { type: "linkBank" },
  ...Array.from({ length: 10 }, () => ({
    type: "recordGame" as const,
    game: "math" as const,
    score: gameById("math").parScore * 3,
    by: "human" as const,
  })),
  { type: "cashOut", amount: bux(1_000_000) },
  { type: "buyUpgrade", upgrade: "farmhand" },
  { type: "installFarm" },
]

function setup(commands: readonly Command[] = rich) {
  const store = createWorldStore({ persistence: memoryPersistence(), saveDelayMs: 0 })
  for (const c of commands) store.dispatch(c)
  const workers = fakeWorkers()
  const farm = createBotFarm({ store, workers: workers.factory })
  return { store, farm, workers }
}

const until = async (check: () => boolean, ms = 2000) => {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out")
    await new Promise((r) => setTimeout(r, 5))
  }
}

/** A worker whose code never loads, like the bot engine did in Safari: it never says a word. */
const silentWorkers: WorkerFactory = () =>
  ({ addEventListener: () => {}, postMessage: () => {}, terminate: () => {} }) as unknown as Worker

describe("bot farm", () => {
  it("reports a bot engine that never starts instead of farming forever", async () => {
    const store = createWorldStore({ persistence: memoryPersistence(), saveDelayMs: 0 })
    for (const c of rich) store.dispatch(c)
    const farm = createBotFarm({ store, workers: silentWorkers, startTimeoutMs: 30 })
    store.dispatch({ type: "setSlot", index: 0, game: "bonk", enabled: true })
    await until(() => farm.getSnapshot()[0]?.status.phase === "error")
    expect(farm.getSnapshot()[0]?.status).toMatchObject({
      phase: "error",
      message: expect.stringContaining("couldn't start"),
    })
    farm.dispose()
  })

  it("plays games, gets paid, and terminates every worker it starts", async () => {
    const { store, farm, workers } = setup()
    store.dispatch({ type: "setSlot", index: 0, game: "bonk", enabled: true })
    await until(() => (store.getState().profile?.bux?.botGamesPlayed ?? 0) >= 5)
    store.dispatch({ type: "setSlot", index: 0, game: "bonk", enabled: false })
    await until(() => farm.getSnapshot()[0]?.status.phase === "idle")
    await new Promise((r) => setTimeout(r, 20))
    const { made, terminated } = workers.counts()
    expect(made).toBeGreaterThanOrEqual(5)
    expect(terminated).toBe(made)
    farm.dispose()
  })

  it("survives rapid toggling without running two games at once", async () => {
    const { store, farm, workers } = setup()
    for (let i = 0; i < 20; i++) {
      store.dispatch({ type: "setSlot", index: 0, game: "bonk", enabled: i % 2 === 0 })
    }
    await new Promise((r) => setTimeout(r, 30))
    store.dispatch({ type: "setSlot", index: 0, game: "bonk", enabled: false })
    await new Promise((r) => setTimeout(r, 20))
    const { made, terminated } = workers.counts()
    expect(terminated).toBe(made)
    farm.dispose()
  })

  it("plays any game in src/games without extra purchases", async () => {
    const { store, farm, workers } = setup()
    store.dispatch({ type: "setSlot", index: 0, game: "math", enabled: true })
    await until(() => workers.counts().made > 0)
    expect(workers.counts().made).toBeGreaterThan(0)
    farm.dispose()
  })

  it("doesn't start a game while a CAPTCHA is waiting, since it couldn't be paid", async () => {
    const { store, farm, workers } = setup()
    store.dispatch({ type: "setSlot", index: 0, game: "bonk", enabled: true })
    await until(() => farm.getSnapshot()[0]?.status.phase === "captcha", 5000)
    store.dispatch({ type: "setSlot", index: 0, game: "bonk", enabled: false })
    await until(() => farm.getSnapshot()[0]?.status.phase === "idle")
    const made = workers.counts().made
    store.dispatch({ type: "setSlot", index: 0, game: "bonk", enabled: true })
    await until(() => farm.getSnapshot()[0]?.status.phase === "captcha")
    await new Promise((r) => setTimeout(r, 30))
    expect(workers.counts().made).toBe(made)
    farm.dispose()
  })

  it("waits for the CAPTCHA and resumes after it is solved", async () => {
    const { store, farm } = setup()
    store.dispatch({ type: "setSlot", index: 0, game: "bonk", enabled: true })
    await until(() => farm.getSnapshot()[0]?.status.phase === "captcha", 5000)
    const before = store.getState().profile?.bux?.botGamesPlayed ?? 0
    store.dispatch({ type: "solveCaptcha" })
    await until(() => (store.getState().profile?.bux?.botGamesPlayed ?? 0) > before)
    expect(store.getState().profile?.bux?.botGamesPlayed).toBeGreaterThan(before)
    farm.dispose()
  })
})
