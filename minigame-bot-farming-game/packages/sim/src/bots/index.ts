import type { DeviceId, Json, ProgramDiagnostic } from "../api.ts"
import type { Diagnostic } from "psychoscript"
import { createRng, type Rng } from "../rng.ts"
import { installSetImmediate } from "./shim.ts"
import type { BotActions, BotFleet, BotFrame, BotRuntime, BotStartOptions, BotStatus, BotStorage } from "./types.ts"

import type * as PsychoscriptModule from "psychoscript"

type Psychoscript = typeof PsychoscriptModule
type Program = ReturnType<ReturnType<Psychoscript["Runtime"]["make"]>["program"]>
type Outcome = Awaited<ReturnType<Program["run"]>>

const DEFAULT_WATCHDOG_MS = 3000
/** Observations carry `t` at 0.1 s resolution; use the same step when the game time is unknown. */
const FALLBACK_POLL_SECONDS = 0.1
const LOG_LINE_LIMIT = 200
const LOG_LIMIT = 20
/** Armed timers overflow above 2^31-1 ms. */
const MAX_TIMER_MS = 2_147_483_647
const MAX_ERROR_CHARS = 300
const MAX_STORAGE_VALUE_CHARS = 4096
const MAX_STORAGE_KEYS = 256
const MAX_SNAPSHOT_BYTES = 256 * 1024
const RESERVED_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"])

type RunSignal = NonNullable<Parameters<Program["run"]>[0]>["signal"]

/** The host facilities this module needs; declared here so sim stays free of DOM/Node type deps. */
interface HostRuntime {
  readonly performance: { now(): number }
  readonly AbortController: new () => { abort(reason?: unknown): void; readonly signal: RunSignal }
  setTimeout(callback: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

const env = globalThis as unknown as HostRuntime
type RunAbort = InstanceType<HostRuntime["AbortController"]>

/**
 * Wall-clock time from the host at call time. Never cache the function: the worker may swap in a
 * monotonic fuel clock (and tests install fake ones) after this module loads.
 */
const clock = (): number => env.performance.now()

const STATUS_RUNNING: BotStatus = { state: "running", error: null }
const STATUS_PAUSED: BotStatus = { state: "paused", error: null }
const STATUS_STOPPED: BotStatus = { state: "stopped", error: null }
const NO_LOGS: readonly string[] = []
const NO_ACTIONS: BotActions = { held: 0, tapped: 0, closeAd: false, clickAd: false, logs: NO_LOGS, lagged: false }

let psychoscript: Promise<Psychoscript> | null = null

/** The interpreter is a separate chunk in the web build, so it is imported only when a bot runs. */
const loadPsychoscript = (): Promise<Psychoscript> => {
  psychoscript ??= (async () => {
    installSetImmediate()
    return import("psychoscript")
  })()
  return psychoscript
}

const formatDiagnostic = (diagnostic: Diagnostic): string => diagnostic.message

const formatWatchdog = (ms: number): string => (ms % 1000 === 0 ? `${ms / 1000}s` : `${ms}ms`)

const stringify = (value: unknown): string => {
  if (typeof value === "string") return value
  if (value === undefined) return "undefined"
  try {
    const text = JSON.stringify(value)
    return text === undefined ? String(value) : text
  } catch {
    return String(value)
  }
}

const truncateLine = (text: string): string =>
  text.length <= LOG_LINE_LIMIT ? text : `${text.slice(0, LOG_LINE_LIMIT - 1)}…`

const truncateError = (text: string): string =>
  text.length <= MAX_ERROR_CHARS ? text : `${text.slice(0, MAX_ERROR_CHARS - 1)}…`

type Waiter =
  | { readonly kind: "see"; readonly resolve: (observation: Json) => void }
  | { readonly kind: "wait"; readonly resolve: () => void; readonly key: string; remaining: number }

interface BotMetadata {
  readonly rng?: readonly number[]
  readonly held?: number
  readonly waits?: ReadonlyMap<string, number>
}

type JsonRecord = { readonly [key: string]: Json }

const readRecord = (value: Json): JsonRecord | null =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as JsonRecord) : null

const readMetadata = (metadata: Json): BotMetadata => {
  const record = readRecord(metadata)
  if (record === null) return {}
  const rng = record.rng
  const held = record.held
  const waits = new Map<string, number>()
  const rawWaits = record.waits
  if (typeof rawWaits === "object" && rawWaits !== null && !Array.isArray(rawWaits)) {
    for (const [key, value] of Object.entries(rawWaits)) {
      if (typeof value === "number" && Number.isFinite(value) && value > 0) waits.set(key, value)
    }
  }
  return {
    rng: Array.isArray(rng) && rng.length === 4 && rng.every((n) => typeof n === "number") ? rng : undefined,
    held: typeof held === "number" ? held : undefined,
    waits: waits.size === 0 ? undefined : waits,
  }
}

const readField = (observation: Json, field: string): Json => {
  const record = readRecord(observation)
  return record === null ? null : (record[field] ?? null)
}

class Bot {
  readonly deviceId: DeviceId
  readonly options: BotStartOptions
  /** Host-clock deadline of the run's current uninterrupted stretch, for the watchdog. */
  watchdogDue = Number.POSITIVE_INFINITY
  /** Deadline of the exchange currently waiting on this bot. */
  deadline = Number.POSITIVE_INFINITY
  settled = true
  lagged = false
  status: BotStatus = { state: "starting", error: null }

