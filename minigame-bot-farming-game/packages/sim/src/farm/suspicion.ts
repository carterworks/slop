import {
  HUMANOID_MIN_PRESSES,
  HUMANOID_RHYTHM_CV,
  HUMANOID_RHYTHM_FACTOR,
  INVALID_SESSION_TICKS,
  SHORT_SESSION_TICKS,
  SUSPICION_DECAY_TICKS,
  SUSPICION_INVALID_SESSION,
  SUSPICION_IP_CROWDING,
  SUSPICION_LIMIT,
  SUSPICION_ROBOTIC_RHYTHM,
  SUSPICION_SHORT_SESSION,
} from "./constants.ts"
import { bestNetwork, hasFunction, sharesCrowdedIp } from "./derive.ts"
import { pushEvent } from "./events.ts"
import { award } from "./milestones.ts"
import { storyOnSuspension } from "./story/index.ts"
import type { FarmContext, FarmState, Device } from "./types.ts"

export function addSuspicion(ctx: FarmContext, device: Device, raw: number): void {
  if (device.id === "personal" || raw <= 0) return
  const strictness = bestNetwork(ctx.state).strictness
  const before = device.suspicion
  device.suspicion = Math.min(SUSPICION_LIMIT, device.suspicion + raw * strictness)
  ctx.state.dirty = true
  if (before < SUSPICION_LIMIT && device.suspicion >= SUSPICION_LIMIT) {
    device.suspicion = SUSPICION_LIMIT
    pushEvent(ctx.state, { type: "accountSuspended", deviceId: device.id })
    award(ctx.state, "first-flag")
    storyOnSuspension(ctx, device)
  }
}

/** Coefficient of variation of the gaps between presses, the cheap tell of a scripted player. */
function isRobotic(pressTicks: readonly number[]): boolean {
  if (pressTicks.length < HUMANOID_MIN_PRESSES) return false
  const count = pressTicks.length - 1
  let total = 0
  for (let index = 0; index < count; index++) total += (pressTicks[index + 1] as number) - (pressTicks[index] as number)
  const mean = total / count
  if (mean <= 0) return true
  let variance = 0
  for (let index = 0; index < count; index++) {
    const gap = (pressTicks[index + 1] as number) - (pressTicks[index] as number) - mean
    variance += gap * gap
  }
  const deviation = Math.sqrt(variance / count)
  return deviation / mean < HUMANOID_RHYTHM_CV
}

/**
 * Applies the end-of-session suspicion signals. Returns true when the session was
 * invalid traffic (< 2 s), which makes the following ad unpaid.
 */
export function applySessionSignals(ctx: FarmContext, device: Device): boolean {
  const invalid = device.sessionTicks < INVALID_SESSION_TICKS
  if (device.id === "personal") return invalid

  if (invalid) addSuspicion(ctx, device, SUSPICION_INVALID_SESSION)
  else if (device.sessionTicks < SHORT_SESSION_TICKS) addSuspicion(ctx, device, SUSPICION_SHORT_SESSION)

  if (isRobotic(device.pressTicks)) {
    const factor = hasFunction(ctx.state, "humanizer") ? HUMANOID_RHYTHM_FACTOR : 1
    addSuspicion(ctx, device, SUSPICION_ROBOTIC_RHYTHM * factor)
  }

  if (sharesCrowdedIp(ctx, device)) addSuspicion(ctx, device, SUSPICION_IP_CROWDING)
  return invalid
}

export function decaySuspicion(state: FarmState): void {
  for (const device of state.devices) {
    if (device.id === "personal") continue
    if (device.suspicion <= 0 || device.suspicion >= SUSPICION_LIMIT || device.resetTicksLeft > 0) continue
    device.decayTicks++
    if (device.decayTicks >= SUSPICION_DECAY_TICKS) {
      device.decayTicks = 0
      device.suspicion = Math.max(0, device.suspicion - 1)
      state.dirty = true
    }
  }
}
