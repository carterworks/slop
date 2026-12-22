import type { BotState, BotView, DeviceId, Json } from "../api.ts"
import type { BotActions, BotFrame, BotFleet, BotStartOptions, BotStatus, BotStorage } from "../bots/types.ts"
import {
  BOT_LAG_WINDOW_TICKS,
  HUMANIZER_MAX_DELAY,
  MAX_FLEET_MESSAGES,
  MAX_LOG_LENGTH,
  MAX_LOG_LINES,
  SUSPICION_LIMIT,
  TICKS_PER_SECOND,
} from "./constants.ts"
import { cpuBudget, hasFunction, modelFor, pollDue, pollHz, programDeployable, sdkFeatures } from "./derive.ts"
import { pushEvent } from "./events.ts"
import { buildObservation } from "./sensors.ts"
import { award } from "./milestones.ts"
import type {
  BotEffect,
  BotEvent,
  BotLifecycle,
  Device,
  DeviceBot,
  FarmContext,
  FarmState,
  FleetMessage,
  Program,
  ProgramFleet,
} from "./types.ts"

function ensureFleet(state: FarmState, programId: string): ProgramFleet {
  let fleet = state.fleet.get(programId)
  if (fleet === undefined) {
    const messages: FleetMessage[] = []
    messages.length = MAX_FLEET_MESSAGES
    fleet = { messages, start: 0, next: 0, cursors: new Map() }
    state.fleet.set(programId, fleet)
  }
  return fleet
}

// Program storage is a plain object (it round-trips through JSON saves), so player-chosen keys must
// never reach inherited properties: "constructor" would hand the bot a host function and
// "__proto__" would rewire the object's prototype.
const RESERVED_STORAGE_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"])

function storageFor(state: FarmState, program: Program): BotStorage {
  return {
    get: (key) => (Object.hasOwn(program.storage, key) ? program.storage[key] : undefined),
    set: (key, value) => {
      if (RESERVED_STORAGE_KEYS.has(key)) return
      program.storage[key] = value
      state.dirty = true
    },
    keys: () => Object.keys(program.storage),
  }
}

function fleetFor(state: FarmState, program: Program, deviceId: DeviceId): BotFleet {
  const fleet = ensureFleet(state, program.id)
  return {
    post: (message) => {
      const index = fleet.next
      fleet.messages[index % MAX_FLEET_MESSAGES] = { from: deviceId, message }
      fleet.next = index + 1
      if (fleet.next - fleet.start > MAX_FLEET_MESSAGES) fleet.start = fleet.next - MAX_FLEET_MESSAGES
      state.dirty = true
    },
    inbox: () => {
      const cursor = fleet.cursors.get(deviceId) ?? fleet.start
      const from = Math.max(cursor, fleet.start)
      const messages: Json[] = []
      for (let index = from; index < fleet.next; index++) {
        const entry = fleet.messages[index % MAX_FLEET_MESSAGES]
        if (entry !== undefined && entry.from !== deviceId) messages.push(entry.message)
      }
      fleet.cursors.set(deviceId, fleet.next)
      return messages
    },
  }
}

export function isBotLive(lifecycle: BotLifecycle): boolean {
  switch (lifecycle.kind) {
    case "starting":
    case "running":
    case "lagging":
    case "pausing":
      return true
    default:
      return false
  }
}

/** Public state shown in views; "paused" simply means "powered off" here. */
export function botState(lifecycle: BotLifecycle, powered: boolean): BotState {
  switch (lifecycle.kind) {
    case "idle":
    case "waiting":
      return powered ? "stopped" : "paused"
    case "starting":
      return "starting"
    case "running":
      return "running"
    case "lagging":
      return "lagging"
    case "pausing":
      return "paused"
    case "crashed":
      return "crashed"
  }
}