  private readonly settleListeners = new Set<() => void>()
  /** Cross-exchange lag: set by host calls that arrive while the bot is parked. */
  lagPending = false
  private readonly host: BotHost
  private readonly ps: Psychoscript
  private readonly storage: BotStorage
  private readonly storageKeys: Set<string>
  private readonly fleet: BotFleet | null
  private program: Program | null = null
  private abort: RunAbort | null = null
  private held = 0
  private tapped = 0
  private closePending = false
  private clickPending = false
  private logs: string[] = []
  private rng: Rng
  /** Seconds left per in-flight `wait()` call, keyed by psychoscript's call key so a resume continues it. */
  private waits = new Map<string, number>()
  private waiter: Waiter | null = null
  private observation: Json | null = null
  private hasObservation = false
  private lastPhase: Json = null
  private lastT: number | null = null
  private hasLast = false
  private run: RunHandle | null = null

  constructor(host: BotHost, ps: Psychoscript, deviceId: DeviceId, options: BotStartOptions) {
    this.host = host
    this.ps = ps
    this.deviceId = deviceId
    this.options = options
    const memory = new Map<string, Json>()
    this.storage = options.storage ?? {
      get: (key) => memory.get(key),
      set: (key, value) => {
        memory.set(key, value)
      },
      keys: () => [...memory.keys()],
    }
    this.storageKeys = new Set(this.storage.keys?.() ?? [])
    this.fleet = options.fleet ?? null
    this.rng = createRng(options.seed)
  }

  get live(): boolean {
    return this.status.state === "running"
  }

  start(source: string): Promise<BotStatus> {
    try {
      return this.launchAndWait(this.makeRuntime().program(source))
    } catch (error) {
      this.fail(`Program failed to load: ${error instanceof Error ? error.message : String(error)}`)
      return Promise.resolve(this.status)
    }
  }

  resume(bytes: Uint8Array): Promise<BotStatus> {
    try {
      return this.launchAndWait(this.makeRuntime().resume(bytes))
    } catch (error) {
      this.fail(`Cannot resume this bot: ${error instanceof Error ? error.message : String(error)}`)
      return Promise.resolve(this.status)
    }
  }

  /** Ends the run and reports `crashed` before the interpreter sees the abort. */
  fail(error: string): void {
    const state = this.status.state
    if (state === "crashed" || state === "stopped" || state === "paused") return
    this.status = { state: "crashed", error: truncateError(error) }
    this.held = 0
    this.waiter = null
    this.waits.clear()
    this.lagPending = false
    this.dropObservation()
    this.watchdogDue = Number.POSITIVE_INFINITY
    const abort = this.abort
    this.abort = null
    abort?.abort(error)
    this.settle()
  }

