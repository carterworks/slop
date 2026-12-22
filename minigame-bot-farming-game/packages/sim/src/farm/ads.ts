import {
  AD_AUTO_DISMISS_TICKS,
  AD_DURATION_SECONDS,
  AD_QUALITY_DURATION_SECONDS,
  BASE_AD_VALUE,
  SUSPICION_CLICK_AD,
  SUSPICION_LIMIT,
  SUSPICION_MISCLICK,
  TICKS_PER_SECOND,
} from "./constants.ts"
import { bestNetwork } from "./derive.ts"
import { pushEvent } from "./events.ts"
import { recordTransaction } from "./ledger.ts"
import { award, checkMilestones } from "./milestones.ts"
import { addRevenue, recordEarning } from "./revenue.ts"
import { storyOnAdPaid } from "./story/index.ts"
import { addSuspicion } from "./suspicion.ts"
import type { Device, FarmContext } from "./types.ts"

export type AdFinishKind = "close" | "click" | "auto"

export function adClosable(device: Device): boolean {
  return device.ad !== null && device.ad.elapsedTicks >= device.ad.durationTicks
}

export function adAutoDismissAt(device: Device): number {
  return device.ad === null ? 0 : device.ad.durationTicks + AD_AUTO_DISMISS_TICKS
}

export function beginAd(ctx: FarmContext, device: Device): void {
  if (device.game === null) return
  const seconds = AD_DURATION_SECONDS[device.rng.int(AD_DURATION_SECONDS.length)] ?? 10
  device.ad = {
    seed: device.rng.int(0x7fffffff),
    durationTicks: seconds * TICKS_PER_SECOND,
    elapsedTicks: 0,
    invalid: device.sessionInvalid || device.suspicion >= SUSPICION_LIMIT,
  }
  device.phase = "ad"
  device.phaseTicks = 0
  ctx.state.dirty = true
}

export interface ImpressionValue {
  readonly value: number
  readonly quality: number
}

export function impressionValue(ctx: FarmContext, device: Device): ImpressionValue {
  const def = device.game === null ? undefined : ctx.index.games.get(device.game)
  const multiplier = def?.adMultiplier ?? 1
  const goodScore = def?.goodScore ?? 1
  const sessionSeconds = device.sessionTicks / TICKS_PER_SECOND
  const durationFactor = Math.min(1, Math.max(0.1, sessionSeconds / AD_QUALITY_DURATION_SECONDS))
  const scoreFactor = Math.min(1, Math.max(0, device.sessionScore / goodScore))
  const quality = durationFactor * (0.6 + 0.4 * scoreFactor)
  return { value: BASE_AD_VALUE * multiplier * bestNetwork(ctx.state).multiplier * quality, quality }
}

export function misclickAd(ctx: FarmContext, device: Device): void {
  addSuspicion(ctx, device, SUSPICION_MISCLICK)
  ctx.state.dirty = true
}

/** Pays or rejects the current impression and clears it. The caller starts the next round. */
export function finishAd(ctx: FarmContext, device: Device, kind: AdFinishKind): void {
  const ad = device.ad
  if (ad === null) return
  const state = ctx.state
  const rejected = ad.invalid || device.suspicion >= SUSPICION_LIMIT
  if (rejected) {
    state.stats.adsRejected++
    pushEvent(state, {
      type: "adRejected",
      deviceId: device.id,
      reason: device.suspicion >= SUSPICION_LIMIT ? "account suspended" : "invalid traffic",
    })
  } else {
    const { value, quality } = impressionValue(ctx, device)
    const amount = value * (kind === "click" ? 2.5 : kind === "auto" ? 0.5 : 1)
    const gameName = device.game === null ? "game" : (ctx.index.games.get(device.game)?.name ?? "game")
    device.adsCompleted++
    device.earnings += amount
    state.stats.adsCompleted++
    state.siteBalance += amount
    state.lifetimeEarnings += amount
    recordTransaction(state, `Ad payout · ${gameName}`, amount, "site")
    addRevenue(state.revenue, state.tick, amount)
    recordEarning(device.recentEarnings, state.tick, amount)
    recordEarning(state.farmEarnings, state.tick, amount)
    pushEvent(state, { type: "adPaid", deviceId: device.id, amount, quality })
    award(state, "first-ad")
    checkMilestones(ctx, state)
    storyOnAdPaid(ctx)
  }
  device.ad = null
  state.dirty = true
}

export function clickThroughSuspicion(ctx: FarmContext, device: Device): void {
  addSuspicion(ctx, device, SUSPICION_CLICK_AD)
}