/** The only writer of `bot.lifecycle`; the caller performs the returned host call. */
function transition(bot: DeviceBot, event: BotEvent): BotEffect {
  const was = bot.lifecycle
  switch (event.type) {
    case "runFromTop":
      bot.snapshot = null
      bot.lifecycle = { kind: "waiting" }
      return isBotLive(was) ? "stop" : null
    case "unassign":
      bot.snapshot = null
      bot.lifecycle = { kind: "idle" }
      return isBotLive(was) ? "stop" : null
    case "hold":
      if (was.kind === "idle" || was.kind === "crashed") return null
      bot.lifecycle = { kind: "waiting" }
      return isBotLive(was) ? "stop" : null
    case "powerOff":
      if (!isBotLive(was) || was.kind === "pausing") return null
      bot.lifecycle = { kind: "pausing", token: event.token }
      return "pause"
    case "run":
      if (was.kind !== "waiting") return null
      bot.lifecycle = { kind: "starting", token: event.token }
      return "start"
    case "started":
      if (was.kind !== "starting" || was.token !== event.token) return null
      bot.snapshot = null
      bot.lifecycle = { kind: "running", token: event.token }
      return null
    case "paused":
      if (was.kind !== "pausing" || was.token !== event.token) return null
      bot.lifecycle = { kind: "waiting" }
      return null
    case "crashed":
      if (was.kind === "crashed") return null
      bot.snapshot = null
      bot.lifecycle = { kind: "crashed", error: event.error }
      return null
    case "lag":
      if (was.kind === "running") bot.lifecycle = { kind: "lagging", token: was.token }
      return null
    case "clearLag":
      if (was.kind === "lagging") bot.lifecycle = { kind: "running", token: was.token }
      return null
  }
}

function applyBotEvent(ctx: FarmContext, device: Device, event: BotEvent): BotEffect {
  const bot = device.bot
  if (bot === null) return null
  const effect = transition(bot, event)
  if (effect === "stop") ctx.bots.stop(device.id)
  ctx.state.dirty = true
  return effect
}

// Hot-path events are shared so steady-state ticking stays allocation-free.
const HOLD: BotEvent = { type: "hold" }
const LAG: BotEvent = { type: "lag" }
const CLEAR_LAG: BotEvent = { type: "clearLag" }

export function createBot(ctx: FarmContext, device: Device): DeviceBot {
  const model = modelFor(ctx, device)
  const rate = model === undefined ? 0 : pollHz(ctx.state, model)
  const spacing = rate <= 0 ? 0 : Math.max(1, Math.floor(TICKS_PER_SECOND / rate))
  return {
    lifecycle: { kind: "idle" },
    logs: [],
    lagTicks: [],
    seed: device.rng.int(0x7fffffff),
    pollOffset: spacing > 1 ? device.rng.int(spacing) : 0,
    heldTarget: 0,
    heldActive: 0,
    tapBits: 0,
    pending: [],
    snapshot: null,
    nextToken: 0,
    programRevision: 0,
  }
}

function clearInput(bot: DeviceBot): void {
  bot.heldTarget = 0
  bot.heldActive = 0
  bot.tapBits = 0
  bot.pending.length = 0
}

/** Queue a fresh start from the top of the program on the next tick. */
export function requestBotRestart(ctx: FarmContext, device: Device): void {
  const bot = device.bot
  if (bot === null) return
  // No program means idle: keep the union's "waiting implies a program" invariant.
  applyBotEvent(ctx, device, device.programId === null ? { type: "unassign" } : { type: "runFromTop" })
  bot.nextToken++
  bot.seed = device.rng.int(0x7fffffff)
  clearInput(bot)
}

/** Stops the live program but keeps the assignment (flagged, resetting, sold). */
export function stopBot(ctx: FarmContext, device: Device): void {
  const bot = device.bot
  if (bot === null) return
  applyBotEvent(ctx, device, { type: "hold" })
  bot.nextToken++
  clearInput(bot)
}

export function attachBot(ctx: FarmContext, device: Device, programId: string | null): void {
  if (device.bot === null) device.bot = createBot(ctx, device)
  device.programId = programId
  const bot = device.bot
  bot.logs = []
  if (programId === null) {
    applyBotEvent(ctx, device, { type: "unassign" })
    bot.nextToken++
    clearInput(bot)
    return
  }
  requestBotRestart(ctx, device)
}

