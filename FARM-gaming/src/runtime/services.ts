import { Context, Effect, Layer, Random, Result, Tracer } from "effect"
import type { Command, ResultOf } from "../world/commands.ts"
import type { DomainError } from "../world/errors.ts"
import type { WorldStore } from "../world/store.ts"
import type { World } from "../world/types.ts"
import { recordingTracer, type TraceLog } from "./trace.ts"

export class WorldService extends Context.Service<
  WorldService,
  {
    readonly store: WorldStore
    readonly get: Effect.Effect<World>
    readonly dispatch: <C extends Command>(cmd: C) => Effect.Effect<ResultOf<C>, DomainError>
  }
>()("farm/World") {}

export const worldLayer = (store: WorldStore) =>
  Layer.succeed(WorldService)({
    store,
    get: Effect.sync(() => store.getState()),
    dispatch: (cmd) =>
      Effect.suspend(() => {
        const r = store.dispatch(cmd)
        return Result.isSuccess(r) ? Effect.succeed(r.success) : Effect.fail(r.failure)
      }).pipe(Effect.withSpan("world.dispatch", { attributes: { command: cmd.type } })),
  })

/** How slow each corner of the simulated internet feels. */
export type HostProfile = { readonly minMs: number; readonly maxMs: number }

export const HOST_LATENCY: Readonly<Record<string, HostProfile>> = {
  "omnivore.com": { minMs: 90, maxMs: 260 },
  "mail.omnivore.com": { minMs: 120, maxMs: 380 },
  "bank.omnivore.com": { minMs: 260, maxMs: 700 },
  "buxbonanza.biz": { minMs: 200, maxMs: 650 },
  "b0tfarm.tk": { minMs: 450, maxMs: 1300 },
}

const DEFAULT_LATENCY: HostProfile = { minMs: 120, maxMs: 500 }

export class Net extends Context.Service<
  Net,
  {
    /** Run `handler` as if it were a request to `host`, with that host's latency. */
    readonly request: <A, E, R>(
      host: string,
      name: string,
      handler: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E, R>
  }
>()("farm/Net") {}

export const netLayer = (options: { readonly latencyScale: number }) =>
  Layer.succeed(Net)({
    request: (host, name, handler) =>
      Effect.gen(function* () {
        const profile = HOST_LATENCY[host] ?? DEFAULT_LATENCY
        const ms = yield* Random.nextBetween(profile.minMs, profile.maxMs)
        if (options.latencyScale > 0) yield* Effect.sleep(ms * options.latencyScale)
        return yield* handler
      }).pipe(Effect.withSpan(`net ${host} ${name}`, { attributes: { host, name } })),
  })

export const tracerLayer = (log: TraceLog) => Layer.succeed(Tracer.Tracer)(recordingTracer(log))
