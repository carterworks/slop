import type { Json } from "../api.ts"
import type { Rng } from "../rng.ts"
import { TICKS_PER_SECOND } from "./constants.ts"
import { hasCamera, hasFunction } from "./derive.ts"
import type { Device, FarmContext } from "./types.ts"

const CAMERA_SETTINGS = {
  clip: { grid: 4, noise: 1.5 },
  hd: { grid: 0.5, noise: 0.2 },
} as const

const isObject = (value: unknown): value is { readonly [key: string]: Json } =>
  typeof value === "object" && value !== null && !Array.isArray(value)

// A camera misjudges positions and sizes, not counts or indices: quantizing `lane` (0..2) onto a
// 4-unit grid would make cheap-camera bots unplayable rather than merely imprecise.
const SPATIAL_KEYS: ReadonlySet<string> = new Set(["x", "y", "w", "h"])

function quantize(value: Json, grid: number, noise: number, rng: Rng, spatial: boolean): Json {
  if (typeof value === "number") return spatial ? Math.round(value / grid) * grid + rng.range(-noise, noise) : value
  if (Array.isArray(value)) {
    const out: Json[] = []
    for (const entry of value) out.push(quantize(entry, grid, noise, rng, spatial))
    return out
  }
  if (isObject(value)) {
    const out: Record<string, Json> = {}
    for (const key in value) {
      const entry = value[key]
      if (entry !== undefined) out[key] = quantize(entry, grid, noise, rng, SPATIAL_KEYS.has(key))
    }
    return out
  }
  return value
}

function mergeValue(left: Json | undefined, right: Json): Json {
  if (isObject(left) && isObject(right)) {
    const out: Record<string, Json> = {}
    for (const key in left) {
      const entry = left[key]
      if (entry !== undefined) out[key] = entry
    }
    for (const key in right) out[key] = mergeValue(left[key], right[key] as Json)
    return out
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    const out: Json[] = []
    const length = Math.max(left.length, right.length)
    for (let index = 0; index < length; index++) {
      const l = left[index]
      const r = right[index]
      out.push(r === undefined ? (l as Json) : mergeValue(l, r))
    }
    return out
  }
  return right
}

function mergeObject(target: Record<string, Json>, source: { readonly [key: string]: Json }): void {
  for (const key in source) {
    const entry = source[key]
    if (entry !== undefined) target[key] = mergeValue(target[key], entry)
  }
}

/** Seconds since the phase began, at the 0.1 s resolution bot programs see. */
export function observationSeconds(ticks: number): number {
  return Math.round((ticks / TICKS_PER_SECOND) * 10) / 10
}

/** One poll's view of a device, built from the sensors it actually has. */
export function buildObservation(ctx: FarmContext, device: Device): Json {
  const phase = device.phase === "playing" ? "game" : device.phase
  const observation: Record<string, Json> = {
    phase,
    t: observationSeconds(device.phaseTicks),
  }

  if (hasFunction(ctx.state, "ocr")) {
    observation.score = device.score
    if (device.phase === "ad" && device.ad !== null) {
      const left = Math.max(0, (device.ad.durationTicks - device.ad.elapsedTicks) / TICKS_PER_SECOND)
      observation.ad = {
        left: observationSeconds(left * TICKS_PER_SECOND),
        closable: device.ad.elapsedTicks >= device.ad.durationTicks,
      }
    }
  }

  if (device.phase !== "playing" || device.game === null || device.state === null) return observation

  const channels = ctx.minigames[device.game].observe(device.state)
  const camera = hasCamera(ctx.state)
  if (camera !== null) {
    const settings = CAMERA_SETTINGS[camera]
    mergeObject(
      observation,
      quantize(channels.vision, settings.grid, settings.noise, device.rng, false) as {
        readonly [key: string]: Json
      },
    )
  }
  if (hasFunction(ctx.state, "imu")) mergeObject(observation, channels.motion)
  return observation
}
