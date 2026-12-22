import type { DeviceModel, DeviceStatus } from "../api.ts"
import {
  BASE_CODE_LIMIT,
  BASE_IP_CAPACITY,
  BASE_RACK_SLOTS,
  NETWORKS,
  TICKS_PER_SECOND,
  UPGRADE_EFFECTS,
  type NetworkDef,
} from "./constants.ts"
import type { Device, FarmContext, FarmState, Program } from "./types.ts"

export function modelFor(ctx: FarmContext, device: Device): DeviceModel | undefined {
  return ctx.index.models.get(device.modelId)
}

/** Purchased instances, i.e. everything AutoTap bought (the personal tab is not one). */
export function purchaseCount(state: FarmState): number {
  let count = 0
  for (const device of state.devices) if (device.id !== "personal") count++
  return count
}

/**
 * Concurrent instances. Before the extension there is no AutoTap at all; the free plan
 * gives one instance, and plan upgrades raise it.
 */
export function rackSlots(state: FarmState): number {
  if (!state.account.extension) return 0
  let slots = BASE_RACK_SLOTS
  for (const id of state.ownedUpgrades) {
    const effect = UPGRADE_EFFECTS[id]
    if (effect?.rack !== undefined) slots = Math.max(slots, effect.rack)
  }
  return slots
}

export function codeLimit(state: FarmState): number {
  let limit = BASE_CODE_LIMIT
  for (const id of state.ownedUpgrades) {
    const effect = UPGRADE_EFFECTS[id]
    if (effect?.code !== undefined) limit = Math.max(limit, effect.code)
  }
  return limit
}

export function ipCapacity(state: FarmState): number {
  let capacity = BASE_IP_CAPACITY
  for (const id of state.ownedUpgrades) {
    const effect = UPGRADE_EFFECTS[id]
    if (effect?.ip !== undefined) capacity = Math.max(capacity, effect.ip)
  }
  return capacity
}

export function sdkFeatures(state: FarmState): readonly string[] {
  const features = ["sdk.core"]
  for (const feature of ["sdk.timing", "sdk.storage", "sdk.fleet"]) {
    if (state.ownedUpgrades.has(feature)) features.push(feature)
  }
  return features
}

export function bestNetwork(state: FarmState): NetworkDef {
  let best = NETWORKS[0] as NetworkDef
  for (const network of NETWORKS) {
    if (network.upgrade !== null && state.ownedUpgrades.has(network.upgrade) && network.multiplier > best.multiplier) {
      best = network
    }
  }
  return best
}

/** AutoTap functions are global: owned once, they apply to every instance. */
export function hasFunction(state: FarmState, id: string): boolean {
  return state.ownedUpgrades.has(id)
}

export function hasCamera(state: FarmState): "clip" | "hd" | null {
  if (hasFunction(state, "cam.hd")) return "hd"
  if (hasFunction(state, "cam.clip")) return "clip"
  return null
}

/** Polls per second after functions; Turbo Mode can raise it above the tick rate. */
export function pollHz(state: FarmState, model: DeviceModel): number {
  if (model.pollHz <= 0) return 0
  return Math.min(TICKS_PER_SECOND, model.pollHz * (hasFunction(state, "overclock") ? 1.5 : 1))
}

/**
 * True when `tick` is a poll tick. Counting crossings of a fractional per-tick rate keeps
 * e.g. a 45 Hz instance at 45 polls per 60 ticks instead of rounding its interval up to 60 Hz.
 */
export function pollDue(state: FarmState, model: DeviceModel, tick: number, offset: number): boolean {
  const hz = pollHz(state, model)
  if (hz <= 0) return false
  const before = Math.floor(((tick - 1 + offset) * hz) / TICKS_PER_SECOND)
  const now = Math.floor(((tick + offset) * hz) / TICKS_PER_SECOND)
  return now > before
}

export function cpuBudget(state: FarmState, model: DeviceModel): number {
  return model.cpuMs * (hasFunction(state, "overclock") ? 1.5 : 1)
}

export function deviceStatus(device: Device): DeviceStatus {
  if (device.resetTicksLeft > 0) return "resetting"
  if (device.suspicion >= 100) return "flagged"
  if (!device.power) return "off"
  if (device.game === null) return "idle"
  if (device.phase === "playing") return "playing"
  return device.phase
}

export function programDeployable(state: FarmState, program: Program): boolean {
  return !program.checking && program.diagnostics.length === 0 && program.source.length <= codeLimit(state)
}

export function resetCost(model: DeviceModel): number {
  return Math.max(2, model.price * 0.1)
}

/** Stable purchase order wins ties; selling compacts the remaining instances. */
export function reassignPurchaseIndexes(state: FarmState): void {
  let index = 0
  for (const device of state.devices) {
    if (device.id === "personal") continue
    device.purchaseIndex = index++
  }
}

export function sharesCrowdedIp(ctx: FarmContext, device: Device): boolean {
  if (device.id === "personal") return false
  return device.purchaseIndex >= ipCapacity(ctx.state)
}
