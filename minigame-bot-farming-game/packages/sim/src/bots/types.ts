import type { DeviceId, Json, ProgramDiagnostic } from "../api.ts"

/**
 * Hosts player-written bot programs (JavaScript, run confined in psychoscript). The farm
 * knows nothing about the interpreter; it only exchanges observations for actions.
 *
 * Lifecycle per device: start -> (exchange)* -> pause/resume* -> stop.
 * A bot program loops on `await see()`; each `exchange` resolves the pending `see()` with
 * an observation and collects the actions the program issues until it calls `see()`
 * again (or its CPU budget runs out, in which case it lags and its actions land in a
 * later exchange).
 */
export interface BotRuntime {
  /** Syntax check only (fast). */
  check(source: string): Promise<readonly ProgramDiagnostic[]>
  /** Starts (or restarts) a program on a device. Resolves once it is waiting in its first `see()` or has crashed. */
  start(deviceId: DeviceId, source: string, options: BotStartOptions): Promise<BotStatus>
  /**
   * Delivers one observation to each listed bot and waits until each yields again or
   * `budgetMs` (its device cpuMs) elapses. Bots not in the list are untouched.
   */
  exchange(frames: readonly BotFrame[]): Promise<ReadonlyMap<DeviceId, BotActions>>
  /** Suspends a bot to bytes (device powered off / game saved). Null if it cannot be suspended right now. */
  pause(deviceId: DeviceId): Promise<Uint8Array | null>
  /** Continues a bot from `pause` bytes (or a save). */
  resume(deviceId: DeviceId, snapshot: Uint8Array, options: BotStartOptions): Promise<BotStatus>
  stop(deviceId: DeviceId): void
  status(deviceId: DeviceId): BotStatus | null
  dispose(): Promise<void>
}

export interface BotStartOptions {
  /** Enabled SDK features (e.g. "sdk.storage"). Unlisted host functions are absent. */
  readonly sdk: readonly string[]
  /** Seed for the program's `rng()`. */
  readonly seed: number
  /** Game buttons the program may press, in bitmask order. */
  readonly buttons: readonly string[]
  /** Backing for `store.get/set` (present when "sdk.storage" is enabled). Owned and persisted by the farm. */
  readonly storage?: BotStorage
  /** Backing for `fleet.post/inbox` (present when "sdk.fleet" is enabled). Owned by the farm. */
  readonly fleet?: BotFleet
}

export interface BotStorage {
  get(key: string): Json | undefined
  set(key: string, value: Json): void
  /**
   * Optional enumeration. A worker-backed host must mirror `get`/`set` synchronously inside the
   * bot, so it ships this snapshot on start/resume; without it, new writes still persist.
   */
  keys?(): readonly string[]
}

export interface BotFleet {
  post(message: Json): void
  /** Messages posted by other bots since the last call. */
  inbox(): readonly Json[]
}

export interface BotFrame {
  readonly deviceId: DeviceId
  readonly observation: Json
  readonly budgetMs: number
}

export interface BotActions {
  /** Bitmask of game buttons held after this exchange (press/release/tap semantics resolved). */
  readonly held: number
  /** Bitmask of buttons tapped (down for exactly one tick) during this exchange. */
  readonly tapped: number
  readonly closeAd: boolean
  readonly clickAd: boolean
  readonly logs: readonly string[]
  /** True if the bot did not yield within budget. */
  readonly lagged: boolean
}

export interface BotStatus {
  readonly state: "starting" | "running" | "crashed" | "stopped" | "paused"
  readonly error: string | null
}
