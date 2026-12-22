import type { AdView, Catalog, DeviceId, GameEvent, GameId, GameView, Json, ProgramDiagnostic } from "../api.ts"
import type { BotFrame, BotRuntime } from "../bots/types.ts"
import type { CatalogIndex } from "./catalog.ts"
import type { MinigameRegistry } from "../games/types.ts"
import type { SiteId } from "../api.ts"
import type { Rng } from "../rng.ts"
import type { AccountState, EmailMessage, PendingCashOut, StoryState, Transaction } from "./story/types.ts"

export type Phase = "playing" | "over" | "ad"

export interface AdState {
  seed: number
  durationTicks: number
  elapsedTicks: number
  /** Snapshot of the round's validity; flagged devices are rejected at payout too. */
  invalid: boolean
}

/** A press the bot asked for, waiting out its humanizer delay or the next tick. */
export interface PendingPress {
  tick: number
  bit: number
  /** 1 = tap (down for one tick), 0 = hold until released. */
  length: 0 | 1
}

/**
 * One explicit bot lifecycle. Older code kept `started`, `wantsRun`, `restartRequested`,
 * `state` and a start token separately, so they could disagree; this union cannot.
 * `waiting` + a null `snapshot` is the "restart from the top" intent.
 */
export type BotLifecycle =
  | { readonly kind: "idle" }
  | { readonly kind: "waiting" }
  | { readonly kind: "starting"; readonly token: number }
  | { readonly kind: "running"; readonly token: number }
  | { readonly kind: "lagging"; readonly token: number }
  | { readonly kind: "pausing"; readonly token: number }
  | { readonly kind: "crashed"; readonly error: string }

export type BotEvent =
  | { readonly type: "runFromTop" }
  | { readonly type: "unassign" }
  | { readonly type: "hold" }
  | { readonly type: "powerOff"; readonly token: number }
  | { readonly type: "run"; readonly token: number }
  | { readonly type: "started"; readonly token: number }
  | { readonly type: "paused"; readonly token: number }
  | { readonly type: "crashed"; readonly error: string }
  | { readonly type: "lag" }
  | { readonly type: "clearLag" }

/** The host call a transition asks its caller to make; `stop` is applied immediately. */
export type BotEffect = "start" | "pause" | "stop" | null

export interface DeviceBot {
  lifecycle: BotLifecycle
  logs: string[]
  /** Ticks of polls that missed their CPU budget, within the last 10 s. */
  lagTicks: number[]
  seed: number
  pollOffset: number
  /** Buttons the program currently wants held. */
  heldTarget: number
  /** Buttons actually held after humanizer delays. */
  heldActive: number
  tapBits: number
  pending: PendingPress[]
  /** Suspended program bytes (powered-off bots); null means "start from the top". */
  snapshot: Uint8Array | null
  /** Guards async host completions: every start/resume/pause gets a fresh token. */
  nextToken: number
  /** Program revision the running program was started from. */
  programRevision: number
}

export interface EarningPoint {
  tick: number
  amount: number
}

export interface Device {
  id: DeviceId
  modelId: string
  name: string
  /** Position among purchased devices (0-based), used for IP crowding and default names. */
  purchaseIndex: number
  game: GameId | null
  programId: string | null
  power: boolean
  suspicion: number
  decayTicks: number
  resetTicksLeft: number
  phase: Phase
  phaseTicks: number
  score: number
  best: number
  sessions: number
  adsCompleted: number
  earnings: number
  /** Live minigame state; owned by the minigame rules. */
  state: unknown | null
  ad: AdState | null
  sessionStartTick: number
  sessionTicks: number
  sessionScore: number
  sessionInvalid: boolean
  pressTicks: number[]
  rng: Rng
  recentEarnings: EarningPoint[]
  bot: DeviceBot | null
  manualHeld: number
  manualPressed: number
  queuedClose: boolean
  queuedClick: boolean
  /** Reused ScreenRef so screen() does not allocate. */
  screen: MutableScreen
  screenAd: MutableAd
  observation: Json | null
}

export interface MutableAd {
  seed: number
  durationTicks: number
  elapsedTicks: number
  closable: boolean
  network: string
}

export interface MutableScreen {
  game: GameId
  phase: "game" | "over" | "ad"
  state: unknown
  ad: AdView | null
  score: number
  phaseTicks: number
}

export interface Program {
  id: string
  name: string
  source: string
  storage: Record<string, Json>
  diagnostics: ProgramDiagnostic[]
  /** Bumped on every save so a stale async check cannot overwrite newer diagnostics. */
  revision: number
  checking: boolean
}

export interface FleetMessage {
  from: DeviceId
  message: Json
}

export interface ProgramFleet {
  /** Fixed-capacity ring of the last MAX_FLEET_MESSAGES posts; indices are absolute. */
  messages: FleetMessage[]
  /** Absolute index of the oldest retained message. */
  start: number
  /** Absolute index the next post writes. */
  next: number
  cursors: Map<DeviceId, number>
}

export interface RevenueState {
  /** Dense ring of 5 s buckets indexed by bucket % REVENUE_MAX_BUCKETS. */
  ring: number[]
  lastBucket: number
}

export interface FarmStats {
  adsCompleted: number
  adsRejected: number
  sessions: number
  bestScores: Partial<Record<GameId, number>>
}

/** Per-tick scratch reused by the serialized advance loop, so ticking does not allocate. */
export interface TickScratch {
  ops: Promise<void>[]
  polled: Device[]
  frames: BotFrame[]
}

export interface FarmState {
  tick: number
  /** Bank balance: the spendable balance that funds AutoTap. */
  cash: number
  /** PlayCash balance: where ads pay and where games/VIP are bought. */
  siteBalance: number
  lifetimeEarnings: number
  rng: Rng
  account: AccountState
  inbox: EmailMessage[]
  nextEmailNumber: number
  bookmarks: SiteId[]
  transactions: Transaction[]
  pendingCashOuts: PendingCashOut[]
  story: StoryState
  devices: Device[]
  deviceIndex: Map<DeviceId, Device>
  programs: Map<string, Program>
  nextProgramNumber: number
  nextDeviceNumber: number
  ownedGames: Set<GameId>
  ownedUpgrades: Set<string>
  milestones: Set<string>
  stats: FarmStats
  revenue: RevenueState
  farmEarnings: EarningPoint[]
  events: GameEvent[]
  /** Fleet mailboxes are in-memory only: bots restart from the top on load. */
  fleet: Map<string, ProgramFleet>
  scratch: TickScratch
  dirty: boolean
  viewTick: number
  cachedView: GameView | null
  disposed: boolean
}

export interface FarmContext {
  readonly state: FarmState
  readonly minigames: MinigameRegistry
  readonly bots: BotRuntime
  readonly catalog: Catalog
  readonly index: CatalogIndex
}