function botOptions(ctx: FarmContext, device: Device, program: Program, seed: number): BotStartOptions {
  const def = device.game === null ? undefined : ctx.index.games.get(device.game)
  return {
    sdk: sdkFeatures(ctx.state),
    seed,
    buttons: def?.buttons ?? [],
    storage: storageFor(ctx.state, program),
    fleet: fleetFor(ctx.state, program, device.id),
  }
}

function failure(ctx: FarmContext, device: Device, token: number, error: unknown): void {
  const bot = device.bot
  if (bot === null || bot.lifecycle.kind !== "starting" || bot.lifecycle.token !== token) return
  crash(ctx, device, error instanceof Error ? error.message : String(error))
}

function begin(ctx: FarmContext, device: Device, program: Program, token: number): Promise<void> {
  const bot = device.bot as DeviceBot
  bot.programRevision = program.revision
  const options = botOptions(ctx, device, program, bot.seed)
  const snapshot = bot.snapshot
  const request =
    snapshot === null
      ? ctx.bots.start(device.id, program.source, options)
      : ctx.bots.resume(device.id, snapshot, options)
  return request
    .then((status: BotStatus) => {
      if (status.state === "crashed") {
        failure(ctx, device, token, status.error ?? "bot crashed")
        return
      }
      applyBotEvent(ctx, device, { type: "started", token })
      if (bot.lifecycle.kind === "running") award(ctx.state, "first-bot")
    })
    .catch((error: unknown) => failure(ctx, device, token, error))
}

export function pauseBot(ctx: FarmContext, device: Device): Promise<void> | null {
  const bot = device.bot
  if (bot === null || !isBotLive(bot.lifecycle)) return null
  const token = ++bot.nextToken
  if (applyBotEvent(ctx, device, { type: "powerOff", token }) !== "pause") return null
  return ctx.bots
    .pause(device.id)
    .then((snapshot) => {
      if (bot.lifecycle.kind !== "pausing" || bot.lifecycle.token !== token) return
      bot.snapshot = snapshot
      applyBotEvent(ctx, device, { type: "paused", token })
    })
    .catch(() => {
      if (bot.lifecycle.kind !== "pausing" || bot.lifecycle.token !== token) return
      bot.snapshot = null
      applyBotEvent(ctx, device, { type: "paused", token })
    })
}

export function crash(ctx: FarmContext, device: Device, message: string): void {
  const bot = device.bot
  if (bot === null || bot.lifecycle.kind === "crashed") return
  applyBotEvent(ctx, device, { type: "crashed", error: message })
  clearInput(bot)
  pushEvent(ctx.state, { type: "botCrashed", deviceId: device.id, error: message })
}

/** Brings one device's bot in line with power, program validity and lifecycle state. */
export function syncBot(ctx: FarmContext, device: Device): Promise<void> | null {
  const bot = device.bot
  if (bot === null) return null

  if (isBotLive(bot.lifecycle)) {
    const status = ctx.bots.status(device.id)
    if (status !== null && status.state === "crashed") {
      crash(ctx, device, status.error ?? "bot crashed")
      return null
    }
  }

  if (!device.power) return pauseBot(ctx, device)

  // No extension, no automation: a crafted save cannot run bots before the story allows it.
  if (!ctx.state.account.extension) {
    applyBotEvent(ctx, device, HOLD)
    return null
  }

  if (device.resetTicksLeft > 0 || device.suspicion >= SUSPICION_LIMIT) {
    applyBotEvent(ctx, device, HOLD)
    return null
  }

  const program = device.programId === null ? undefined : ctx.state.programs.get(device.programId)
  if (program === undefined || device.game === null || !programDeployable(ctx.state, program)) {
    applyBotEvent(ctx, device, HOLD)
    return null
  }

  if (bot.lifecycle.kind !== "waiting") return null
  const token = ++bot.nextToken
  if (applyBotEvent(ctx, device, { type: "run", token }) !== "start") return null
  return begin(ctx, device, program, token)
}

