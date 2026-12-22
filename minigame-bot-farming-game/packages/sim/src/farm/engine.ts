import type {
  Catalog,
  CreateGameOptions,
  Game,
  GameEvent,
  Json,
  ProgramDiagnostic,
  ScreenRef,
  SaveData,
} from "../api.ts"
import type { BotRuntime } from "../bots/types.ts"
import type { MinigameRegistry } from "../games/types.ts"
import { createRng } from "../rng.ts"
import { applyBotActions, botPollTick, buildFrame, crash, isBotLive, syncBot } from "./bots.ts"
import { buildCatalog, indexCatalog } from "./catalog.ts"
import { applyCommand } from "./commands.ts"
import { PERSONAL_MODEL_ID } from "./constants.ts"
import { codeLimit } from "./derive.ts"
import { createDevice, startRound, stepDevice } from "./devices.ts"
import { drainEvents } from "./events.ts"
import { createRevenue, advanceRevenue } from "./revenue.ts"
import { restoreState, saveGame } from "./save.ts"
import { createAccountState, createStoryState, storyTick } from "./story/index.ts"
import { decaySuspicion } from "./suspicion.ts"
import type { Device, FarmContext, FarmState, TickScratch } from "./types.ts"
import { screenFor, view } from "./views.ts"

export interface FarmOptions extends CreateGameOptions {
  readonly minigames: MinigameRegistry
  readonly bots: BotRuntime
}

function freshScratch(): TickScratch {
  return { ops: [], polled: [], frames: [] }
}

function freshState(seed: number, catalog: Catalog): FarmState {
  const ownedGames = new Set(catalog.games.filter((game) => game.price === 0).map((game) => game.id))
  return {
    tick: 0,
    cash: 0,
    siteBalance: 0,
    lifetimeEarnings: 0,
    rng: createRng(seed),
    account: createAccountState(),
    inbox: [],
    nextEmailNumber: 1,
    bookmarks: [],
    transactions: [],
    pendingCashOuts: [],
    story: createStoryState(),
    devices: [],
    deviceIndex: new Map(),
    programs: new Map(),
    nextProgramNumber: 1,
    nextDeviceNumber: 1,
    ownedGames,
    ownedUpgrades: new Set(),
    milestones: new Set(),
    stats: { adsCompleted: 0, adsRejected: 0, sessions: 0, bestScores: {} },
    revenue: createRevenue(),
    farmEarnings: [],
    events: [],
    fleet: new Map(),
    scratch: freshScratch(),
    dirty: true,
    viewTick: -1,
    cachedView: null,
    disposed: false,
  }
}

function addDevice(ctx: FarmContext, device: Device): void {
  ctx.state.devices.push(device)
  ctx.state.deviceIndex.set(device.id, device)
}

function seedNewFarm(ctx: FarmContext): void {
  ctx.state.bookmarks.push("zoomail")
  addDevice(
    ctx,
    createDevice(ctx.state, {
      id: "personal",
      modelId: PERSONAL_MODEL_ID,
      name: "Your tab",
      purchaseIndex: -1,
      game: null,
    }),
  )
}

/** Devices restored mid-round keep it; anything idle gets a fresh round so screen() works. */
function ensureRounds(ctx: FarmContext): void {
  for (const device of ctx.state.devices) {
    if (device.game === null || device.state !== null) continue
    if (!device.power || device.resetTicksLeft > 0 || device.suspicion >= 100) continue
    startRound(ctx, device)
  }
}

async function settleBots(ctx: FarmContext, scratch: TickScratch): Promise<void> {
  if (scratch.ops.length > 0) await Promise.all(scratch.ops)
  if (scratch.frames.length === 0) return
  const actions = await ctx.bots.exchange(scratch.frames)
  for (const device of scratch.polled) {
    const action = actions.get(device.id)
    if (action !== undefined) applyBotActions(ctx, device, action)
    const status = ctx.bots.status(device.id)
    if (status !== null && status.state === "crashed") crash(ctx, device, status.error ?? "bot crashed")
  }
}

/**
 * One fixed step, in the documented order: device phases, then bot control and polls.
 * Returns a promise only when a bot has to be awaited.
 */
