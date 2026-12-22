/**
 * Boundary decoding for saves and commands (Effect v4 Schema). Everything that arrives
 * from localStorage, a file, or an HTTP body goes through here before the sim sees it.
 */
import { Schema } from "effect"

const RngState = Schema.Tuple([Schema.Int, Schema.Int, Schema.Int, Schema.Int])
const GameIdSchema = Schema.Literals(["hop", "stack", "lanes", "catch"])
const SiteIdSchema = Schema.Literals(["zoomail", "playcash", "bank", "autotap-shop", "autotap"])
const PhaseSchema = Schema.Literals(["playing", "over", "ad"])
const BotStateSchema = Schema.Literals(["starting", "running", "lagging", "crashed", "stopped", "paused"])
const EarningPointSchema = Schema.Struct({ tick: Schema.Int, amount: Schema.Number })
const DiagnosticSchema = Schema.Struct({ message: Schema.String, line: Schema.Int, column: Schema.Int })

const AdSchema = Schema.Struct({
  seed: Schema.Int,
  durationTicks: Schema.Int,
  elapsedTicks: Schema.Int,
  invalid: Schema.Boolean,
})

const PendingPressSchema = Schema.Struct({ tick: Schema.Int, bit: Schema.Int, length: Schema.Int })

const SavedBotSchema = Schema.Struct({
  state: BotStateSchema,
  lastError: Schema.NullOr(Schema.String),
  logs: Schema.Array(Schema.String),
  lagTicks: Schema.Array(Schema.Int),
  seed: Schema.Int,
  pollOffset: Schema.Int,
  heldTarget: Schema.Int,
  heldActive: Schema.Int,
  tapBits: Schema.Int,
  pending: Schema.Array(PendingPressSchema),
  /** Base64 of a suspended powered-off program; null for running bots (they restart). */
  snapshot: Schema.NullOr(Schema.String),
  programRevision: Schema.Int,
})

const SavedDeviceSchema = Schema.Struct({
  id: Schema.String,
  model: Schema.String,
  name: Schema.String,
  purchaseIndex: Schema.Int,
  game: Schema.NullOr(GameIdSchema),
  programId: Schema.NullOr(Schema.String),
  power: Schema.Boolean,
  suspicion: Schema.Number,
  decayTicks: Schema.Int,
  resetTicksLeft: Schema.Int,
  phase: PhaseSchema,
  phaseTicks: Schema.Int,
  score: Schema.Int,
  best: Schema.Int,
  sessions: Schema.Int,
  adsCompleted: Schema.Int,
  earnings: Schema.Number,
  /** Opaque minigame snapshot; only the rules that created it read it back. */
  state: Schema.NullOr(Schema.Unknown),
  ad: Schema.NullOr(AdSchema),
  sessionStartTick: Schema.Int,
  sessionTicks: Schema.Int,
  sessionScore: Schema.Int,
  sessionInvalid: Schema.Boolean,
  pressTicks: Schema.Array(Schema.Int),
  rng: RngState,
  recentEarnings: Schema.Array(EarningPointSchema),
  manualHeld: Schema.Int,
  manualPressed: Schema.Int,
  queuedClose: Schema.Boolean,
  queuedClick: Schema.Boolean,
  bot: Schema.NullOr(SavedBotSchema),
})

const SavedProgramSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  source: Schema.String,
  storage: Schema.Record(Schema.String, Schema.Unknown),
  diagnostics: Schema.Array(DiagnosticSchema),
  revision: Schema.Int,
})

const StatsSchema = Schema.Struct({
  adsCompleted: Schema.Int,
  adsRejected: Schema.Int,
  sessions: Schema.Int,
  bestScores: Schema.Record(Schema.String, Schema.Number),
})

const EmailLinkSchema = Schema.Struct({
  label: Schema.String,
  target: SiteIdSchema,
  path: Schema.optional(Schema.String),
})

const EmailSchema = Schema.Struct({
  id: Schema.String,
  from: Schema.String,
  fromAddress: Schema.String,
  subject: Schema.String,
  body: Schema.String,
  receivedTick: Schema.Int,
  read: Schema.Boolean,
  spam: Schema.Boolean,
  links: Schema.Array(EmailLinkSchema),
})

const AccountSchema = Schema.Struct({
  email: Schema.NullOr(Schema.String),
  site: Schema.Boolean,
  bank: Schema.NullOr(Schema.Struct({ accountNumber: Schema.String })),
  bankLinked: Schema.Boolean,
  extension: Schema.Boolean,
})

const TransactionSchema = Schema.Struct({
  tick: Schema.Int,
  label: Schema.String,
  amount: Schema.Number,
  account: Schema.Literals(["site", "bank"]),
})

const PendingCashOutSchema = Schema.Struct({
  amount: Schema.Number,
  net: Schema.Number,
  landsAtTick: Schema.Int,
})

