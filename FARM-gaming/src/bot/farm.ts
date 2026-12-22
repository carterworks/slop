import { Data, Effect, Exit, FiberMap, Layer, ManagedRuntime, Result, Scope } from "effect"
import { botSpec, canBotPlay } from "../farm/catalog.ts"
import { type GameId } from "../games/registry.ts"
import { addBux, bux, type Bux } from "../lib/money.ts"
import { programFor } from "../farm/programs.ts"
import { describeError } from "../world/errors.ts"
import type { WorldStore } from "../world/store.ts"
import type { World } from "../world/types.ts"
import type { BotFrame, BotGameResult } from "./engine.ts"
import type { FromWorker, ToWorker } from "./protocol.ts"

export type SlotStatus =
  | { readonly phase: "idle" }
  | {
      readonly phase: "running"
      /** Measured since the slot started; null until the first payout. */
      readonly buxPerMinute: number | null
      readonly game: GameId
      readonly frame: BotFrame | null
      readonly games: number
      readonly earned: Bux
      readonly lastScore: number | null
    }
  | { readonly phase: "captcha"; readonly games: number; readonly earned: Bux }
  | {
      readonly phase: "error"
      readonly game: GameId
      readonly kind: string
      readonly message: string
      readonly line?: number
    }

export type SlotLive = { readonly status: SlotStatus; readonly logs: readonly string[] }

const START_TIMEOUT_MS = 15_000
export const WORKER_DIDNT_START =
  "FARMhand's bot engine couldn't start in this browser. Try reloading the page."

class WorkerCrashed extends Data.TaggedError("WorkerCrashed")<{ readonly message: string }> {}

/** Spawns the isolated worker that actually executes a player's script. */
export type WorkerFactory = () => Worker

export const defaultWorkerFactory: WorkerFactory = () =>
  new Worker(new URL("./worker.ts", import.meta.url), { type: "module", name: "farmhand-bot" })

const LOG_LIMIT = 60

const captchaClear = (w: World) => w.profile?.bux?.captcha.status !== "required"

/**
 * Runs every enabled FARMhand slot as an Effect fiber. Each game runs in a
 * fresh Web Worker so a runaway script can only freeze itself; interrupting
 * the fiber terminates the worker.
 */
