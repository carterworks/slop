/**
 * Public contract of @farm/sim. The browser UI, the HTTP server, the CLI and headless
 * scripts all drive the game ONLY through these types. Changing them is an architecture
 * decision: update docs/architecture.md in the same change.
 *
 * The game is a fake web browser: the player signs up for email, gets pulled into a
 * "get paid to play" arcade, cashes out to a bank, and is eventually sold an extension
 * that automates everything. The story lives in `farm/story/`; this file is the seam.
 */

export const TICK_HZ = 60

export type GameId = "hop" | "stack" | "lanes" | "catch"
export type DeviceId = string
export type ProgramId = string
/** The player's own browser tab on PlayCash: manual play only, cannot be sold, never suspicious. */
export const PERSONAL_DEVICE_ID: DeviceId = "personal"

/** Fake sites the browser can open and emails can link to. */
export type SiteId = "zoomail" | "playcash" | "bank" | "autotap-shop" | "autotap"

/** Plain JSON, the only shape that crosses into bot programs and over the wire. */
export type Json = null | boolean | number | string | readonly Json[] | { readonly [k: string]: Json }

// ---------------------------------------------------------------------------------------
// Commands (the only way to mutate a game)
// ---------------------------------------------------------------------------------------

/**
 * Everything is deterministic: commands apply synchronously at the current tick, and game
 * time only moves through `Game.advance`.
 *
 * Money lives in two places: the bank balance (`GameView.cash`, earned by cashing out and
 * spent on AutoTap) and the PlayCash balance (`GameView.siteBalance`, earned by ads and
 * spent on games and VIP).
 */
export type Command =
  /** Signs up for ZooMail. `username` is 3-20 characters of [a-z0-9._]; address = username@zoomail.net. */
  | { readonly type: "createEmail"; readonly username: string }
  /** Opens an email, marking it read. */
  | { readonly type: "readEmail"; readonly emailId: string }
  /** Creates the PlayCash account behind the ZooMail address (needs an email). */
  | { readonly type: "joinSite" }
  /** Opens a Neighborly Bank account (needs an email); the account number is generated from the rng. */
  | { readonly type: "openBank" }
  /** Links the bank to PlayCash (needs both); unlocks cash-outs. */
  | { readonly type: "linkBank" }
  /** Cashes out PlayCash into the bank: min $2, 5% fee, lands 180 ticks (3 s) later. */
  | { readonly type: "cashOut"; readonly amount: number }
  /**
   * Installs the free AutoTap extension (needs the beat-9 email). Adds the starter program
   * and one automated instance slot.
   */
  | { readonly type: "installExtension" }
  /** Buys an AutoTap instance (paid from the bank; needs the extension). */
  | { readonly type: "buyDevice"; readonly model: string }
  | { readonly type: "sellDevice"; readonly deviceId: DeviceId }
  | { readonly type: "renameDevice"; readonly deviceId: DeviceId; readonly name: string }
  | { readonly type: "setDeviceGame"; readonly deviceId: DeviceId; readonly game: GameId | null }
  /** Buys a PlayCash game (paid from `siteBalance`; needs a PlayCash account). */
  | { readonly type: "buyGame"; readonly game: GameId }
  /**
   * Buys a global upgrade. `function`/`plan`/`script`/`proxy` upgrade ids are AutoTap
   * products paid from the bank; `vip` ids are PlayCash products paid from `siteBalance`.
   */
  | { readonly type: "buyUpgrade"; readonly upgrade: string }
  /** Creates (no programId) or updates a program. Result `id` is the program id. */
  | { readonly type: "saveProgram"; readonly programId?: ProgramId; readonly name: string; readonly source: string }
  | { readonly type: "deleteProgram"; readonly programId: ProgramId }
  /** Assigns a program to an instance (null = no bot). Needs the extension. (Re)starts the bot. */
  | { readonly type: "assignProgram"; readonly deviceId: DeviceId; readonly programId: ProgramId | null }
  /** Off suspends the instance and its bot (bot state is kept); on resumes both. */
  | { readonly type: "setPower"; readonly deviceId: DeviceId; readonly on: boolean }
  /** Buys a burner identity for a suspended instance: bank money, 30 s, suspicion drops to 20. */
  | { readonly type: "resetDevice"; readonly deviceId: DeviceId }
  /** Manual play. `button` is a game button (GameDef.buttons) or "closeAd" / "clickAd". */
  | { readonly type: "input"; readonly deviceId: DeviceId; readonly button: string; readonly down: boolean }

export type CommandResult = { readonly ok: true; readonly id?: string } | { readonly ok: false; readonly error: string }

// ---------------------------------------------------------------------------------------
// Catalog (static content; prices in dollars)
// ---------------------------------------------------------------------------------------

/** Which balance a catalog item is paid from. */
export type Currency = "bank" | "site"

