import type {
  BotActions,
  BotFrame,
  BotRuntime,
  BotStartOptions,
  BotStatus,
  BotStorage,
  Json,
  ProgramDiagnostic,
} from "@farm/sim"
import type { WireExchangeEntry, WireFrame, WireStartOptions, WorkerReply, WorkerRequest } from "./worker-protocol.ts"

const DEFAULT_EXCHANGE_TIMEOUT_MS = 2000
const DEFAULT_CHECK_TIMEOUT_MS = 5000
const DEFAULT_START_TIMEOUT_MS = 5000
/** First start may need to download and boot the interpreter chunk before it can answer. */
const DEFAULT_BOOT_TIMEOUT_MS = 15000
const DEFAULT_PAUSE_TIMEOUT_MS = 5000
const NO_ACTIONS: BotActions = { held: 0, tapped: 0, closeAd: false, clickAd: false, logs: [], lagged: false }

export interface WorkerLike {
  postMessage(message: unknown, transfer?: Transferable[]): void
  terminate(): void
  addEventListener(type: "message", listener: (event: { readonly data: unknown }) => void): void
  addEventListener(type: "error", listener: (event: { readonly message?: string }) => void): void
}

/** Test seam over `document.visibilityState`, so a backgrounded page's frozen wall clock is visible. */
export interface PageVisibility {
  hidden(): boolean
  /** Increases every time the page becomes hidden. */
  epoch(): number
}

export interface WorkerRuntimeOptions {
  /** Tests inject a fake worker; the app gets a dedicated module Worker. */
  readonly createWorker?: () => WorkerLike
  /**
   * Program id for a device. Farm storage belongs to the program, so the worker needs it to
   * share one mirror when several devices run the same program.
   */
  readonly programFor?: (deviceId: string) => string | null | undefined
  readonly visibility?: PageVisibility
  readonly exchangeTimeoutMs?: number
  readonly checkTimeoutMs?: number
  readonly startTimeoutMs?: number
  readonly bootTimeoutMs?: number
  readonly pauseTimeoutMs?: number
}

interface Deadline {
  readonly ms: number
  readonly reason: string
}

interface Pending {
  readonly kind: WorkerRequest["kind"]
  readonly resolve: (reply: WorkerReply | null) => void
  timer: ReturnType<typeof setTimeout> | null
  readonly deadline?: Deadline
  epoch: number
}

const storageSnapshot = (storage: BotStorage | undefined): Readonly<Record<string, Json>> | undefined => {
  if (storage === undefined) return undefined
  const out: Record<string, Json> = {}
  for (const key of storage.keys?.() ?? []) {
    const value = storage.get(key)
    if (value !== undefined) out[key] = value
  }
  return out
}

const wireOptions = (options: BotStartOptions, programId: string | undefined): WireStartOptions => ({
  sdk: options.sdk,
  seed: options.seed,
  buttons: options.buttons,
  storage: storageSnapshot(options.storage),
  fleet: options.fleet !== undefined,
  ...(programId === undefined ? {} : { programId }),
})

const trackedVisibility = (): PageVisibility & { dispose(): void } => {
  if (typeof document === "undefined") return { hidden: () => false, epoch: () => 0, dispose: () => {} }
  let epoch = 0
  const onChange = () => {
    if (document.visibilityState === "hidden") epoch++
  }
  document.addEventListener("visibilitychange", onChange)
  return {
    hidden: () => document.visibilityState === "hidden",
    epoch: () => epoch,
    dispose: () => document.removeEventListener("visibilitychange", onChange),
  }
}

/**
 * Why this exists: hostile bots can allocate or spin without bound. Running them in a module
 * Worker lets a stuck exchange be terminated without freezing the UI; storage/fleet cannot cross
 * postMessage because the SDK calls are synchronous, so the worker mirrors storage from the start
 * snapshot and streams writes/posts back with each reply.
 */