  watchdog(): void {
    this.watchdogDue = Number.POSITIVE_INFINITY
    this.fail(`watchdog: no see() for ${formatWatchdog(this.host.watchdogMs)}`)
  }

  stop(): void {
    if (this.status.state === "stopped") return
    this.status = STATUS_STOPPED
    this.held = 0
    this.tapped = 0
    this.closePending = false
    this.clickPending = false
    this.logs = []
    this.waiter = null
    this.waits.clear()
    this.lagPending = false
    this.dropObservation()
    this.watchdogDue = Number.POSITIVE_INFINITY
    const abort = this.abort
    this.abort = null
    abort?.abort("stopped")
    this.program = null
    this.settle()
  }

  async suspend(): Promise<Uint8Array | null> {
    const program = this.program
    if (program === null || this.status.state !== "running") return null
    if (this.waits.size > 0) this.syncMetadata()
    let outcome: Outcome
    try {
      outcome = await program.suspend({ maxBytes: MAX_SNAPSHOT_BYTES })
    } catch {
      return null
    }
    if (outcome.ok !== "suspended") return null
    this.status = STATUS_PAUSED
    this.watchdogDue = Number.POSITIVE_INFINITY
    this.waiter = null
    this.lagPending = false
    this.dropObservation()
    this.program = null
    this.abort = null
    this.settle()
    return this.ps.toBytes(outcome.state)
  }

  deliver(observation: Json): void {
    const elapsed = this.recordObservation(observation)
    const waiter = this.waiter
    this.waiter = null
    if (waiter === null) {
      this.observation = observation
      this.hasObservation = true
      return
    }
    if (waiter.kind === "see") {
      this.beginRunning()
      waiter.resolve(observation)
      return
    }
    waiter.remaining -= elapsed
    if (waiter.remaining <= 0) {
      this.waits.delete(waiter.key)
      this.syncMetadata()
      this.beginRunning()
      // Do not let a frame from before the wait satisfy the following see().
      this.dropObservation()
      waiter.resolve()
      return
    }
    this.waits.set(waiter.key, waiter.remaining)
    this.syncMetadata()
    this.waiter = waiter
    this.parked()
  }

  takeActions(lagged: boolean): BotActions {
    const actions: BotActions = {
      held: this.held,
      tapped: this.tapped,
      closeAd: this.closePending,
      clickAd: this.clickPending,
      logs: this.logs.length === 0 ? NO_LOGS : this.logs,
      lagged,
    }
    this.tapped = 0
    this.closePending = false
    this.clickPending = false
    this.logs = []
    return actions
  }

  settle(): void {
    if (this.settled) return
    this.settled = true
    if (clock() > this.deadline) this.lagged = true
    for (const listener of this.settleListeners) {
      this.settleListeners.delete(listener)
      listener()
    }
  }

  /** Settle notifications are a set: start() and exchange() may both be waiting on one bot. */
  addSettle(listener: () => void): () => void {
    this.settleListeners.add(listener)
    return () => this.settleListeners.delete(listener)
  }

  private launchAndWait(program: Program): Promise<BotStatus> {
    return new Promise<BotStatus>((resolve) => {
      this.settled = false
      this.addSettle(() => resolve(this.status))
      this.launch(program)
    })
  }

  private launch(program: Program): void {
    this.program = program
    const abort = new env.AbortController()
    this.abort = abort
    this.status = STATUS_RUNNING
    this.beginRunning()
    program.run({ signal: abort.signal }).then(
      (outcome) => this.onOutcome(outcome),
      (error: unknown) => this.onAbort(error),
    )
  }

  private onOutcome(outcome: Outcome): void {
    this.abort = null
    if (outcome.ok === "suspended") {
      this.settle()
      return
    }
    if (outcome.ok) {
      this.fail("Program ended: a bot program must loop forever on see(); deploy it again to restart.")
      return
    }
    this.fail(formatDiagnostic(outcome.error))
  }

