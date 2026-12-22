import { Result } from "effect"
import { ECONOMY } from "../economy.ts"
import { gameById } from "../games/registry.ts"
import { bux } from "../lib/money.ts"
import type { Command } from "../world/commands.ts"
import { describeError } from "../world/errors.ts"
import type { WorldStore } from "../world/store.ts"
import type { Millis } from "../world/types.ts"
import { buildScenario, type ScenarioId } from "./scenarios.ts"

/**
 * Debug panel actions. Everything goes through real commands (or the real
 * save loader), so a debug-made state is one the game can actually reach.
 * Failures come back as text for the panel to show.
 */
export type DebugResult = Result.Result<string, string>

const run = (store: WorldStore, cmd: Command): DebugResult => {
  const r = store.dispatch(cmd)
  return Result.isFailure(r) ? Result.fail(describeError(r.failure)) : Result.succeed(cmd.type)
}

const MAX_STEPS = 5_000

/** Keeps the player's open tabs: only the game state changes. */
export function loadScenario(store: WorldStore, id: ScenarioId, now: Millis): DebugResult {
  const world = buildScenario(id, now)
  const loaded = store.load({ ...world, browser: store.getState().browser })
  return loaded.kind === "rejected" ? Result.fail(loaded.reason) : Result.succeed(`Loaded ${id}`)
}

/** Plays perfect Brain Cash Blitz games until the balance is up by `amount` Bux. */
export function addBux(store: WorldStore, amount: number): DebugResult {
  const balance = () => store.getState().profile?.bux?.balance
  const start = balance()
  if (start === undefined) return Result.fail("Join BuxBonanza first")
  for (let i = 0; i < MAX_STEPS && (balance() ?? 0) < start + amount; i++) {
    const r = run(store, {
      type: "recordGame",
      game: "math",
      score: gameById("math").parScore * 3,
      by: "human",
    })
    if (Result.isFailure(r)) return r
  }
  return Result.succeed(`+${(balance() ?? 0) - start} Bux`)
}

/** Earns Bux and cashes out until the bank is up by `dollars`. */
export function addCash(store: WorldStore, dollars: number): DebugResult {
  const bank = () => store.getState().profile?.bank.balance ?? 0
  const start = bank()
  if (!store.getState().profile?.bux?.bankLinked) return Result.fail("Join and link the bank first")
  for (let i = 0; i < 50 && bank() < start + dollars * 100; i++) {
    const needed = Math.ceil(
      ((start + dollars * 100 - bank()) / (1 - ECONOMY.cashoutFeePercent / 100)) * 1.02,
    )
    const r1 = addBux(store, Math.max(ECONOMY.minCashout, needed))
    if (Result.isFailure(r1)) return r1
    const r2 = run(store, { type: "cashOut", amount: bux(Number.MAX_SAFE_INTEGER) })
    if (Result.isFailure(r2)) return r2
  }
  return Result.succeed(`+$${((bank() - start) / 100).toFixed(2)}`)
}

/** Records bot games until BuxBonanza demands a CAPTCHA. */
export function forceCaptcha(store: WorldStore): DebugResult {
  const status = () => store.getState().profile?.bux?.captcha.status
  for (let i = 0; i <= ECONOMY.captchaEvery && status() === "clear"; i++) {
    const r = run(store, { type: "recordGame", game: "bonk", score: 50, by: "bot" })
    if (Result.isFailure(r)) return r
  }
  return status() === "required"
    ? Result.succeed("CAPTCHA required")
    : Result.fail("No CAPTCHA (CAPTCHA Crusher owned, or not a member)")
}

/** Skips the clock to just past the last scheduled mail, so all of it arrives now. */
export function deliverMailNow(store: WorldStore): DebugResult {
  const queue = store.getState().profile?.story.queue ?? []
  if (queue.length === 0) return Result.succeed("No mail waiting")
  const last = Math.max(...queue.map((m) => m.deliverAt))
  store.skipTime(last - store.now() + 1)
  return Result.succeed(`Delivered ${queue.length} mail`)
}

export function skipTime(store: WorldStore, ms: number): DebugResult {
  store.skipTime(ms)
  return Result.succeed(`Skipped ${Math.round(ms / 60_000)} min`)
}

export const exportSave = (store: WorldStore) => JSON.stringify(store.getState())

export function importSave(store: WorldStore, text: string): DebugResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return Result.fail("That isn't JSON")
  }
  const loaded = store.load(raw)
  return loaded.kind === "rejected" ? Result.fail(loaded.reason) : Result.succeed("Save loaded")
}