const StorySchema = Schema.Struct({
  /** Scripted beats 0-10 only; milestone emails are tracked in `sent`. */
  beat: Schema.Int,
  emailCreatedTick: Schema.NullOr(Schema.Int),
  growthhacksAtTick: Schema.NullOr(Schema.Int),
  installTick: Schema.NullOr(Schema.Int),
  sent: Schema.Array(Schema.String),
  suspendedOnce: Schema.Boolean,
  lastWarningTick: Schema.Int,
  cashOutLanded: Schema.Boolean,
})

export const SaveDataSchema = Schema.Struct({
  version: Schema.Literal(2),
  tick: Schema.Int,
  cash: Schema.Number,
  siteBalance: Schema.Number,
  lifetimeEarnings: Schema.Number,
  rng: RngState,
  nextDeviceNumber: Schema.Int,
  nextProgramNumber: Schema.Int,
  nextEmailNumber: Schema.Int,
  devices: Schema.Array(SavedDeviceSchema),
  programs: Schema.Array(SavedProgramSchema),
  ownedGames: Schema.Array(GameIdSchema),
  ownedUpgrades: Schema.Array(Schema.String),
  milestones: Schema.Array(Schema.String),
  stats: StatsSchema,
  revenue: Schema.Struct({ ring: Schema.Array(Schema.Number), lastBucket: Schema.Int }),
  earnings: Schema.Array(EarningPointSchema),
  account: AccountSchema,
  inbox: Schema.Array(EmailSchema),
  bookmarks: Schema.Array(SiteIdSchema),
  transactions: Schema.Array(TransactionSchema),
  pendingCashOuts: Schema.Array(PendingCashOutSchema),
  story: StorySchema,
})

export type SavedBot = Schema.Schema.Type<typeof SavedBotSchema>
export type SavedDevice = Schema.Schema.Type<typeof SavedDeviceSchema>
export type SavedProgram = Schema.Schema.Type<typeof SavedProgramSchema>
export type SaveData = Schema.Schema.Type<typeof SaveDataSchema>

export const CommandSchema = Schema.Union([
  Schema.Struct({ type: Schema.Literal("createEmail"), username: Schema.String }),
  Schema.Struct({ type: Schema.Literal("readEmail"), emailId: Schema.String }),
  Schema.Struct({ type: Schema.Literal("joinSite") }),
  Schema.Struct({ type: Schema.Literal("openBank") }),
  Schema.Struct({ type: Schema.Literal("linkBank") }),
  Schema.Struct({ type: Schema.Literal("cashOut"), amount: Schema.Number }),
  Schema.Struct({ type: Schema.Literal("installExtension") }),
  Schema.Struct({ type: Schema.Literal("buyDevice"), model: Schema.String }),
  Schema.Struct({ type: Schema.Literal("sellDevice"), deviceId: Schema.String }),
  Schema.Struct({ type: Schema.Literal("renameDevice"), deviceId: Schema.String, name: Schema.String }),
  Schema.Struct({ type: Schema.Literal("setDeviceGame"), deviceId: Schema.String, game: Schema.NullOr(GameIdSchema) }),
  Schema.Struct({ type: Schema.Literal("buyGame"), game: GameIdSchema }),
  Schema.Struct({ type: Schema.Literal("buyUpgrade"), upgrade: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("saveProgram"),
    programId: Schema.optional(Schema.String),
    name: Schema.String,
    source: Schema.String,
  }),
  Schema.Struct({ type: Schema.Literal("deleteProgram"), programId: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("assignProgram"),
    deviceId: Schema.String,
    programId: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({ type: Schema.Literal("setPower"), deviceId: Schema.String, on: Schema.Boolean }),
  Schema.Struct({ type: Schema.Literal("resetDevice"), deviceId: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("input"),
    deviceId: Schema.String,
    button: Schema.String,
    down: Schema.Boolean,
  }),
])

export type DecodedCommand = Schema.Schema.Type<typeof CommandSchema>

const decodeSaveSync = Schema.decodeUnknownSync(SaveDataSchema)
const decodeCommandSync = Schema.decodeUnknownSync(CommandSchema)

const describe = (error: unknown): string => {
  if (error instanceof Error && error.message.length > 0) {
    const first = error.message.split("\n")[0] as string
    return first.length > 0 ? first : "Invalid data"
  }
  return "Invalid data"
}

export type SaveDecodeResult =
  | { readonly ok: true; readonly save: SaveData }
  | { readonly ok: false; readonly error: string }
export type CommandDecodeResult =
  | { readonly ok: true; readonly command: DecodedCommand }
  | { readonly ok: false; readonly error: string }

export function decodeSave(input: unknown): SaveDecodeResult {
  if (typeof input === "object" && input !== null && (input as { readonly version?: unknown }).version === 1) {
    return {
      ok: false,
      error:
        "This is a version 1 save (devices and modules). Click Farm saves are now version 2 (instances and global functions); start a new game.",
    }
  }
  try {
    return { ok: true, save: decodeSaveSync(input) }
  } catch (error) {
    return { ok: false, error: `Not a Click Farm save: ${describe(error)}` }
  }
}

export function decodeCommand(input: unknown): CommandDecodeResult {
  try {
    return { ok: true, command: decodeCommandSync(input) }
  } catch (error) {
    return { ok: false, error: `Not a Click Farm command: ${describe(error)}` }
  }
}
