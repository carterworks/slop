import type { DeviceModel, UpgradeDef } from "../api.ts"

/** One game-second of simulation. */
export const TICKS_PER_SECOND = 60
/** Death animation between a finished round and its ad. */
export const OVER_TICKS = 60
/** A closable ad auto-dismisses after this long. */
export const AD_AUTO_DISMISS_TICKS = 10 * TICKS_PER_SECOND
/** Ad durations drawn per impression, in seconds. */
export const AD_DURATION_SECONDS: readonly number[] = [5, 10, 15]

export const BASE_AD_VALUE = 3
export const INVALID_SESSION_TICKS = 2 * TICKS_PER_SECOND
export const SHORT_SESSION_TICKS = 5 * TICKS_PER_SECOND
export const AD_QUALITY_DURATION_SECONDS = 20

export const SUSPICION_INVALID_SESSION = 8
export const SUSPICION_SHORT_SESSION = 3
export const SUSPICION_ROBOTIC_RHYTHM = 4
export const SUSPICION_MISCLICK = 3
export const SUSPICION_CLICK_AD = 8
export const SUSPICION_IP_CROWDING = 2
export const SUSPICION_DECAY_TICKS = 10 * TICKS_PER_SECOND
export const SUSPICION_RESET_VALUE = 20
export const SUSPICION_LIMIT = 100
export const RESET_TICKS = 30 * TICKS_PER_SECOND
export const HUMANOID_RHYTHM_CV = 0.08
export const HUMANOID_MIN_PRESSES = 6
export const HUMANOID_RHYTHM_FACTOR = 0.3
/** Human Mouse delays each new press edge by 0..3 ticks. */
export const HUMANIZER_MAX_DELAY = 3

/** Free plan: one automated instance, and only after the extension is installed. */
export const BASE_RACK_SLOTS = 1
export const BASE_CODE_LIMIT = 600
export const BASE_IP_CAPACITY = 3
export const SELL_REFUND = 0.5
export const MAX_EVENTS = 500
export const MAX_LOG_LINES = 20
export const MAX_LOG_LENGTH = 200
export const MAX_DEVICE_NAME = 40
export const MAX_PROGRAM_NAME = 60
/** Fleet mailboxes are trimmed so a chatty program cannot grow the save forever. */
export const MAX_FLEET_MESSAGES = 1000
/** Newest money movements kept in the view (and save). */
export const MAX_TRANSACTIONS = 100
/** Inbox is bounded so a long game cannot grow the save without limit. */
export const MAX_EMAILS = 300
export const STARTING_PROGRAM_NAME = "Hoppy Gap starter"
export const STARTING_DEVICE_GAME = "hop" as const
export const PERSONAL_MODEL_ID = "personal"
export const REVENUE_BUCKET_TICKS = 5 * TICKS_PER_SECOND
export const REVENUE_MAX_BUCKETS = 120
export const EARNINGS_WINDOW_TICKS = 60 * TICKS_PER_SECOND
export const BOT_LAG_WINDOW_TICKS = 10 * TICKS_PER_SECOND

/** PlayCash -> bank transfer rules. */
export const CASH_OUT_FEE = 0.05
export const MIN_CASH_OUT = 2
export const CASH_OUT_LANDING_TICKS = 3 * TICKS_PER_SECOND

/** Story delays (game ticks, never wall-clock). */
export const SPAM_DELAY_TICKS = 8 * TICKS_PER_SECOND
export const GROWTHHACKS_DELAY_TICKS = 20 * TICKS_PER_SECOND
export const TIPS_DELAY_TICKS = 2 * 60 * TICKS_PER_SECOND
/** Trust & Safety will not send two warnings closer together than this. */
export const WARNING_COOLDOWN_TICKS = 30 * TICKS_PER_SECOND

export const SUSPICION_WARN_LEVELS: readonly number[] = [60, 85]