  private onAbort(error: unknown): void {
    this.abort = null
    if (error instanceof Error && error.name === "AbortError") {
      this.settle()
      return
    }
    this.fail(`Program failed to run: ${error instanceof Error ? error.message : String(error)}`)
  }

  private beginRunning(): void {
    this.watchdogDue = clock() + this.host.watchdogMs
    this.host.noteWatchdog(this)
  }

  private parked(): void {
    this.watchdogDue = Number.POSITIVE_INFINITY
    this.settle()
  }

  /**
   * Work from a second async loop while the main loop is parked in see()/wait(): re-arm the
   * watchdog and report lag instead of letting the extra loop run outside every budget.
   */
  private activity(): void {
    if (!this.settled && this.waiter === null) return
    if (this.status.state !== "running") return
    this.lagPending = true
    this.beginRunning()
  }

  private dropObservation(): void {
    this.observation = null
    this.hasObservation = false
  }

  private recordObservation(observation: Json): number {
    const phase = readField(observation, "phase")
    const rawT = readField(observation, "t")
    const t = typeof rawT === "number" && Number.isFinite(rawT) ? rawT : null
    let elapsed = FALLBACK_POLL_SECONDS
    if (this.hasLast && phase === this.lastPhase && t !== null && this.lastT !== null) elapsed = t - this.lastT
    this.hasLast = true
    this.lastPhase = phase
    this.lastT = t
    return elapsed > 0 ? elapsed : 0
  }

  private makeRuntime(): ReturnType<Psychoscript["Runtime"]["make"]> {
    return this.ps.Runtime.make({
      limits: { maxOutputBytes: 64_000 },
      translate: { functions: "drop", promises: "await" },
      globals: (run) => this.globals(run),
    })
  }

  private globals(run: { readonly metadata: Json }): Record<string, unknown> {
    const host = this.ps.Host
    this.restore(run)

    const globals: Record<string, unknown> = {
      see: host.fn(() => this.see(), { type: "async", idempotent: true }),
      tap: host.fn((args) => {
        this.activity()
        this.tapped |= this.buttonBit(args[0], true)
      }),
      press: host.fn((args) => {
        this.activity()
        this.setHeld(args[0], true)
      }),
      release: host.fn((args) => {
        this.activity()
        this.setHeld(args[0], false)
      }),
      closeAd: host.fn(() => {
        this.activity()
        this.closePending = true
      }),
      clickAd: host.fn(() => {
        this.activity()
        this.clickPending = true
      }),
      log: host.fn((values) => {
        this.activity()
        this.addLog(values)
      }),
    }

    const sdk = this.options.sdk
    if (sdk.includes("sdk.timing")) {
      globals.wait = host.fn((args, call) => this.wait(args[0], call.key), { type: "async", idempotent: true })
      globals.rng = host.fn(() => {
        this.activity()
        const value = this.rng.next()
        this.syncMetadata()
        return value
      })
    }
    if (sdk.includes("sdk.storage")) {
      globals.store = {
        get: host.fn((args) => {
          this.activity()
          return this.storageGet(args[0])
        }),
        set: host.fn((args) => {
          this.activity()
          this.storageSet(args[0], args[1])
        }),
      }
    }
    if (sdk.includes("sdk.fleet")) {
      globals.fleet = {
        post: host.fn((args) => {
          this.activity()
          this.fleetPost(args[0])
        }),
        inbox: host.fn(() => {
          this.activity()
          return this.fleetInbox()
        }),
      }
    }
    return globals
  }

  private restore(run: { readonly metadata: Json }): void {
    const metadata = readMetadata(run.metadata)
    if (metadata.held !== undefined) this.held = metadata.held
    if (metadata.rng !== undefined) this.rng = createRng(metadata.rng as readonly [number, number, number, number])
    this.waits = metadata.waits === undefined ? new Map() : new Map(metadata.waits)
    this.run = run
  }

  private syncMetadata(): void {
    const run = this.run
    if (run === null) return
    const waits: Record<string, number> = {}
    for (const [key, remaining] of this.waits) waits[key] = remaining
    run.metadata = { rng: this.rng.state(), held: this.held, waits }
  }