export function botPollTick(ctx: FarmContext, device: Device): boolean {
  const bot = device.bot
  if (bot === null) return false
  const { lifecycle } = bot
  if (lifecycle.kind !== "running" && lifecycle.kind !== "lagging") return false
  const model = modelFor(ctx, device)
  if (model === undefined) return false
  return pollDue(ctx.state, model, ctx.state.tick, bot.pollOffset)
}

export function buildFrame(ctx: FarmContext, device: Device): BotFrame {
  const observation = buildObservation(ctx, device)
  device.observation = observation
  const model = modelFor(ctx, device)
  return {
    deviceId: device.id,
    observation,
    budgetMs: model === undefined ? 0 : cpuBudget(ctx.state, model),
  }
}

function appendLogs(bot: DeviceBot, logs: readonly string[]): void {
  for (const line of logs) bot.logs.push(line.slice(0, MAX_LOG_LENGTH))
  if (bot.logs.length > MAX_LOG_LINES) bot.logs.splice(0, bot.logs.length - MAX_LOG_LINES)
}

function schedulePresses(ctx: FarmContext, device: Device, actions: BotActions): void {
  const bot = device.bot
  if (bot === null) return
  const base = ctx.state.tick + 1
  const humanized = hasFunction(ctx.state, "humanizer")
  const delay = () => (humanized ? device.rng.int(HUMANIZER_MAX_DELAY + 1) : 0)

  const released = bot.heldTarget & ~actions.held
  if (released !== 0) {
    bot.heldActive &= ~released
    bot.pending = bot.pending.filter((press) => press.length === 1 || (released & (1 << press.bit)) === 0)
  }
  for (let bit = 0; bit < 32; bit++) {
    const mask = 1 << bit
    if ((actions.held & mask) !== 0 && (bot.heldTarget & mask) === 0) {
      bot.pending.push({ tick: base + delay(), bit, length: 0 })
    }
    if ((actions.tapped & mask) !== 0) bot.pending.push({ tick: base + delay(), bit, length: 1 })
  }
  bot.heldTarget = actions.held
}

export function applyBotActions(ctx: FarmContext, device: Device, actions: BotActions): void {
  const bot = device.bot
  if (bot === null) return
  appendLogs(bot, actions.logs)
  if (actions.lagged) {
    bot.lagTicks.push(ctx.state.tick)
    applyBotEvent(ctx, device, LAG)
  } else {
    applyBotEvent(ctx, device, CLEAR_LAG)
  }
  const cutoff = ctx.state.tick - BOT_LAG_WINDOW_TICKS
  while (bot.lagTicks.length > 0 && (bot.lagTicks[0] as number) < cutoff) bot.lagTicks.shift()
  schedulePresses(ctx, device, actions)
  if (device.phase === "ad" && device.ad !== null) {
    if (actions.closeAd) device.queuedClose = true
    if (actions.clickAd) device.queuedClick = true
  }
  ctx.state.dirty = true
}

/** Consumes presses that came due this tick and returns their bit edges. */
export function applyBotPending(device: Device, tick: number): number {
  const bot = device.bot
  if (bot === null) return 0
  // A tap of a button the program keeps holding must not release it for a tick.
  bot.heldActive &= ~(bot.tapBits & ~bot.heldTarget)
  bot.tapBits = 0
  if (bot.pending.length === 0) return 0
  let edges = 0
  let keep = 0
  for (const press of bot.pending) {
    if (press.tick > tick) {
      bot.pending[keep++] = press
      continue
    }
    const mask = 1 << press.bit
    bot.heldActive |= mask
    if (press.length === 1) bot.tapBits |= mask
    edges |= mask
  }
  bot.pending.length = keep
  return edges
}

export function botView(device: Device, tick: number): BotView | null {
  const bot = device.bot
  if (bot === null) return null
  const cutoff = tick - BOT_LAG_WINDOW_TICKS
  let lagFrames = 0
  for (const lagTick of bot.lagTicks) if (lagTick >= cutoff) lagFrames++
  return {
    state: botState(bot.lifecycle, device.power),
    lastError: bot.lifecycle.kind === "crashed" ? bot.lifecycle.error : null,
    lagFrames,
    logs: bot.logs.slice(),
  }
}
