import type { DeviceId, GameId } from "../api.ts"
import { adAutoDismissAt, adClosable, beginAd, clickThroughSuspicion, finishAd, misclickAd } from "./ads.ts"
import { applyBotPending, requestBotRestart } from "./bots.ts"
import { OVER_TICKS, SUSPICION_LIMIT, SUSPICION_RESET_VALUE } from "./constants.ts"
import { bestNetwork } from "./derive.ts"
import { pushEvent } from "./events.ts"
import { applySessionSignals } from "./suspicion.ts"
import type { Device, FarmContext, FarmState, MutableScreen } from "./types.ts"

export interface NewDeviceOptions {
  readonly id: DeviceId
  readonly modelId: string
  readonly name: string
  readonly purchaseIndex: number
  readonly game: GameId | null
}

export function blankScreen(game: GameId | null): MutableScreen {
  return {
    game: game ?? "hop",
    phase: "game",
    state: null,
    ad: null,
    score: 0,
    phaseTicks: 0,
  }
}

export function createDevice(state: FarmState, options: NewDeviceOptions): Device {
  return {
    id: options.id,
    modelId: options.modelId,
    name: options.name,
    purchaseIndex: options.purchaseIndex,
    game: options.game,
    programId: null,
    power: true,
    suspicion: 0,
    decayTicks: 0,
    resetTicksLeft: 0,
    phase: "playing",
    phaseTicks: 0,
    score: 0,
    best: 0,
    sessions: 0,
    adsCompleted: 0,
    earnings: 0,
    state: null,
    ad: null,
    sessionStartTick: state.tick,
    sessionTicks: 0,
    sessionScore: 0,
    sessionInvalid: false,
    pressTicks: [],
    rng: state.rng.fork(),
    recentEarnings: [],
    bot: null,
    manualHeld: 0,
    manualPressed: 0,
    queuedClose: false,
    queuedClick: false,
    screen: blankScreen(options.game),
    screenAd: { seed: 0, durationTicks: 0, elapsedTicks: 0, closable: false, network: "OpenBid" },
    observation: null,
  }
}

export function startRound(ctx: FarmContext, device: Device): void {
  device.phase = "playing"
  device.phaseTicks = 0
  device.score = 0
  device.sessionStartTick = ctx.state.tick
  device.sessionTicks = 0
  device.sessionScore = 0
  device.sessionInvalid = false
  device.ad = null
  device.queuedClose = false
  device.queuedClick = false
  device.manualPressed = 0
  device.pressTicks.length = 0
  device.state = device.game === null ? null : ctx.minigames[device.game].create(device.rng)
  syncScreen(ctx, device)
  ctx.state.dirty = true
}

export function setDeviceGame(ctx: FarmContext, device: Device, game: GameId | null): void {
  device.game = game
  startRound(ctx, device)
  if (device.bot !== null) requestBotRestart(ctx, device)
}

function endSession(ctx: FarmContext, device: Device): void {
  const state = ctx.state
  device.sessionTicks = device.phaseTicks
  device.sessionScore = device.score
  device.sessions++
  state.stats.sessions++
  device.best = Math.max(device.best, device.score)
  if (device.game !== null) {
    const previous = state.stats.bestScores[device.game] ?? 0
    if (device.score > previous) state.stats.bestScores[device.game] = device.score
  }
  device.sessionInvalid = applySessionSignals(ctx, device) || device.suspicion >= SUSPICION_LIMIT
  pushEvent(state, { type: "gameOver", deviceId: device.id, score: device.score, best: device.best })
  device.phase = "over"
  device.phaseTicks = 0
  state.dirty = true
}

function afterAd(ctx: FarmContext, device: Device): void {
  if (device.suspicion >= SUSPICION_LIMIT) {
    // Keep the finished round so screen() stays renderable under the flagged overlay.
    device.phase = "over"
    device.phaseTicks = 0
    return
  }
  startRound(ctx, device)
}