  private see(): Promise<Json> {
    if (this.waiter !== null) {
      throw this.ps.Host.fail("Busy", "see()/wait() is already pending: await it before calling another.", [])
    }
    if (this.hasObservation) {
      const observation = this.observation
      this.dropObservation()
      this.settled = false
      this.beginRunning()
      return Promise.resolve(observation as Json)
    }
    this.dropObservation()
    return new Promise<Json>((resolve) => {
      this.waiter = { kind: "see", resolve }
      this.parked()
    })
  }

  private wait(seconds: unknown, key: string): Promise<void> {
    if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) {
      throw this.ps.Host.fail("BadArgument", "wait(seconds) needs a non-negative number of seconds.", [])
    }
    if (this.waiter !== null) {
      throw this.ps.Host.fail("Busy", "see()/wait() is already pending: await it before calling another.", [])
    }
    const remaining = this.waits.get(key) ?? seconds
    this.dropObservation()
    return new Promise<void>((resolve) => {
      this.waits.set(key, remaining)
      this.syncMetadata()
      this.waiter = { kind: "wait", key, resolve, remaining }
      this.parked()
    })
  }

  private setHeld(name: unknown, down: boolean): void {
    const bit = this.buttonBit(name, false)
    this.held = down ? this.held | bit : this.held & ~bit
    this.syncMetadata()
  }

  private buttonBit(name: unknown, allowDefault: boolean): number {
    const buttons = this.options.buttons
    if (name === undefined) {
      if (allowDefault) {
        if (buttons.length === 0) {
          throw this.ps.Host.fail("UnknownButton", "This game has no buttons to tap.", [])
        }
        return 1
      }
      throw this.ps.Host.fail("UnknownButton", `A button name is required. Valid buttons: ${this.validButtons()}`, [
        ...buttons,
      ])
    }
    const text = stringify(name)
    const index = buttons.indexOf(text)
    if (index < 0) {
      throw this.ps.Host.fail("UnknownButton", `Unknown button "${text}". Valid buttons: ${this.validButtons()}`, [
        ...buttons,
      ])
    }
    return 1 << index
  }

  private validButtons(): string {
    return this.options.buttons.length === 0 ? "none" : this.options.buttons.join(", ")
  }

  private addLog(values: ReadonlyArray<unknown>): void {
    let line = ""
    for (let i = 0; i < values.length; i++) {
      if (i > 0) line += " "
      line += stringify(values[i])
    }
    if (this.logs.length >= LOG_LIMIT) this.logs.shift()
    this.logs.push(truncateLine(line))
  }

  private storageKey(key: unknown): string {
    const text = stringify(key)
    if (RESERVED_KEYS.has(text)) {
      throw this.ps.Host.fail("BadKey", `Storage key "${text}" is reserved.`, [])
    }
    return text
  }

  private storageGet(key: unknown): Json | undefined {
    return this.storage.get(this.storageKey(key))
  }

  private storageSet(key: unknown, value: unknown): void {
    const text = this.storageKey(key)
    if (!this.storageKeys.has(text) && this.storageKeys.size >= MAX_STORAGE_KEYS) {
      throw this.ps.Host.fail("StorageLimit", `store keeps at most ${MAX_STORAGE_KEYS} keys per program.`, [])
    }
    let encoded: string | undefined
    try {
      encoded = JSON.stringify(value)
    } catch {
      encoded = undefined
    }
    if (encoded === undefined) {
      throw this.ps.Host.fail("BadValue", "store.set(key, value) needs a JSON value.", [])
    }
    if (encoded.length > MAX_STORAGE_VALUE_CHARS) {
      throw this.ps.Host.fail(
        "StorageLimit",
        `store.set value is ${encoded.length} characters; the limit is ${MAX_STORAGE_VALUE_CHARS} (4 KB).`,
        [],
      )
    }
    this.storage.set(text, value as Json)
    this.storageKeys.add(text)
  }

  private fleetPost(message: unknown): void {
    this.fleet?.post(message as Json)
  }

