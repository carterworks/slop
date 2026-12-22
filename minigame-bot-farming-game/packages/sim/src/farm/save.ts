import type { DeviceId, GameId, Json, ProgramDiagnostic } from "../api.ts"
import { createRng } from "../rng.ts"
import type { SaveData, SavedBot, SavedDevice, SavedProgram } from "../schema.ts"
import { botState, pauseBot } from "./bots.ts"
import { createRevenue } from "./revenue.ts"
import { MAX_LOG_LINES, REVENUE_MAX_BUCKETS } from "./constants.ts"
import { createStoryState } from "./story/index.ts"
import { createDevice, syncScreen } from "./devices.ts"
import { scheduleProgramCheck } from "./programs.ts"
import type { BotLifecycle, Device, DeviceBot, FarmContext, FarmState, PendingPress, Program } from "./types.ts"

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/"

/** Hand-rolled so the sim stays free of DOM/Node globals (btoa/atob/Buffer). */
export function toBase64(bytes: Uint8Array): string {
  let out = ""
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index] as number
    const b = index + 1 < bytes.length ? (bytes[index + 1] as number) : 0
    const c = index + 2 < bytes.length ? (bytes[index + 2] as number) : 0
    const chunk = (a << 16) | (b << 8) | c
    out += BASE64[(chunk >> 18) & 63]
    out += BASE64[(chunk >> 12) & 63]
    out += index + 1 < bytes.length ? BASE64[(chunk >> 6) & 63] : "="
    out += index + 2 < bytes.length ? BASE64[chunk & 63] : "="
  }
  return out
}

export function fromBase64(text: string): Uint8Array {
  const clean = text.replaceAll("=", "")
  const bytes = new Uint8Array(Math.floor((clean.length * 3) / 4))
  let buffer = 0
  let bits = 0
  let offset = 0
  for (const char of clean) {
    const value = BASE64.indexOf(char)
    if (value < 0) continue
    buffer = (buffer << 6) | value
    bits += 6
    if (bits >= 8) {
      bits -= 8
      bytes[offset++] = (buffer >> bits) & 0xff
    }
  }
  return bytes.subarray(0, offset)
}

/**
 * A save owns its data. Minigame state is mutated in place every tick, so handing the live
 * object to a save (or to two restores) would let one game rewrite the snapshot.
 */
function clone<T>(value: T): T {
  return value === null || typeof value !== "object" ? value : (JSON.parse(JSON.stringify(value)) as T)
}

function saveBot(device: Device): SavedBot | null {
  const bot = device.bot
  if (bot === null) return null
  return {
    state: botState(bot.lifecycle, device.power),
    lastError: bot.lifecycle.kind === "crashed" ? bot.lifecycle.error : null,
    logs: bot.logs.slice(),
    lagTicks: bot.lagTicks.slice(),
    seed: bot.seed,
    pollOffset: bot.pollOffset,
    heldTarget: bot.heldTarget,
    heldActive: bot.heldActive,
    tapBits: bot.tapBits,
    pending: bot.pending.map((press) => ({ tick: press.tick, bit: press.bit, length: press.length })),
    snapshot: bot.snapshot === null ? null : toBase64(bot.snapshot),
    programRevision: bot.programRevision,
  }
}

function saveDevice(device: Device): SavedDevice {
  return {
    id: device.id,
    model: device.modelId,
    name: device.name,
    purchaseIndex: device.purchaseIndex,
    game: device.game,
    programId: device.programId,
    power: device.power,
    suspicion: device.suspicion,
    decayTicks: device.decayTicks,
    resetTicksLeft: device.resetTicksLeft,
    phase: device.phase,
    phaseTicks: device.phaseTicks,
    score: device.score,
    best: device.best,
    sessions: device.sessions,
    adsCompleted: device.adsCompleted,
    earnings: device.earnings,
    state: clone(device.state) as Json | null,
    ad: device.ad === null ? null : { ...device.ad },
    sessionStartTick: device.sessionStartTick,
    sessionTicks: device.sessionTicks,
    sessionScore: device.sessionScore,
    sessionInvalid: device.sessionInvalid,
    pressTicks: device.pressTicks.slice(),
    rng: device.rng.state(),
    recentEarnings: device.recentEarnings.map((point) => ({ ...point })),
    manualHeld: device.manualHeld,
    manualPressed: device.manualPressed,
    queuedClose: device.queuedClose,
    queuedClick: device.queuedClick,
    bot: saveBot(device),
  }
}

function saveProgram(program: Program): SavedProgram {
  return {
    id: program.id,
    name: program.name,
    source: program.source,
    storage: clone(program.storage),
    diagnostics: program.diagnostics.map((diagnostic) => ({ ...diagnostic })),
    revision: program.revision,
  }
}