export interface DeviceModel {
  readonly id: string
  readonly name: string
  readonly price: number
  /** Instances are bought from the bank after cashing out. */
  readonly currency: "bank"
  /** How many times per second the bot's `see()` resolves. */
  readonly pollHz: number
  /** Wall-clock CPU budget (ms) a bot gets per poll before the instance lags a frame. */
  readonly cpuMs: number
  readonly blurb: string
  /** false for the player's own tab. */
  readonly purchasable: boolean
}

export interface GameDef {
  readonly id: GameId
  readonly name: string
  readonly tagline: string
  readonly price: number
  /** Games are unlocked on PlayCash, so they cost PlayCash balance. */
  readonly currency: "site"
  /** Multiplies ad payouts for sessions of this game. */
  readonly adMultiplier: number
  /** A score a decent human reaches; used for session quality. */
  readonly goodScore: number
  /** Game buttons in bitmask order. */
  readonly buttons: readonly string[]
  /** One-line human control help, e.g. "Space / tap to flap". */
  readonly controls: string
  /** A working (not great) bot program shown as the editor template. */
  readonly starterProgram: string
}

/**
 * AutoTap functions, instance plans, script tiers and proxies are `bank` products;
 * PlayCash VIP tiers are `site` products.
 */
export type UpgradeCategory = "function" | "plan" | "script" | "proxy" | "vip"
export interface UpgradeDef {
  readonly id: string
  readonly name: string
  readonly price: number
  readonly category: UpgradeCategory
  readonly currency: Currency
  readonly blurb: string
  /** Upgrade ids that must be owned first. */
  readonly requires: readonly string[]
}

export interface Catalog {
  readonly devices: readonly DeviceModel[]
  readonly games: readonly GameDef[]
  readonly upgrades: readonly UpgradeDef[]
}

// ---------------------------------------------------------------------------------------
// Views (immutable snapshots, cheap enough to build ~10x/second)
// ---------------------------------------------------------------------------------------

export type DeviceStatus = "off" | "idle" | "playing" | "over" | "ad" | "flagged" | "resetting"
export type BotState = "starting" | "running" | "lagging" | "crashed" | "stopped" | "paused"

export interface BotView {
  readonly state: BotState
  readonly lastError: string | null
  /** Polls in the last 10s where the bot missed its CPU budget. */
  readonly lagFrames: number
  /** Most recent `log()` lines from the program (max 20). */
  readonly logs: readonly string[]
}

export interface DeviceView {
  readonly id: DeviceId
  readonly name: string
  readonly model: string
  readonly game: GameId | null
  readonly programId: ProgramId | null
  readonly status: DeviceStatus
  readonly score: number
  readonly best: number
  readonly sessions: number
  readonly adsCompleted: number
  readonly earnings: number
  readonly earningsPerMinute: number
  /** 0..100. At 100 the instance's PlayCash account is suspended and it stops earning. */
  readonly suspicion: number
  /** Ticks until a burner identity finishes (0 when not resetting). */
  readonly resetTicksLeft: number
  readonly bot: BotView | null
}

export interface ProgramDiagnostic {
  readonly message: string
  readonly line: number
  readonly column: number
}

export interface ProgramView {
  readonly id: ProgramId
  readonly name: string
  readonly source: string
  /** Syntax / size-limit problems; empty when the program can be deployed. */
  readonly diagnostics: readonly ProgramDiagnostic[]
}

export interface Stats {
  readonly adsCompleted: number
  /** Ads watched but not paid (suspended account or invalid-traffic session). */
  readonly adsRejected: number
  readonly sessions: number
  readonly bestScores: Partial<Record<GameId, number>>
}

/** A link inside an email. `target` is a fake site; `path` is optional (e.g. "/cashout"). */
export interface EmailLink {
  readonly label: string
  readonly target: SiteId
  readonly path?: string
}

export interface EmailView {
  readonly id: string
  readonly from: string
  readonly fromAddress: string
  readonly subject: string
  /** First paragraph, truncated; the inbox row. */
  readonly preview: string
  /** Plain text, paragraphs separated by a blank line. */
  readonly body: string
  readonly receivedTick: number
  readonly read: boolean
  /** Spam looks like spam (caps, emoji, urgency) but still arrives in the inbox. */
  readonly spam: boolean
  readonly links: readonly EmailLink[]
}

export interface PendingCashOutView {
  /** The amount requested from PlayCash (before the 5% fee). */
  readonly amount: number
  readonly ticksLeft: number
}

export interface AccountView {
  readonly email: string | null
  readonly site: boolean
  readonly bank: { readonly accountNumber: string } | null
  readonly bankLinked: boolean
  readonly extension: boolean
}

export interface TransactionView {
  readonly tick: number
  readonly label: string
  /** Positive is money in, negative is money out. */
  readonly amount: number
  readonly account: "site" | "bank"
}