  private fleetInbox(): readonly Json[] {
    return this.fleet?.inbox() ?? []
  }
}

/** structural stand-in for psychoscript's `Run`, which only ever carries `metadata` for us. */
interface RunHandle {
  metadata: Json
}

class BotHost implements BotRuntime {
  readonly watchdogMs: number

  private readonly bots = new Map<DeviceId, Bot>()
  private watchdogTimer: unknown = null
  private watchdogDue = Number.POSITIVE_INFINITY
  /** The due time the current watchdog timer was armed for. */
  private watchdogArmed = Number.POSITIVE_INFINITY

  constructor(watchdogMs: number) {
    this.watchdogMs = watchdogMs
  }

  async check(source: string): Promise<readonly ProgramDiagnostic[]> {
    const ps = await loadPsychoscript()
    const parsed = ps.parseProgram(source)
    if (parsed.ok) return []
    const error = parsed.error
    return [
      {
        message: error.message,
        line: error.location?.line ?? 1,
        column: error.location?.column ?? 1,
      },
    ]
  }

  async start(deviceId: DeviceId, source: string, options: BotStartOptions): Promise<BotStatus> {
    const ps = await loadPsychoscript()
    const parsed = ps.parseProgram(source)
    this.discard(deviceId)
    const bot = new Bot(this, ps, deviceId, options)
    this.bots.set(deviceId, bot)
    if (!parsed.ok) {
      bot.fail(formatDiagnostic(parsed.error))
      return bot.status
    }
    return bot.start(source)
  }

  async resume(deviceId: DeviceId, snapshot: Uint8Array, options: BotStartOptions): Promise<BotStatus> {
    const ps = await loadPsychoscript()
    this.discard(deviceId)
    const bot = new Bot(this, ps, deviceId, options)
    this.bots.set(deviceId, bot)
    return bot.resume(snapshot)
  }

  async exchange(frames: readonly BotFrame[]): Promise<ReadonlyMap<DeviceId, BotActions>> {
    const targets: Bot[] = []
    const observations: Json[] = []
    const budgets: number[] = []
    /** Last frame wins when a device appears twice, so one bot is only settled and delivered once. */
    const slots = new Map<DeviceId, number>()
    for (const frame of frames) {
      const slot = slots.get(frame.deviceId)
      if (slot !== undefined) {
        observations[slot] = frame.observation
        budgets[slot] = frame.budgetMs
        continue
      }
      const bot = this.bots.get(frame.deviceId)
      if (bot === undefined || !bot.live) continue
      slots.set(frame.deviceId, targets.length)
      targets.push(bot)
      observations.push(frame.observation)
      budgets.push(frame.budgetMs)
    }
    if (targets.length === 0) {
      const empty = new Map<DeviceId, BotActions>()
      for (const frame of frames) empty.set(frame.deviceId, NO_ACTIONS)
      return empty
    }

    const started = clock()
    let remaining = targets.length
    let resolveAll = (): void => {}
    const all = new Promise<void>((resolve) => {
      resolveAll = resolve
    })
    let timer: unknown = null
    let armed = Number.POSITIVE_INFINITY
    const onDeadline = (): void => {
      timer = null
      const now = clock()
      // A worker's fuel clock only moves as host calls happen, so a fired timer is itself evidence
      // that the budget elapsed; treat the deadline it was armed for as reached even if now is behind.
      const cutoff = now > armed ? now : armed
      for (const bot of targets) {
        if (!bot.settled && bot.deadline <= cutoff) {
          bot.lagged = true
          bot.settle()
        }
      }
      if (remaining > 0) rearm(armed)
    }
    const rearm = (floor: number): void => {
      let next = Number.POSITIVE_INFINITY
      for (const bot of targets) {
        if (!bot.settled && bot.deadline < next) next = bot.deadline
      }
      armed = next
      if (next === Number.POSITIVE_INFINITY) return
      const now = clock()
      const wait = next - (now > floor ? now : floor)
      timer = env.setTimeout(onDeadline, wait > 0 ? Math.min(wait, MAX_TIMER_MS) : 0)
    }
    const onSettle = (): void => {
      remaining--
      if (remaining === 0) {
        if (timer !== null) {
          env.clearTimeout(timer)
          timer = null
        }
        resolveAll()
      }
    }

    const unsubscribers: (() => void)[] = []
    for (let i = 0; i < targets.length; i++) {
      const bot = targets[i]!
      bot.settled = false
      bot.lagged = bot.lagPending
      bot.lagPending = false
      bot.deadline = started + budgets[i]!
      unsubscribers.push(bot.addSettle(onSettle))
    }
    rearm(Number.NEGATIVE_INFINITY)
    for (let i = 0; i < targets.length; i++) targets[i]!.deliver(observations[i]!)
    await all
    for (const unsubscribe of unsubscribers) unsubscribe()

    const taken: BotActions[] = []
    for (const bot of targets) taken.push(bot.takeActions(bot.lagged))
    const actions = new Map<DeviceId, BotActions>()
    for (const frame of frames) {
      const slot = slots.get(frame.deviceId)
      actions.set(frame.deviceId, slot === undefined ? NO_ACTIONS : taken[slot]!)
    }
    return actions
  }

