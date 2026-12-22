import type { DeviceId, Game, Json } from "../../src/api.ts"
import { minigames } from "../../src/games/index.ts"
import { policies } from "./policies.ts"

const isObject = (value: unknown): value is { readonly [key: string]: unknown } =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** The farm deep-merges vision and motion; a human sees the same channels. */
export function mergeChannels(vision: Json, motion: Json): { readonly [key: string]: unknown } {
  const merge = (left: unknown, right: unknown): unknown => {
    if (isObject(left) && isObject(right)) {
      const out: Record<string, unknown> = { ...left }
      for (const key of Object.keys(right)) out[key] = merge(left[key], right[key])
      return out
    }
    if (Array.isArray(left) && Array.isArray(right)) {
      const out: unknown[] = []
      for (let index = 0; index < Math.max(left.length, right.length); index++) {
        out.push(merge(left[index], right[index]))
      }
      return out
    }
    return right === undefined ? left : right
  }
  return (merge(vision, motion) ?? {}) as { readonly [key: string]: unknown }
}

/**
 * Plays the personal tab by hand, tick by tick, with the reference policy for whatever
 * game it is showing. Ads are closed through `input`, exactly as a person would.
 */
export async function playManual(game: Game, deviceId: DeviceId, ticks: number): Promise<void> {
  const held = new Set<string>()
  for (let tick = 0; tick < ticks; tick++) {
    const screen = game.screen(deviceId)
    if (screen?.phase === "game") {
      const channels = minigames[screen.game].observe(screen.state)
      const want = new Set(policies[screen.game](mergeChannels(channels.vision, channels.motion)))
      for (const button of held) {
        if (!want.has(button)) {
          game.dispatch({ type: "input", deviceId, button, down: false })
          held.delete(button)
        }
      }
      for (const button of want) {
        if (!held.has(button)) {
          game.dispatch({ type: "input", deviceId, button, down: true })
          held.add(button)
        }
      }
    } else {
      for (const button of held) game.dispatch({ type: "input", deviceId, button, down: false })
      held.clear()
      if (screen?.phase === "ad" && screen.ad?.closable === true) {
        game.dispatch({ type: "input", deviceId, button: "closeAd", down: true })
      }
    }
    await game.advance(1)
  }
}

/** Plays until `done` or the tick budget runs out; returns the ticks spent. */
export async function playUntil(
  game: Game,
  deviceId: DeviceId,
  done: () => boolean,
  maxTicks: number,
  chunk = 30,
): Promise<number> {
  let spent = 0
  while (spent < maxTicks && !done()) {
    const step = Math.min(chunk, maxTicks - spent)
    await playManual(game, deviceId, step)
    spent += step
  }
  return spent
}
