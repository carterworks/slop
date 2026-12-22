import { describe, expect, it } from "vitest"
import type { BotRuntime, BotStartOptions, BotStorage, Json } from "@farm/sim"
import { createBotRuntime } from "@farm/sim"
import { createWorkerHost, type WorkerReply } from "./worker-protocol.ts"

/** A runtime whose bots write from `pause`/`stop`, the way a lagging program can between exchanges. */
const lateWritingRuntime = (): BotRuntime => {
  let storage: BotStorage | undefined
  return {
    check: async () => [],
    start: async (_deviceId, _source, options: BotStartOptions) => {
      storage = options.storage
      return { state: "running", error: null }
    },
    resume: async () => ({ state: "running", error: null }),
    exchange: async () => new Map(),
    pause: async () => {
      storage?.set("late", "pause")
      return new Uint8Array([1])
    },
    stop: () => {
      storage?.set("late", "stop")
    },
    status: () => ({ state: "running", error: null }),
    dispose: async () => {},
  }
}

const wireOptions = (programId?: string) => ({
  sdk: ["sdk.storage"],
  seed: 1,
  buttons: [],
  storage: {},
  fleet: false,
  ...(programId === undefined ? {} : { programId }),
})

describe("worker host", () => {
  it("includes writes made after the last exchange in pause and stop replies", async () => {
    const replies: WorkerReply[] = []
    const host = createWorkerHost(lateWritingRuntime(), (reply) => replies.push(reply))
    await host.handle({
      id: 1,
      kind: "start",
      deviceId: "d1",
      source: "while (true) await see()",
      options: wireOptions(),
    })
    await host.handle({ id: 2, kind: "pause", deviceId: "d1" })
    await host.handle({ id: 3, kind: "stop", deviceId: "d1" })

    const pause = replies.find((reply) => (reply as { kind?: string }).kind === "pause") as
      | Extract<WorkerReply, { kind: "pause" }>
      | undefined
    expect(pause?.writes).toEqual([["late", "pause"]])
    const stop = replies.find((reply) => (reply as { kind?: string }).kind === "stop") as
      | Extract<WorkerReply, { kind: "stop" }>
      | undefined
    expect(stop?.writes).toEqual([["late", "stop"]])
  })

  it("shares program storage between devices on the same program", async () => {
    const replies: WorkerReply[] = []
    const host = createWorkerHost(createBotRuntime(), (reply) => replies.push(reply))
    const storage: Record<string, Json> = {}
    const counter = "while (true) { await see(); store.set('n', (store.get('n') ?? 0) + 1) }"
    for (const deviceId of ["d1", "d2"]) {
      await host.handle({
        id: 1,
        kind: "start",
        deviceId,
        source: counter,
        options: { ...wireOptions("p1"), storage },
      })
    }
    await host.handle({
      id: 2,
      kind: "exchange",
      frames: [
        { deviceId: "d1", observation: { phase: "game" }, budgetMs: 50 },
        { deviceId: "d2", observation: { phase: "game" }, budgetMs: 50 },
      ],
    })
    const exchange = replies.find((reply) => (reply as { kind?: string }).kind === "exchange") as
      | Extract<WorkerReply, { kind: "exchange" }>
      | undefined
    // d2's bot ran after d1's on the same mirror, so it saw n=1 and wrote n=2.
    expect(exchange?.results.map((result) => result.writes)).toEqual([[["n", 1]], [["n", 2]]])
  })
})