export const DEVICE_MODELS: readonly DeviceModel[] = [
  {
    id: "personal",
    name: "Your tab",
    price: 0,
    currency: "bank",
    pollHz: 0,
    cpuMs: 0,
    blurb: "The tab you actually use. Please take breaks.",
    purchasable: false,
  },
  {
    id: "burner",
    name: "Background Tab",
    price: 8,
    currency: "bank",
    pollHz: 10,
    cpuMs: 1,
    blurb: "Sixteen tabs deep and still earning. Nobody has ever looked at it.",
    purchasable: true,
  },
  {
    id: "refurb",
    name: "Headless Tab",
    price: 30,
    currency: "bank",
    pollHz: 20,
    cpuMs: 2,
    blurb: "No window, no toolbar, no regrets.",
    purchasable: true,
  },
  {
    id: "devboard",
    name: "Cloud VM",
    price: 150,
    currency: "bank",
    pollHz: 30,
    cpuMs: 3,
    blurb: "Someone else's computer, rented by the hour and asked to play games.",
    purchasable: true,
  },
  {
    id: "rackpro",
    name: "GPU Rig",
    price: 800,
    currency: "bank",
    pollHz: 60,
    cpuMs: 4,
    blurb: "A very serious server that games for a living. The fans are a metaphor.",
    purchasable: true,
  },
]

/**
 * Global AutoTap functions keep their old module ids so sensor code, saves and docs keep
 * working. They are bought once and apply to every instance.
 */
export const UPGRADES: readonly UpgradeDef[] = [
  {
    id: "cam.clip",
    name: "Screen Peek",
    price: 10,
    category: "function",
    currency: "bank",
    blurb: "A blurry peek at every game screen AutoTap runs.",
    requires: [],
  },
  {
    id: "cam.hd",
    name: "DOM X-Ray",
    price: 120,
    category: "function",
    currency: "bank",
    blurb: "Reads positions precisely. The sites would prefer you didn't.",
    requires: [],
  },
  {
    id: "ocr",
    name: "Text Reader",
    price: 40,
    category: "function",
    currency: "bank",
    blurb: "Turns scores and countdowns into plain text.",
    requires: [],
  },
  {
    id: "imu",
    name: "Motion Tracker",
    price: 90,
    category: "function",
    currency: "bank",
    blurb: "Exact velocities for every moving thing on screen.",
    requires: [],
  },
  {
    id: "humanizer",
    name: "Human Mouse",
    price: 70,
    category: "function",
    currency: "bank",
    blurb: "Adds a little jitter to every press. Looks convincingly bored.",
    requires: [],
  },
  {
    id: "overclock",
    name: "Turbo Mode",
    price: 200,
    category: "function",
    currency: "bank",
    blurb: "Every instance runs hotter and polls harder. Heat is a social construct.",
    requires: [],
  },
  {
    id: "rack.2",
    name: "AutoTap Plus",
    price: 40,
    category: "plan",
    currency: "bank",
    blurb: "Concurrent instances 1 -> 3.",
    requires: [],
  },
  {
    id: "rack.3",
    name: "AutoTap Pro",
    price: 300,
    category: "plan",
    currency: "bank",
    blurb: "Concurrent instances 3 -> 8.",
    requires: ["rack.2"],
  },
  {
    id: "rack.4",
    name: "AutoTap Team",
    price: 2500,
    category: "plan",
    currency: "bank",
    blurb: "Concurrent instances 8 -> 20. Now it's a team.",
    requires: ["rack.3"],
  },
  {
    id: "rack.5",
    name: "AutoTap Enterprise",
    price: 20000,
    category: "plan",
    currency: "bank",
    blurb: "Concurrent instances 20 -> 48. Someone will ask about compliance.",
    requires: ["rack.4"],
  },
  {
    id: "code.2",
    name: "Script Engine II",
    price: 15,
    category: "script",
    currency: "bank",
    blurb: "Program size 600 -> 2000 characters.",
    requires: [],
  },
  {
    id: "code.3",
    name: "Script Engine III",
    price: 120,
    category: "script",
    currency: "bank",
    blurb: "Program size 2000 -> 6000 characters.",
    requires: ["code.2"],
  },
  {
    id: "code.4",
    name: "Script Engine IV",
    price: 1000,
    category: "script",
    currency: "bank",
    blurb: "Program size 6000 -> 30000 characters.",
    requires: ["code.3"],
  },
  {
    id: "sdk.timing",
    name: "Timing Lib",
    price: 10,
    category: "script",
    currency: "bank",
    blurb: "wait(seconds) and rng() in bot programs.",
    requires: [],
  },
  {
    id: "sdk.storage",
    name: "Persistent Storage",
    price: 200,
    category: "script",
    currency: "bank",
    blurb: "store.get/set, persisted per program across restarts.",
    requires: [],
  },
  {
    id: "sdk.fleet",
    name: "Fleet Comms",
    price: 1500,
    category: "script",
    currency: "bank",
    blurb: "fleet.post/inbox messages between bots running the same program.",
    requires: ["sdk.storage"],
  },
  {
    id: "proxy.1",
    name: "Residential Proxy Pack",
    price: 80,
    category: "proxy",
    currency: "bank",
    blurb: "IP capacity 3 -> 8.",
    requires: [],
  },
  {
    id: "proxy.2",
    name: "Residential Proxy Pack II",
    price: 900,
    category: "proxy",
    currency: "bank",
    blurb: "IP capacity 8 -> 20.",
    requires: ["proxy.1"],
  },
  {
    id: "proxy.3",
    name: "Residential Proxy Pack III",
    price: 8000,
    category: "proxy",
    currency: "bank",
    blurb: "IP capacity 20 -> 60. The neighbours have stopped asking.",
    requires: ["proxy.2"],
  },
  {
    id: "network.plus",
    name: "PlayCash VIP Silver",
    price: 250,
    category: "vip",
    currency: "site",
    blurb: "Ad payouts x1.6, fraud checks x1.3. Paid from your PlayCash balance.",
    requires: [],
  },
  {
    id: "network.prime",
    name: "PlayCash VIP Gold",
    price: 4000,
    category: "vip",
    currency: "site",
    blurb: "Ad payouts x3, fraud checks x1.7. They know your name now.",
    requires: ["network.plus"],
  },
]