export function toSaveData(state: FarmState): SaveData {
  return {
    version: 2,
    tick: state.tick,
    cash: state.cash,
    siteBalance: state.siteBalance,
    lifetimeEarnings: state.lifetimeEarnings,
    rng: state.rng.state(),
    nextDeviceNumber: state.nextDeviceNumber,
    nextProgramNumber: state.nextProgramNumber,
    nextEmailNumber: state.nextEmailNumber,
    devices: state.devices.map((device) => saveDevice(device)),
    programs: [...state.programs.values()].map((program) => saveProgram(program)),
    ownedGames: [...state.ownedGames],
    ownedUpgrades: [...state.ownedUpgrades],
    milestones: [...state.milestones],
    stats: {
      adsCompleted: state.stats.adsCompleted,
      adsRejected: state.stats.adsRejected,
      sessions: state.stats.sessions,
      bestScores: { ...state.stats.bestScores } as Readonly<Record<string, number>>,
    },
    revenue: { ring: state.revenue.ring.slice(), lastBucket: state.revenue.lastBucket },
    earnings: state.farmEarnings.map((point) => ({ ...point })),
    account: {
      email: state.account.email,
      site: state.account.site,
      bank: state.account.bank === null ? null : { ...state.account.bank },
      bankLinked: state.account.bankLinked,
      extension: state.account.extension,
    },
    inbox: state.inbox.map((message) => {
      const links = message.links.map((link) => {
        const copy: { label: string; target: typeof link.target; path?: string } = {
          label: link.label,
          target: link.target,
        }
        if (link.path !== undefined) copy.path = link.path
        return copy
      })
      return {
        id: message.id,
        from: message.from,
        fromAddress: message.fromAddress,
        subject: message.subject,
        body: message.body,
        receivedTick: message.receivedTick,
        read: message.read,
        spam: message.spam,
        links,
      }
    }),
    bookmarks: state.bookmarks.slice(),
    transactions: state.transactions.map((entry) => ({ ...entry })),
    pendingCashOuts: state.pendingCashOuts.map((transfer) => ({ ...transfer })),
    story: {
      beat: state.story.beat,
      emailCreatedTick: state.story.emailCreatedTick,
      growthhacksAtTick: state.story.growthhacksAtTick,
      installTick: state.story.installTick,
      sent: [...state.story.sent],
      suspendedOnce: state.story.suspendedOnce,
      lastWarningTick: state.story.lastWarningTick,
      cashOutLanded: state.story.cashOutLanded,
    },
  }
}

/**
 * Suspends powered-off bots to bytes so a reload can resume them exactly; running bots are
 * deliberately not snapshotted (they restart from the top, see docs/botsdk.md).
 */
export async function saveGame(ctx: FarmContext): Promise<SaveData> {
  for (const device of ctx.state.devices) {
    const bot = device.bot
    if (bot === null || device.power) continue
    if (bot.lifecycle.kind === "idle" || bot.lifecycle.kind === "waiting" || bot.lifecycle.kind === "crashed") continue
    await pauseBot(ctx, device)
  }
  return toSaveData(ctx.state)
}

function restoreBot(saved: SavedBot, powered: boolean, programId: string | null): DeviceBot {
  // Powered devices restart from the top on load; only suspended (powered-off) bots resume.
  const snapshot = powered || saved.snapshot === null ? null : fromBase64(saved.snapshot)
  let lifecycle: BotLifecycle
  if (saved.state === "crashed") lifecycle = { kind: "crashed", error: saved.lastError ?? "bot crashed" }
  else if (programId === null) lifecycle = { kind: "idle" }
  else lifecycle = { kind: "waiting" }
  return {
    lifecycle,
    logs: saved.logs.slice(0, MAX_LOG_LINES),
    lagTicks: saved.lagTicks.slice(),
    seed: saved.seed,
    pollOffset: saved.pollOffset,
    heldTarget: saved.heldTarget,
    heldActive: saved.heldActive,
    tapBits: saved.tapBits,
    pending: saved.pending.map((press): PendingPress => ({
      tick: press.tick,
      bit: press.bit,
      length: press.length === 1 ? 1 : 0,
    })),
    snapshot,
    nextToken: 0,
    programRevision: saved.programRevision,
  }
}