function tickOnce(ctx: FarmContext): Promise<void> | null {
  const state = ctx.state
  state.tick++
  advanceRevenue(state.revenue, state.tick)

  for (const device of state.devices) stepDevice(ctx, device)
  decaySuspicion(state)
  storyTick(ctx)

  const scratch = state.scratch
  const { ops, polled, frames } = scratch
  ops.length = 0
  polled.length = 0
  frames.length = 0
  for (const device of state.devices) {
    if (device.bot === null) continue
    const op = syncBot(ctx, device)
    if (op !== null) ops.push(op)
    if (botPollTick(ctx, device)) {
      polled.push(device)
      frames.push(buildFrame(ctx, device))
    }
  }

  state.dirty = true
  if (ops.length === 0 && frames.length === 0) return null
  return settleBots(ctx, scratch)
}

class FarmGame implements Game {
  readonly catalog: Catalog
  private readonly ctx: FarmContext
  /** Advance and save chain on this queue so overlapping calls behave like sequential ones. */
  private queue: Promise<unknown> = Promise.resolve()

  constructor(ctx: FarmContext) {
    this.ctx = ctx
    this.catalog = ctx.catalog
  }

  private serialized<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation, operation)
    this.queue = result.catch(() => undefined)
    return result
  }

  dispatch(command: Parameters<Game["dispatch"]>[0]): ReturnType<Game["dispatch"]> {
    if (this.ctx.state.disposed) return { ok: false, error: "This game has been disposed." }
    return applyCommand(this.ctx, command)
  }

  advance(ticks: number): Promise<void> {
    return this.serialized(() => this.run(ticks))
  }

  private async run(ticks: number): Promise<void> {
    const state = this.ctx.state
    if (state.disposed) return
    if (!Number.isFinite(ticks) || ticks <= 0) return
    const count = Math.floor(ticks)
    for (let index = 0; index < count; index++) {
      const pending = tickOnce(this.ctx)
      if (pending !== null) await pending
    }
  }

  view(): ReturnType<Game["view"]> {
    return view(this.ctx)
  }

  screen(deviceId: string): ScreenRef | null {
    return screenFor(this.ctx, deviceId)
  }

  observation(deviceId: string): Json | null {
    return this.ctx.state.deviceIndex.get(deviceId)?.observation ?? null
  }

  drainEvents(): GameEvent[] {
    return drainEvents(this.ctx.state)
  }

  async checkProgram(source: string): Promise<readonly ProgramDiagnostic[]> {
    if (typeof source !== "string") return [{ message: "Program source must be text.", line: 1, column: 1 }]
    const limit = codeLimit(this.ctx.state)
    if (source.length > limit) {
      return [{ message: `Program is ${source.length} characters; the limit is ${limit}.`, line: 1, column: limit + 1 }]
    }
    return this.ctx.bots.check(source)
  }

  save(): Promise<SaveData> {
    return this.serialized(() => saveGame(this.ctx))
  }

  async dispose(): Promise<void> {
    const state = this.ctx.state
    if (state.disposed) return
    state.disposed = true
    for (const device of state.devices) {
      if (device.bot !== null && isBotLive(device.bot.lifecycle)) this.ctx.bots.stop(device.id)
    }
    await this.ctx.bots.dispose()
  }
}

export async function createFarm(options: FarmOptions): Promise<Game> {
  if (options.save !== undefined && (options.save as { readonly version?: number }).version !== 2) {
    throw new Error("Unsupported save version: decode it with decodeSave from @farm/sim/schema.")
  }
  const catalog = buildCatalog(options.minigames)
  const index = indexCatalog(catalog)
  const state = freshState(options.seed, catalog)
  const ctx: FarmContext = { state, minigames: options.minigames, bots: options.bots, catalog, index }
  if (options.save === undefined) seedNewFarm(ctx)
  else await restoreState(ctx, options.save)
  ensureRounds(ctx)
  // Bring restored bots in line before returning so a loaded farm exposes its real state.
  for (const device of ctx.state.devices) {
    const op = syncBot(ctx, device)
    if (op !== null) await op
  }
  return new FarmGame(ctx)
}