export const createWorkerBotRuntime = (options: WorkerRuntimeOptions = {}): BotRuntime => {
  const makeWorker =
    options.createWorker ??
    (() => new Worker(new URL("./bot-worker.ts", import.meta.url), { type: "module" }) as unknown as WorkerLike)
  const exchangeTimeoutMs = options.exchangeTimeoutMs ?? DEFAULT_EXCHANGE_TIMEOUT_MS
  const checkTimeoutMs = options.checkTimeoutMs ?? DEFAULT_CHECK_TIMEOUT_MS
  const startTimeoutMs = options.startTimeoutMs ?? DEFAULT_START_TIMEOUT_MS
  const bootTimeoutMs = options.bootTimeoutMs ?? DEFAULT_BOOT_TIMEOUT_MS
  const pauseTimeoutMs = options.pauseTimeoutMs ?? DEFAULT_PAUSE_TIMEOUT_MS
  const visibility = options.visibility ?? trackedVisibility()
  const ownVisibility = options.visibility === undefined

  const configs = new Map<string, BotStartOptions>()
  const statuses = new Map<string, BotStatus>()
  const pending = new Map<number, Pending>()
  let worker: WorkerLike | null = null
  let nextId = 1

  const crashedStatus = (reason: string): BotStatus => ({ state: "crashed", error: `bot sandbox crashed: ${reason}` })

  const clearPendingTimer = (entry: Pending): void => {
    if (entry.timer !== null) clearTimeout(entry.timer)
    entry.timer = null
  }

  const crashSandbox = (reason: string): void => {
    const crashed = crashedStatus(reason)
    for (const deviceId of statuses.keys()) statuses.set(deviceId, crashed)
    if (worker !== null) {
      worker.terminate()
      worker = null
    }
    for (const entry of pending.values()) {
      clearPendingTimer(entry)
      entry.resolve(null)
    }
    pending.clear()
  }

  const arm = (id: number, entry: Pending): void => {
    const deadline = entry.deadline
    if (deadline === undefined) return
    entry.timer = setTimeout(() => {
      const live = pending.get(id)
      if (live !== entry) return
      // A frozen/backgrounded tab stops answering without the bot being at fault: its wall
      // clock kept running, so only visible time may count against the deadline.
      const epoch = visibility.epoch()
      if (visibility.hidden() || epoch !== entry.epoch) {
        entry.epoch = epoch
        arm(id, entry)
        return
      }
      crashSandbox(deadline.reason)
    }, deadline.ms)
  }

  const ensureWorker = (): WorkerLike => {
    if (worker !== null) return worker
    const created = makeWorker()
    created.addEventListener("message", (event) => {
      const reply = event.data as WorkerReply
      const entry = pending.get(reply.id)
      if (entry === undefined) return
      clearPendingTimer(entry)
      pending.delete(reply.id)
      entry.resolve(reply)
    })
    created.addEventListener("error", (event) => crashSandbox(event.message ?? "worker error"))
    worker = created
    return created
  }

  const call = (
    kind: WorkerRequest["kind"],
    build: (id: number) => WorkerRequest,
    transfer?: Transferable[],
    deadline?: Deadline,
  ): Promise<WorkerReply | null> =>
    new Promise((resolve) => {
      const id = nextId++
      const entry: Pending = { kind, resolve, timer: null, deadline, epoch: visibility.epoch() }
      pending.set(id, entry)
      arm(id, entry)
      try {
        ensureWorker().postMessage(build(id), transfer)
      } catch (error) {
        pending.delete(id)
        clearPendingTimer(entry)
        resolve(null)
        crashSandbox(error instanceof Error ? error.message : String(error))
      }
    })

  const applyWrites = (deviceId: string, writes: readonly (readonly [string, Json])[]): void => {
    const storage = configs.get(deviceId)?.storage
    if (storage === undefined) return
    for (const [key, value] of writes) storage.set(key, value)
  }

  const applyPosts = (deviceId: string, posts: readonly Json[]): void => {
    const fleet = configs.get(deviceId)?.fleet
    if (fleet === undefined) return
    for (const message of posts) fleet.post(message)
  }

  const applyExchange = (results: readonly WireExchangeEntry[]): ReadonlyMap<string, BotActions> => {
    const actions = new Map<string, BotActions>()
    for (const result of results) {
      actions.set(result.deviceId, result.actions)
      if (result.status !== null) statuses.set(result.deviceId, result.status)
      applyWrites(result.deviceId, result.writes)
      applyPosts(result.deviceId, result.posts)
    }
    return actions
  }

  const statusOf = (deviceId: string): BotStatus => statuses.get(deviceId) ?? { state: "stopped", error: null }

  const programIdOf = (deviceId: string): string | undefined => options.programFor?.(deviceId) ?? undefined

  const startDeadline = (what: string): Deadline => {
    if (worker === null) return { ms: bootTimeoutMs, reason: `no ${what} reply while booting the bot sandbox` }
    return { ms: startTimeoutMs, reason: `no ${what} reply within ${startTimeoutMs}ms` }
  }

  return {
    async check(source: string): Promise<readonly ProgramDiagnostic[]> {
      const reply = await call("check", (id) => ({ id, kind: "check", source }), undefined, {
        ms: worker === null ? bootTimeoutMs : checkTimeoutMs,
        reason: "no check reply from the bot sandbox",
      })
      return reply?.ok === true && reply.kind === "check" ? reply.diagnostics : []
    },

    async start(deviceId: string, source: string, startOptions: BotStartOptions): Promise<BotStatus> {
      configs.set(deviceId, startOptions)
      statuses.set(deviceId, { state: "starting", error: null })
      const wire = wireOptions(startOptions, programIdOf(deviceId))
      const reply = await call(
        "start",
        (id) => ({ id, kind: "start", deviceId, source, options: wire }),
        undefined,
        startDeadline("start"),
      )
      const status: BotStatus =
        reply?.ok === true && (reply.kind === "start" || reply.kind === "resume")
          ? reply.status
          : reply?.ok === false
            ? { state: "crashed", error: reply.error }
            : statusOf(deviceId)
      statuses.set(deviceId, status)
      return status
    },

    async resume(deviceId: string, snapshot: Uint8Array, startOptions: BotStartOptions): Promise<BotStatus> {
      configs.set(deviceId, startOptions)
      statuses.set(deviceId, { state: "starting", error: null })
      // Transfer a copy: a save is resumed again after a later power cycle, and transferring the
      // caller's buffer would detach the farm's own snapshot.
      const copy = snapshot.slice()
      const wire = wireOptions(startOptions, programIdOf(deviceId))
      const reply = await call(
        "resume",
        (id) => ({ id, kind: "resume", deviceId, snapshot: copy, options: wire }),
        [copy.buffer as ArrayBuffer],
        startDeadline("resume"),
      )
      const status: BotStatus =
        reply?.ok === true && (reply.kind === "start" || reply.kind === "resume")
          ? reply.status
          : reply?.ok === false
            ? { state: "crashed", error: reply.error }
            : statusOf(deviceId)
      statuses.set(deviceId, status)
      return status
    },

    async exchange(frames: readonly BotFrame[]): Promise<ReadonlyMap<string, BotActions>> {
      if (frames.length === 0) return new Map()
      const wire: WireFrame[] = frames.map((frame) => {
        const inbox = configs.get(frame.deviceId)?.fleet?.inbox()
        return inbox !== undefined && inbox.length > 0
          ? { deviceId: frame.deviceId, observation: frame.observation, budgetMs: frame.budgetMs, inbox }
          : { deviceId: frame.deviceId, observation: frame.observation, budgetMs: frame.budgetMs }
      })
      const reply = await call("exchange", (id) => ({ id, kind: "exchange", frames: wire }), undefined, {
        ms: exchangeTimeoutMs,
        reason: `no exchange reply within ${exchangeTimeoutMs}ms`,
      })
      if (reply?.ok === true && reply.kind === "exchange") {
        const actions = applyExchange(reply.results)
        const out = new Map<string, BotActions>()
        for (const frame of frames) out.set(frame.deviceId, actions.get(frame.deviceId) ?? NO_ACTIONS)
        return out
      }
      const out = new Map<string, BotActions>()
      for (const frame of frames) out.set(frame.deviceId, NO_ACTIONS)
      return out
    },

    async pause(deviceId: string): Promise<Uint8Array | null> {
      const reply = await call("pause", (id) => ({ id, kind: "pause", deviceId }), undefined, {
        ms: pauseTimeoutMs,
        reason: `no pause reply within ${pauseTimeoutMs}ms`,
      })
      if (reply?.ok !== true || reply.kind !== "pause") return null
      if (reply.status !== null) statuses.set(deviceId, reply.status)
      applyWrites(deviceId, reply.writes)
      applyPosts(deviceId, reply.posts)
      return reply.snapshot
    },

    stop(deviceId: string): void {
      statuses.set(deviceId, { state: "stopped", error: null })
      const active = worker
      const config = configs.get(deviceId)
      if (active === null) {
        configs.delete(deviceId)
        return
      }
      // The stop reply carries writes a lagging program made after the last exchange; keep the
      // config until it lands, but never let a silent worker leak the pending entry. A stop/start
      // race must not delete (or write through) the replacement config.
      const id = nextId++
      const entry: Pending = {
        kind: "stop",
        resolve: (reply) => {
          if (reply?.ok === true && reply.kind === "stop") {
            if (config?.storage !== undefined) {
              for (const [key, value] of reply.writes) config.storage.set(key, value)
            }
            if (config?.fleet !== undefined) {
              for (const message of reply.posts) config.fleet.post(message)
            }
          }
          if (configs.get(deviceId) === config) configs.delete(deviceId)
        },
        timer: null,
        epoch: visibility.epoch(),
      }
      pending.set(id, entry)
      entry.timer = setTimeout(() => {
        if (pending.get(id) === entry) {
          pending.delete(id)
          if (configs.get(deviceId) === config) configs.delete(deviceId)
        }
      }, pauseTimeoutMs)
      try {
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- DedicatedWorker.postMessage has no targetOrigin.
        active.postMessage({ id, kind: "stop", deviceId } satisfies WorkerRequest)
      } catch {
        configs.delete(deviceId)
        pending.delete(id)
        clearPendingTimer(entry)
        entry.resolve(null)
      }
    },

    status(deviceId: string): BotStatus | null {
      return statuses.get(deviceId) ?? null
    },

    async dispose(): Promise<void> {
      const active = worker
      if (ownVisibility) (visibility as PageVisibility & { dispose(): void }).dispose()
      if (active === null) return
      try {
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- DedicatedWorker.postMessage has no targetOrigin.
        active.postMessage({ id: nextId++, kind: "dispose" } satisfies WorkerRequest)
      } catch {
        // The worker is already gone; terminate below is the cleanup that matters.
      }
      for (const entry of pending.values()) {
        clearPendingTimer(entry)
        entry.resolve(null)
      }
      pending.clear()
      active.terminate()
      worker = null
    },
  }
}