function restoreDevice(saved: SavedDevice, ctx: FarmContext): Device {
  const device = createDevice(ctx.state, {
    id: saved.id,
    modelId: saved.model,
    name: saved.name,
    purchaseIndex: saved.purchaseIndex,
    game: saved.game === null ? null : (saved.game as GameId),
  })
  device.programId = saved.programId
  device.power = saved.power
  device.suspicion = saved.suspicion
  device.decayTicks = saved.decayTicks
  device.resetTicksLeft = saved.resetTicksLeft
  device.phase = saved.phase
  device.phaseTicks = saved.phaseTicks
  device.score = saved.score
  device.best = saved.best
  device.sessions = saved.sessions
  device.adsCompleted = saved.adsCompleted
  device.earnings = saved.earnings
  device.state = clone(saved.state)
  device.ad = saved.ad === null ? null : { ...saved.ad }
  device.sessionStartTick = saved.sessionStartTick
  device.sessionTicks = saved.sessionTicks
  device.sessionScore = saved.sessionScore
  device.sessionInvalid = saved.sessionInvalid
  device.pressTicks = saved.pressTicks.slice()
  device.rng = createRng(saved.rng)
  device.recentEarnings = saved.recentEarnings.map((point) => ({ tick: point.tick, amount: point.amount }))
  device.manualHeld = saved.manualHeld
  device.manualPressed = saved.manualPressed
  device.queuedClose = saved.queuedClose
  device.queuedClick = saved.queuedClick
  if (saved.bot !== null) device.bot = restoreBot(saved.bot, saved.power, saved.programId)
  syncScreen(ctx, device)
  return device
}

export async function restoreState(ctx: FarmContext, save: SaveData): Promise<void> {
  const state = ctx.state
  state.tick = save.tick
  state.cash = save.cash
  state.siteBalance = save.siteBalance
  state.lifetimeEarnings = save.lifetimeEarnings
  state.nextDeviceNumber = save.nextDeviceNumber
  state.nextProgramNumber = save.nextProgramNumber
  state.nextEmailNumber = save.nextEmailNumber
  state.milestones = new Set(save.milestones)
  state.stats = {
    adsCompleted: save.stats.adsCompleted,
    adsRejected: save.stats.adsRejected,
    sessions: save.stats.sessions,
    bestScores: { ...save.stats.bestScores } as Partial<Record<GameId, number>>,
  }
  const ring = save.revenue.ring.slice()
  while (ring.length < REVENUE_MAX_BUCKETS) ring.push(0)
  state.revenue = { ...createRevenue(), ring, lastBucket: save.revenue.lastBucket }
  state.farmEarnings = save.earnings.map((point) => ({ tick: point.tick, amount: point.amount }))

  state.account = {
    email: save.account.email,
    site: save.account.site,
    bank: save.account.bank === null ? null : { ...save.account.bank },
    bankLinked: save.account.bankLinked,
    extension: save.account.extension,
  }
  state.inbox = save.inbox.map((message) => ({
    id: message.id,
    from: message.from,
    fromAddress: message.fromAddress,
    subject: message.subject,
    body: message.body,
    receivedTick: message.receivedTick,
    read: message.read,
    spam: message.spam,
    links: message.links.map((link) => ({ ...link })),
  }))
  state.bookmarks = save.bookmarks.slice()
  state.transactions = save.transactions.map((entry) => ({ ...entry }))
  state.pendingCashOuts = save.pendingCashOuts.map((transfer) => ({ ...transfer }))

  const story = createStoryState()
  story.beat = save.story.beat
  story.emailCreatedTick = save.story.emailCreatedTick
  story.growthhacksAtTick = save.story.growthhacksAtTick
  story.installTick = save.story.installTick
  story.sent = new Set(save.story.sent)
  story.suspendedOnce = save.story.suspendedOnce
  story.lastWarningTick = save.story.lastWarningTick
  story.cashOutLanded = save.story.cashOutLanded
  state.story = story

  state.programs = new Map()
  for (const program of save.programs) {
    state.programs.set(program.id, {
      id: program.id,
      name: program.name,
      source: program.source,
      storage: clone(program.storage) as Record<string, Json>,
      diagnostics: program.diagnostics.map((diagnostic: ProgramDiagnostic) => ({ ...diagnostic })),
      revision: program.revision,
      checking: true,
    })
  }

  state.devices = []
  state.deviceIndex = new Map<DeviceId, Device>()
  for (const saved of save.devices) {
    const device = restoreDevice(saved, ctx)
    state.devices.push(device)
    state.deviceIndex.set(device.id, device)
  }
  // Restored last: createDevice forks throwaway streams from this rng.
  state.rng = createRng(save.rng)
  state.ownedGames = new Set(save.ownedGames)
  state.ownedUpgrades = new Set(save.ownedUpgrades)
  state.fleet = new Map()
  state.events = []
  state.cachedView = null
  state.viewTick = -1
  state.dirty = true

  // Saved diagnostics may predate the last edit, so every program is re-checked before it
  // can deploy; awaiting here keeps the first advance after a load deterministic.
  await Promise.all([...state.programs.values()].map((program) => scheduleProgramCheck(ctx, program)))
}
