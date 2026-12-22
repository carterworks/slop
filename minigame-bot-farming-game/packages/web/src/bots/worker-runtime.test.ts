import { describe, expect, it } from "vitest"
import type { BotActions, BotFrame, BotRuntime, BotStartOptions, BotStorage, Json } from "@farm/sim"
import { createBotRuntime } from "@farm/sim"
import { createWorkerHost, type WorkerHost, type WorkerRequest } from "./worker-protocol.ts"
import { createWorkerBotRuntime, type WorkerLike, type WorkerRuntimeOptions } from "./worker-runtime.ts"

interface FakeWorkerOptions {
  /** Requests that are swallowed, as if the interpreter never answered. */
  readonly drop?: ReadonlySet<WorkerRequest["kind"]>
  /** Hold exchange requests until the test releases them. */
  readonly holdExchange?: boolean
}

class FakeWorker implements WorkerLike {
  terminated = false
  readonly requests: WorkerRequest[] = []
  readonly held: WorkerRequest[] = []
  private readonly runtime: BotRuntime
  private readonly options: FakeWorkerOptions
  private readonly host: WorkerHost
  private messageListener: ((event: { readonly data: unknown }) => void) | null = null
  private errorListener: ((event: { readonly message?: string }) => void) | null = null

  constructor(runtime: BotRuntime, options: FakeWorkerOptions = {}) {
    this.runtime = runtime
    this.options = options
    this.host = createWorkerHost(runtime, (reply, transfer) => {
      // Model the structured clone a real Worker performs, including transfer detaching buffers.
      const copy = transfer === undefined ? structuredClone(reply) : structuredClone(reply, { transfer })
      queueMicrotask(() => {
        if (!this.terminated) this.messageListener?.({ data: copy })
      })
    })
  }

  addEventListener(type: "message", listener: (event: { readonly data: unknown }) => void): void
  addEventListener(type: "error", listener: (event: { readonly message?: string }) => void): void
  addEventListener(
    type: "message" | "error",
    listener: ((event: { readonly data: unknown }) => void) | ((event: { readonly message?: string }) => void),
  ): void {
    if (type === "message") this.messageListener = listener as (event: { readonly data: unknown }) => void
    else this.errorListener = listener as (event: { readonly message?: string }) => void
  }

  postMessage(message: unknown, transfer?: Transferable[]): void {
    // A detached buffer cannot be posted again, so a second transfer throws DataCloneError.
    const request =
      transfer === undefined
        ? structuredClone(message as WorkerRequest)
        : structuredClone(message as WorkerRequest, { transfer })
    this.requests.push(request)
    if (this.options.drop?.has(request.kind)) return
    if (request.kind === "exchange" && this.options.holdExchange) {
      this.held.push(request)
      return
    }
    queueMicrotask(() => {
      if (!this.terminated) void this.host.handle(request)
    })
  }

  releaseHeld(): void {
    for (const request of this.held.splice(0, this.held.length)) void this.host.handle(request)
  }

  explode(): void {
    queueMicrotask(() => this.errorListener?.({ message: "worker exploded" }))
  }

  terminate(): void {
    this.terminated = true
    void this.runtime.dispose()
  }
}

const frame = (deviceId: string, t: number): BotFrame => ({ deviceId, observation: { phase: "game", t }, budgetMs: 50 })

const options = (overrides: Partial<BotStartOptions> = {}): BotStartOptions => ({
  sdk: [],
  seed: 1,
  buttons: ["a", "b"],
  ...overrides,
})

const actionsFor = (map: ReadonlyMap<string, BotActions>, deviceId = "d1"): BotActions => {
  const actions = map.get(deviceId)
  if (actions === undefined) throw new Error(`no actions for ${deviceId}`)
  return actions
}

const mapStorage = (data: Map<string, Json>): BotStorage => ({
  get: (key) => data.get(key),
  set: (key, value) => {
    data.set(key, value)
  },
  keys: () => [...data.keys()],
})

const withWorker = async (
  workers: readonly FakeWorkerOptions[],
  run: (runtime: BotRuntime, workers: FakeWorker[]) => Promise<void>,
  workerOptions: WorkerRuntimeOptions = {},
): Promise<void> => {
  const created: FakeWorker[] = []
  const runtime = createWorkerBotRuntime({
    ...workerOptions,
    createWorker: () => {
      const worker = new FakeWorker(createBotRuntime(), workers[created.length] ?? {})
      created.push(worker)
      return worker
    },
  })
  try {
    await run(runtime, created)
  } finally {
    await runtime.dispose()
  }
}