function handleAdActions(ctx: FarmContext, device: Device): void {
  if (device.ad === null) return
  const close = device.queuedClose
  const click = device.queuedClick
  device.queuedClose = false
  device.queuedClick = false
  if (close) {
    if (adClosable(device)) finishAd(ctx, device, "close")
    else misclickAd(ctx, device)
  }
  if (click && device.ad !== null) {
    finishAd(ctx, device, "click")
    if (device.ad === null) clickThroughSuspicion(ctx, device)
  }
  if (device.ad === null) afterAd(ctx, device)
}

function advanceAd(ctx: FarmContext, device: Device): void {
  const ad = device.ad
  if (ad === null) return
  ad.elapsedTicks++
  device.phaseTicks++
  if (ad.elapsedTicks >= adAutoDismissAt(device)) {
    finishAd(ctx, device, "auto")
    afterAd(ctx, device)
  }
  ctx.state.dirty = true
}

function advancePlaying(ctx: FarmContext, device: Device): void {
  if (device.game === null || device.state === null) return
  const game = ctx.minigames[device.game]
  let pressed = device.manualPressed
  device.manualPressed = 0
  if (device.bot !== null) pressed |= applyBotPending(device, ctx.state.tick)
  if (pressed !== 0) device.pressTicks.push(ctx.state.tick)

  const held = device.manualHeld | (device.bot?.heldActive ?? 0)
  const previous = device.score
  const ended = game.step(device.state, { held, pressed }, device.rng)
  device.phaseTicks++
  device.score = game.score(device.state)
  if (device.score !== previous) {
    pushEvent(ctx.state, { type: "point", deviceId: device.id, score: device.score })
    ctx.state.dirty = true
  }
  if (ended) endSession(ctx, device)
}

function finishReset(ctx: FarmContext, device: Device): void {
  device.suspicion = SUSPICION_RESET_VALUE
  device.decayTicks = 0
  startRound(ctx, device)
  if (device.bot !== null) requestBotRestart(ctx, device)
}

export function stepDevice(ctx: FarmContext, device: Device): void {
  if (!device.power) {
    syncScreen(ctx, device)
    return
  }
  if (device.resetTicksLeft > 0) {
    device.resetTicksLeft--
    if (device.resetTicksLeft === 0) finishReset(ctx, device)
    ctx.state.dirty = true
    syncScreen(ctx, device)
    return
  }
  if (device.suspicion >= SUSPICION_LIMIT) {
    syncScreen(ctx, device)
    return
  }
  if (device.game === null) {
    if (device.phase !== "playing" || device.state !== null) startRound(ctx, device)
    if (device.state === null) return
  }
  if (device.state === null) startRound(ctx, device)

  switch (device.phase) {
    case "playing":
      advancePlaying(ctx, device)
      break
    case "over":
      device.phaseTicks++
      device.manualPressed = 0
      if (device.phaseTicks >= OVER_TICKS) beginAd(ctx, device)
      break
    case "ad":
      handleAdActions(ctx, device)
      if (device.ad !== null) advanceAd(ctx, device)
      break
  }
  syncScreen(ctx, device)
}

export function syncScreen(ctx: FarmContext, device: Device): void {
  const screen = device.screen
  if (device.game !== null) screen.game = device.game
  screen.phase = device.phase === "playing" ? "game" : device.phase
  screen.state = device.state
  screen.score = device.score
  screen.phaseTicks = device.phaseTicks
  if (device.ad === null) {
    screen.ad = null
    return
  }
  const ad = device.screenAd
  ad.seed = device.ad.seed
  ad.durationTicks = device.ad.durationTicks
  ad.elapsedTicks = device.ad.elapsedTicks
  ad.closable = adClosable(device)
  ad.network = bestNetwork(ctx.state).name
  screen.ad = ad
}

export function defaultDeviceName(ctx: FarmContext, modelId: string, index: number): string {
  const model = ctx.index.models.get(modelId)
  return `${model?.name ?? modelId} ${index}`
}