export function createBotFarm(options: {
  store: WorldStore
  workers?: WorkerFactory
  /** Services for bot fibers, e.g. the app's recording tracer so bot spans show in Page Info. */
  layer?: Layer.Layer<never>
  /** How long a new worker may stay silent before its engine counts as failed to load. */
  startTimeoutMs?: number
}) {
  const { store } = options
  const workers = options.workers ?? defaultWorkerFactory
  const runtime = ManagedRuntime.make(options.layer ?? Layer.empty)
  const scope = Effect.runSync(Scope.make())
  const fibers = Effect.runSync(FiberMap.make<number>().pipe(Scope.provide(scope)))
  const running = new Map<number, string>()
  let live: readonly SlotLive[] = []
  const listeners = new Set<() => void>()

  const emit = () => {
    for (const l of listeners) l()
  }

  const update = (index: number, f: (s: SlotLive) => SlotLive) => {
    const current = live[index] ?? { status: { phase: "idle" }, logs: [] }
    const next = [...live]
    while (next.length <= index) next.push({ status: { phase: "idle" }, logs: [] })
    next[index] = f(current)
    live = next
    emit()
  }

  const setStatus = (index: number, status: SlotStatus) => update(index, (s) => ({ ...s, status }))
  const log = (index: number, line: string) =>
    update(index, (s) => ({ ...s, logs: [...s.logs, line].slice(-LOG_LIMIT) }))

  // acquireUseRelease, not a callback finalizer: those only run on interrupt, which leaked
  // one worker per finished game.
  const playOnce = (index: number, msg: ToWorker, onFrame: (f: BotFrame) => void) =>
    Effect.acquireUseRelease(
      Effect.sync(workers),
      (worker) => listen(worker, index, msg, onFrame),
      (worker) => Effect.sync(() => worker.terminate()),
    )

  const listen = (worker: Worker, index: number, msg: ToWorker, onFrame: (f: BotFrame) => void) =>
    Effect.callback<BotGameResult, WorkerCrashed>((resume) => {
      // A worker whose code fails to load (the old script sandbox once did, in Safari) fires no error
      // event in every browser; without this the slot would say "farming" forever.
      const silent = setTimeout(
        () => resume(Effect.fail(new WorkerCrashed({ message: WORKER_DIDNT_START }))),
        options.startTimeoutMs ?? START_TIMEOUT_MS,
      )
      worker.addEventListener("message", (event: MessageEvent<FromWorker>) => {
        clearTimeout(silent)
        const m = event.data
        if (m.type === "ready") return
        if (m.type === "frame") onFrame(m.frame)
        else if (m.type === "log") log(index, m.line)
        else if (m.type === "done") resume(Effect.succeed(m.result))
        else resume(Effect.fail(new WorkerCrashed({ message: m.message })))
      })
      worker.addEventListener("error", (e) =>
        resume(Effect.fail(new WorkerCrashed({ message: e.message || "The bot worker crashed." }))),
      )
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Worker.postMessage has no targetOrigin
      worker.postMessage(msg)
      return Effect.sync(() => clearTimeout(silent))
    })

  const waitForCaptchaClear = Effect.callback<void>((resume) => {
    if (captchaClear(store.getState())) return resume(Effect.void)
    const unsubscribe = store.subscribe((w) => {
      if (captchaClear(w)) {
        unsubscribe()
        resume(Effect.void)
      }
    })
    return Effect.sync(unsubscribe)
  })

  const slotLoop = (index: number, game: GameId) =>
    Effect.gen(function* () {
      let games = 0
      let earned = bux(0)
      let lastScore: number | null = null
      const startedAt = Date.now()
      let buxPerMinute: number | null = null
      setStatus(index, {
        phase: "running",
        game,
        frame: null,
        games,
        earned,
        lastScore,
        buxPerMinute,
      })
      while (true) {
        // Checked before each game: one played during a CAPTCHA can't be paid.
        if (!captchaClear(store.getState())) {
          setStatus(index, { phase: "captcha", games, earned })
          yield* waitForCaptchaClear
        }
        const farm = store.getState().profile?.farm
        if (!farm) return "gone" as const
        const spec = botSpec(farm.upgrades)
        const msg: ToWorker = {
          type: "play",
          game,
          program: programFor(farm, game),
          spec: { actLagMs: spec.actLagMs, speed: spec.speed },
          seed: Math.floor(Math.random() * 2 ** 32),
        }
        const result = yield* playOnce(index, msg, (frame) =>
          setStatus(index, {
            phase: "running",
            game,
            frame,
            games,
            earned,
            lastScore,
            buxPerMinute,
          }),
        ).pipe(
          // A dead worker is a failed game like any other, so the slot shows it and stops.
          Effect.catchTag("WorkerCrashed", (e) =>
            Effect.succeed<BotGameResult>({
              kind: "failed",
              score: 0,
              error: { kind: "WorkerCrashed", message: e.message },
            }),
          ),
          Effect.withSpan("bot.game", { attributes: { slot: index, game } }),
        )

        if (result.kind === "failed") {
          setStatus(index, { phase: "error", game, ...result.error })
          log(index, `ERROR ${result.error.kind}: ${result.error.message}`)
          return "failed" as const
        }
        const paid = store.dispatch({ type: "recordGame", game, score: result.score, by: "bot" })
        lastScore = result.score
        if (Result.isFailure(paid) && paid.failure._tag === "CaptchaRequired") {
          log(index, "BuxBonanza wants a human. Waiting for CAPTCHA...")
          setStatus(index, { phase: "captcha", games, earned })
          yield* waitForCaptchaClear
          continue
        }
        if (Result.isFailure(paid)) {
          // Anything but a CAPTCHA won't fix itself; looping would silently throw games away.
          setStatus(index, {
            phase: "error",
            game,
            kind: paid.failure._tag,
            message: describeError(paid.failure),
          })
          log(index, `ERROR ${paid.failure._tag}: ${describeError(paid.failure)}`)
          return "failed" as const
        }
        if (Result.isSuccess(paid)) {
          games++
          earned = addBux(earned, paid.success)
          buxPerMinute = Math.round(earned / Math.max(1, (Date.now() - startedAt) / 60_000))
          log(index, `game over: ${result.score} pts, +${paid.success} Bux`)
        }
        setStatus(index, {
          phase: "running",
          game,
          frame: null,
          games,
          earned,
          lastScore,
          buxPerMinute,
        })
      }
    })

  const reconcile = (world: World) => {
    const farm = world.profile?.farm
    const signedIn = world.profile?.signedIn ?? false
    const slots = farm && farm.installed && signedIn ? farm.slots : []
    const count = farm ? botSpec(farm.upgrades).slotCount : 0
    const wanted = new Map<number, string>()
    slots.forEach((slot, index) => {
      if (index < count && slot.enabled && farm && canBotPlay(slot.game, farm.upgrades)) {
        wanted.set(index, slot.game)
      }
    })
    for (const [index] of running) {
      if (!wanted.has(index)) {
        running.delete(index)
        runtime.runFork(FiberMap.remove(fibers, index))
        const status = live[index]?.status
        if (status && status.phase !== "error") setStatus(index, { phase: "idle" })
      }
    }
    for (const [index, game] of wanted) {
      if (running.get(index) === game) continue
      running.set(index, game)
      update(index, (s) => ({ ...s, logs: [...s.logs, `starting ${game}...`].slice(-LOG_LIMIT) }))
      const loop = slotLoop(index, game as GameId).pipe(
        Effect.tap((ending) =>
          Effect.sync(() => {
            running.delete(index)
            // Disable outside this fiber so reconcile never interrupts the fiber it runs in.
            if (ending === "failed") {
              queueMicrotask(() =>
                store.dispatch({ type: "setSlot", index, game: game as GameId, enabled: false }),
              )
            }
          }),
        ),
      )
      runtime.runFork(FiberMap.run(fibers, index, loop))
    }
  }

  const unsubscribe = store.subscribe((w) => reconcile(w))
  reconcile(store.getState())

  return {
    getSnapshot: () => live,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    clearLogs: (index: number) => update(index, (s) => ({ ...s, logs: [] })),
    dispose() {
      unsubscribe()
      Effect.runSync(Scope.close(scope, Exit.void))
      void runtime.dispose()
    },
  }
}

export type BotFarm = ReturnType<typeof createBotFarm>