  async pause(deviceId: DeviceId): Promise<Uint8Array | null> {
    const bot = this.bots.get(deviceId)
    if (bot === undefined) return null
    return bot.suspend()
  }

  stop(deviceId: DeviceId): void {
    this.bots.get(deviceId)?.stop()
  }

  status(deviceId: DeviceId): BotStatus | null {
    return this.bots.get(deviceId)?.status ?? null
  }

  async dispose(): Promise<void> {
    this.disarmWatchdog()
    for (const bot of this.bots.values()) bot.stop()
    this.bots.clear()
  }

  noteWatchdog(bot: Bot): void {
    if (bot.watchdogDue < this.watchdogDue) {
      this.watchdogDue = bot.watchdogDue
      this.rearmWatchdog()
    }
  }

  private discard(deviceId: DeviceId): void {
    const existing = this.bots.get(deviceId)
    if (existing === undefined) return
    existing.stop()
    this.bots.delete(deviceId)
  }

  private rearmWatchdog(): void {
    if (this.watchdogTimer !== null) env.clearTimeout(this.watchdogTimer)
    this.watchdogTimer = null
    this.watchdogArmed = this.watchdogDue
    if (this.watchdogDue === Number.POSITIVE_INFINITY) return
    const wait = this.watchdogDue - clock()
    this.watchdogTimer = env.setTimeout(this.onWatchdog, wait > 0 ? Math.min(wait, MAX_TIMER_MS) : 0)
  }

  private readonly onWatchdog = (): void => {
    this.watchdogTimer = null
    const now = clock()
    // As in exchange(): a fired real timer proves the wait elapsed even if the host clock is frozen.
    const cutoff = now > this.watchdogArmed ? now : this.watchdogArmed
    let next = Number.POSITIVE_INFINITY
    for (const bot of this.bots.values()) {
      const due = bot.watchdogDue
      if (due === Number.POSITIVE_INFINITY) continue
      if (due <= cutoff) bot.watchdog()
      else if (due < next) next = due
    }
    this.watchdogDue = next
    if (next !== Number.POSITIVE_INFINITY) this.rearmWatchdog()
  }

  private disarmWatchdog(): void {
    this.watchdogDue = Number.POSITIVE_INFINITY
    this.watchdogArmed = Number.POSITIVE_INFINITY
    if (this.watchdogTimer !== null) {
      env.clearTimeout(this.watchdogTimer)
      this.watchdogTimer = null
    }
  }
}

export interface BotRuntimeOptions {
  /** Host-clock ms a bot may run without reaching `see()` before it is killed. Default 3000. */
  readonly watchdogMs?: number
}

export const createBotRuntime = (options: BotRuntimeOptions = {}): BotRuntime => {
  const watchdogMs =
    options.watchdogMs !== undefined && options.watchdogMs > 0 ? options.watchdogMs : DEFAULT_WATCHDOG_MS
  return new BotHost(watchdogMs)
}