describe("worker bot runtime", () => {
  it("proxies check, start, exchange, pause, resume, status and stop", () =>
    withWorker([{}], async (runtime) => {
      expect(await runtime.check("return 1")).toEqual([])
      const status = await runtime.start(
        "d1",
        "let n = 0\nwhile (true) { const s = await see(); n++; log(n) }",
        options(),
      )
      expect(status).toEqual({ state: "running", error: null })
      expect(actionsFor(await runtime.exchange([frame("d1", 0)])).logs).toEqual(["1"])
      expect(runtime.status("d1")).toEqual({ state: "running", error: null })

      const snapshot = await runtime.pause("d1")
      expect(snapshot).toBeInstanceOf(Uint8Array)
      expect(runtime.status("d1")).toEqual({ state: "paused", error: null })

      expect((await runtime.resume("d1", snapshot as Uint8Array, options())).state).toBe("running")
      expect(actionsFor(await runtime.exchange([frame("d1", 0.1)])).logs).toEqual(["2"])

      runtime.stop("d1")
      expect(runtime.status("d1")).toEqual({ state: "stopped", error: null })
      expect(actionsFor(await runtime.exchange([frame("d1", 0.2)])).tapped).toBe(0)
    }))

  it("mirrors storage into the worker and streams writes back", () =>
    withWorker([{}], async (runtime, workers) => {
      const data = new Map<string, Json>([["n", 5]])
      const storage = mapStorage(data)
      await runtime.start(
        "d1",
        "while (true) { const s = await see(); store.set('n', (store.get('n') ?? 0) + 1); log(store.get('n')) }",
        options({ sdk: ["sdk.storage"], storage }),
      )
      expect(actionsFor(await runtime.exchange([frame("d1", 0)])).logs).toEqual(["6"])
      expect(data.get("n")).toBe(6)
      expect(actionsFor(await runtime.exchange([frame("d1", 0.1)])).logs).toEqual(["7"])
      expect(data.get("n")).toBe(7)

      const start = workers[0]!.requests.find((request) => request.kind === "start")
      expect(start?.kind === "start" ? start.options.storage : undefined).toEqual({ n: 5 })
    }))

  it("shares one storage mirror for every device running the same program", async () => {
    const source = "while (true) { await see(); store.set('n', (store.get('n') ?? 0) + 1) }"
    const inProcess = new Map<string, Json>()
    const direct = createBotRuntime()
    await direct.start("d1", source, options({ sdk: ["sdk.storage"], storage: mapStorage(inProcess) }))
    await direct.start("d2", source, options({ sdk: ["sdk.storage"], storage: mapStorage(inProcess) }))
    for (let tick = 0; tick < 5; tick++) {
      await direct.exchange([frame("d1", tick), frame("d2", tick)])
    }
    await direct.dispose()
    expect(inProcess.get("n")).toBe(10)

    await withWorker(
      [{}],
      async (runtime, workers) => {
        const data = new Map<string, Json>()
        const storage = mapStorage(data)
        await runtime.start("d1", source, options({ sdk: ["sdk.storage"], storage }))
        await runtime.start("d2", source, options({ sdk: ["sdk.storage"], storage }))
        for (let tick = 0; tick < 5; tick++) {
          await runtime.exchange([frame("d1", tick), frame("d2", tick)])
        }
        expect(data.get("n")).toBe(inProcess.get("n"))

        const starts = workers[0]!.requests.filter((request) => request.kind === "start")
        expect(starts.map((request) => (request.kind === "start" ? request.options.programId : undefined))).toEqual([
          "program-1",
          "program-1",
        ])
      },
      { programFor: (deviceId) => (deviceId === "d1" || deviceId === "d2" ? "program-1" : undefined) },
    )
  })

  it("does not detach the snapshot it hands to the worker", () =>
    withWorker([{}], async (runtime) => {
      await runtime.start("d1", "while (true) { await see() }", options())
      await runtime.start("d2", "while (true) { await see(); tap() }", options())
      const snapshot = await runtime.pause("d1")
      expect(snapshot).toBeInstanceOf(Uint8Array)
      const bytes = snapshot!.byteLength

      expect((await runtime.resume("d1", snapshot!, options())).state).toBe("running")
      expect(snapshot!.byteLength).toBe(bytes)
      expect((await runtime.resume("d1", snapshot!, options())).state).toBe("running")
      expect(runtime.status("d2")?.state).not.toBe("crashed")
    }))

  it("marks every bot crashed and restarts the sandbox after a worker error", () =>
    withWorker([{}, {}], async (runtime, workers) => {
      await runtime.start("d1", "while (true) { await see(); tap() }", options())
      workers[0]?.explode()
      await Promise.resolve()
      const status = runtime.status("d1")
      expect(status?.state).toBe("crashed")
      expect(status?.error).toContain("bot sandbox crashed")
      expect(workers[0]?.terminated).toBe(true)

      // A fresh worker serves the next start.
      expect((await runtime.start("d1", "while (true) { await see(); tap() }", options())).state).toBe("running")
      expect(workers).toHaveLength(2)
      expect(actionsFor(await runtime.exchange([frame("d1", 0.1)])).tapped).toBe(1)
    }))

  it("kills a sandbox that does not answer an exchange within the deadline", () =>
    withWorker(
      [{ drop: new Set(["exchange"]) }, {}],
      async (runtime, workers) => {
        await runtime.start("d1", "while (true) { await see(); tap() }", options())
        const actions = actionsFor(await runtime.exchange([frame("d1", 0)]))
        expect(actions.tapped).toBe(0)
        expect(runtime.status("d1")?.state).toBe("crashed")
        expect(runtime.status("d1")?.error).toContain("bot sandbox crashed")
        expect(workers[0]?.terminated).toBe(true)
      },
      { exchangeTimeoutMs: 40 },
    ))

  it("gives check, start and pause a deadline instead of waiting on a silent worker", async () => {
    const timeouts = { checkTimeoutMs: 30, startTimeoutMs: 30, bootTimeoutMs: 30, pauseTimeoutMs: 30 }
    await withWorker(
      [{ drop: new Set(["check"]) }, {}],
      async (runtime, workers) => {
        await runtime.start("d1", "while (true) { await see() }", options())
        expect(await runtime.check("return 1")).toEqual([])
        expect(runtime.status("d1")?.state).toBe("crashed")
        expect(workers[0]?.terminated).toBe(true)
      },
      timeouts,
    )
    await withWorker(
      [{ drop: new Set(["start"]) }, {}],
      async (runtime, workers) => {
        const status = await runtime.start("d1", "while (true) { await see() }", options())
        expect(status.state).toBe("crashed")
        expect(runtime.status("d1")?.state).toBe("crashed")
        expect(workers[0]?.terminated).toBe(true)
      },
      timeouts,
    )
    await withWorker(
      [{ drop: new Set(["pause"]) }, {}],
      async (runtime, workers) => {
        await runtime.start("d1", "while (true) { await see() }", options())
        expect(await runtime.pause("d1")).toBeNull()
        expect(runtime.status("d1")?.state).toBe("crashed")
        expect(workers[0]?.terminated).toBe(true)
      },
      timeouts,
    )
  })

  it("applies storage writes a lagging bot made after its last exchange on pause and stop", async () => {
    const data = new Map<string, Json>()
    const lateRuntime = (): BotRuntime => {
      let storage: BotStorage | undefined
      return {
        check: async () => [],
        start: async (_deviceId, _source, startOptions) => {
          storage = startOptions.storage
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
    const runtime = createWorkerBotRuntime({ createWorker: () => new FakeWorker(lateRuntime()) })
    try {
      await runtime.start(
        "d1",
        "while (true) await see()",
        options({ sdk: ["sdk.storage"], storage: mapStorage(data) }),
      )
      expect(await runtime.pause("d1")).toBeInstanceOf(Uint8Array)
      expect(data.get("late")).toBe("pause")
      runtime.stop("d1")
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(data.get("late")).toBe("stop")
    } finally {
      await runtime.dispose()
    }
  })

  it("does not crash the sandbox when a deadline spans a hidden page", async () => {
    let hidden = true
    let epoch = 0
    const visibility = {
      hidden: () => hidden,
      epoch: () => epoch,
    }
    await withWorker(
      [{ holdExchange: true }, {}],
      async (runtime, workers) => {
        await runtime.start("d1", "while (true) { await see(); tap() }", options())
        const pending = runtime.exchange([frame("d1", 0)])
        await new Promise((resolve) => setTimeout(resolve, 80))
        // The deadline elapsed while hidden: the bot is paused, not crashed.
        expect(runtime.status("d1")?.state).toBe("running")
        expect(workers[0]?.terminated).toBe(false)

        hidden = false
        epoch++
        workers[0]!.releaseHeld()
        expect(actionsFor(await pending).tapped).toBe(1)
        expect(runtime.status("d1")?.state).toBe("running")
      },
      { exchangeTimeoutMs: 30, visibility },
    )
  })
})
