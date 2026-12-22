import { QueryClient } from "@tanstack/react-query"
import { Effect, Layer, ManagedRuntime } from "effect"
import { createBotFarm, type WorkerFactory } from "../bot/farm.ts"
import { Net, netLayer, tracerLayer, worldLayer, type WorldService } from "../runtime/services.ts"
import { createTraceLog } from "../runtime/trace.ts"
import { createWorldStore, type Persistence } from "../world/store.ts"
import type { Millis } from "../world/types.ts"

export type AppOptions = {
  readonly persistence: Persistence
  /** 1 = authentic dial-up feel, 0 = instant (tests). */
  readonly latencyScale: number
  readonly now?: () => Millis
  readonly workers?: WorkerFactory
  readonly tickMs?: number
}

/**
 * Composition root. Everything the UI touches hangs off this one object, so
 * tests can build a whole simulated internet with in-memory storage and no
 * latency.
 */
export function createApp(options: AppOptions) {
  const store = createWorldStore({
    persistence: options.persistence,
    ...(options.now ? { now: options.now } : {}),
  })
  const traces = createTraceLog()
  const runtime = ManagedRuntime.make(
    Layer.mergeAll(
      worldLayer(store),
      netLayer({ latencyScale: options.latencyScale }),
      tracerLayer(traces),
    ),
  )
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false, refetchOnWindowFocus: false, staleTime: 30_000 },
      mutations: { retry: false },
    },
  })
  const farm = createBotFarm({
    store,
    layer: tracerLayer(traces),
    ...(options.workers ? { workers: options.workers } : {}),
  })
  const tick = setInterval(() => store.dispatch({ type: "tick" }), options.tickMs ?? 1000)

  const flush = () => store.flush()
  globalThis.addEventListener?.("pagehide", flush)

  return {
    store,
    runtime,
    queryClient,
    farm,
    traces,
    latencyScale: options.latencyScale,
    /** Run an Effect as a request to `host`, with that host's latency and a trace span. */
    request<A, E>(host: string, name: string, effect: Effect.Effect<A, E, WorldService>) {
      return runtime.runPromise(
        Effect.gen(function* () {
          const net = yield* Net
          return yield* net.request(host, name, effect)
        }),
      )
    },
    dispose() {
      clearInterval(tick)
      globalThis.removeEventListener?.("pagehide", flush)
      flush()
      farm.dispose()
      void runtime.dispose()
    },
  }
}

export type App = ReturnType<typeof createApp>