export interface GameView {
  readonly tick: number
  /** Bank balance: spendable on AutoTap, funded by cash-outs. */
  readonly cash: number
  /** PlayCash balance: where ads pay, spendable on games and VIP. */
  readonly siteBalance: number
  readonly lifetimeEarnings: number
  /** Trailing 60s earnings rate. */
  readonly earningsPerMinute: number
  /** Earnings per 5s bucket, oldest first, at most 120 buckets. */
  readonly revenueHistory: readonly number[]
  /** Max number of purchased (non-personal) instances. */
  readonly rackSlots: number
  /** Instances that can share one IP before the extras add suspicion. */
  readonly ipCapacity: number
  /** Max program size in characters. */
  readonly codeLimit: number
  /** Enabled bot SDK features (see docs/botsdk.md). */
  readonly sdk: readonly string[]
  readonly devices: readonly DeviceView[]
  readonly programs: readonly ProgramView[]
  readonly ownedGames: readonly GameId[]
  /** Includes global AutoTap functions (cam.clip, overclock, ...). */
  readonly ownedUpgrades: readonly string[]
  readonly milestones: readonly string[]
  readonly stats: Stats
  readonly pendingCashOuts: readonly PendingCashOutView[]
  readonly account: AccountView
  /** Newest first. */
  readonly inbox: readonly EmailView[]
  readonly unread: number
  /** Site ids unlocked on the New Tab page, in unlock order. */
  readonly bookmarks: readonly SiteId[]
  /** Last 100 money movements, oldest first. */
  readonly transactions: readonly TransactionView[]
  /** Story progression: beats 0-10 are the scripted storyboard; milestone emails come later. */
  readonly story: { readonly beat: number }
}

// ---------------------------------------------------------------------------------------
// Live screen access for rendering (no copying)
// ---------------------------------------------------------------------------------------

export interface AdView {
  /** Seeds the procedural creative (brand, colors, layout). */
  readonly seed: number
  readonly durationTicks: number
  readonly elapsedTicks: number
  readonly closable: boolean
  readonly network: string
}

export interface ScreenRef {
  readonly game: GameId
  readonly phase: "game" | "over" | "ad"
  /** Live, mutable minigame state owned by the sim. Renderers must treat it as read-only. */
  readonly state: unknown
  readonly ad: AdView | null
  readonly score: number
  /** Ticks since the current phase began. */
  readonly phaseTicks: number
}

// ---------------------------------------------------------------------------------------
// Events (drained by the UI for toasts, sounds and animations)
// ---------------------------------------------------------------------------------------

export type GameEvent =
  | { readonly type: "adPaid"; readonly deviceId: DeviceId; readonly amount: number; readonly quality: number }
  | { readonly type: "adRejected"; readonly deviceId: DeviceId; readonly reason: string }
  | { readonly type: "point"; readonly deviceId: DeviceId; readonly score: number }
  | { readonly type: "gameOver"; readonly deviceId: DeviceId; readonly score: number; readonly best: number }
  /** The instance's PlayCash account was suspended at 100 suspicion. */
  | { readonly type: "accountSuspended"; readonly deviceId: DeviceId }
  | { readonly type: "botCrashed"; readonly deviceId: DeviceId; readonly error: string }
  | { readonly type: "purchase"; readonly item: string; readonly cost: number }
  | { readonly type: "milestone"; readonly id: string; readonly title: string }
  /** A new email arrived; `emailId` can be opened with readEmail. */
  | { readonly type: "email"; readonly emailId: string; readonly subject: string }
  /** A pending cash-out reached the bank. `amount` is what actually landed (after the fee). */
  | { readonly type: "cashOutLanded"; readonly amount: number }

// ---------------------------------------------------------------------------------------
// The game
// ---------------------------------------------------------------------------------------

export interface CreateGameOptions {
  readonly seed: number
  /** A save produced by `Game.save()` (decode untrusted input with `decodeSave` from "@farm/sim/schema"). */
  readonly save?: SaveData
  /**
   * Bot program host. Defaults to the psychoscript runtime. Tests inject fakes.
   * See packages/sim/src/bots/types.ts.
   */
  readonly bots?: BotRuntime
}

export interface Game {
  readonly catalog: Catalog
  /** Validates and applies a command synchronously. Never throws for bad input. */
  dispatch(command: Command): CommandResult
  /**
   * Runs `ticks` fixed 1/60s steps. Async because bots run in a confined interpreter;
   * resolves once every tick is simulated. Overlapping calls (and save()) are queued and run in order.
   */
  advance(ticks: number): Promise<void>
  view(): GameView
  /** Live screen of an instance for rendering, or null if it has no game. */
  screen(deviceId: DeviceId): ScreenRef | null
  /** The last observation delivered to (or due for) this instance's bot, for the sensor inspector. */
  observation(deviceId: DeviceId): Json | null
  /** Events since the last drain, oldest first (capped at 500). */
  drainEvents(): GameEvent[]
  /** Syntax + size-limit check for the editor. */
  checkProgram(source: string): Promise<readonly ProgramDiagnostic[]>
  /** JSON-serializable save. Async because running bots are suspended to snapshots. */
  save(): Promise<SaveData>
  /** Stops all bots and releases resources. */
  dispose(): Promise<void>
}

/** Versioned save. Shape is owned by packages/sim/src/schema.ts (Effect Schema). */
import type { SaveData } from "./schema.ts"
import type { BotRuntime } from "./bots/types.ts"
export type { SaveData }