export interface UpgradeEffect {
  readonly rack?: number
  readonly code?: number
  readonly ip?: number
}

export const UPGRADE_EFFECTS: Readonly<Record<string, UpgradeEffect>> = {
  "rack.2": { rack: 3 },
  "rack.3": { rack: 8 },
  "rack.4": { rack: 20 },
  "rack.5": { rack: 48 },
  "code.2": { code: 2000 },
  "code.3": { code: 6000 },
  "code.4": { code: 30000 },
  "proxy.1": { ip: 8 },
  "proxy.2": { ip: 20 },
  "proxy.3": { ip: 60 },
}

export interface NetworkDef {
  readonly id: string
  readonly name: string
  readonly multiplier: number
  readonly strictness: number
  readonly upgrade: string | null
}

export const NETWORKS: readonly NetworkDef[] = [
  { id: "openbid", name: "OpenBid", multiplier: 1, strictness: 1, upgrade: null },
  { id: "adplus", name: "PlayCash VIP Silver", multiplier: 1.6, strictness: 1.3, upgrade: "network.plus" },
  { id: "primereach", name: "PlayCash VIP Gold", multiplier: 3, strictness: 1.7, upgrade: "network.prime" },
]

export interface MilestoneDef {
  readonly id: string
  readonly title: string
}

export const MILESTONES: readonly MilestoneDef[] = [
  { id: "first-ad", title: "First Impression" },
  { id: "first-bot", title: "Automation Station" },
  { id: "first-flag", title: "Under Review" },
  { id: "lifetime-100", title: "Ramen Money" },
  { id: "lifetime-1k", title: "Seed Round" },
  { id: "lifetime-10k", title: "Series A" },
  { id: "lifetime-100k", title: "Unicorn" },
  { id: "lifetime-1m", title: "Acquisition Offer" },
  { id: "devices-10", title: "Fleet Status" },
  { id: "devices-50", title: "Server Room" },
  { id: "devices-100", title: "Data Center" },
  { id: "all-games", title: "Full Catalog" },
]

export const LIFETIME_MILESTONES: readonly { readonly id: string; readonly amount: number }[] = [
  { id: "lifetime-100", amount: 100 },
  { id: "lifetime-1k", amount: 1000 },
  { id: "lifetime-10k", amount: 10_000 },
  { id: "lifetime-100k", amount: 100_000 },
  { id: "lifetime-1m", amount: 1_000_000 },
]

export const DEVICE_MILESTONES: readonly { readonly id: string; readonly count: number }[] = [
  { id: "devices-10", count: 10 },
  { id: "devices-50", count: 50 },
  { id: "devices-100", count: 100 },
]

export const ALL_GAME_IDS = ["hop", "stack", "lanes", "catch"] as const
