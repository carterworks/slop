import type { BotSpec } from "../farm/catalog.ts"
import { decide, type Program } from "../games/blocks.ts"
import { advance, botView, isOver, parseAction, timeLeft, type Json } from "../games/contract.ts"
import { gameById, type GameId } from "../games/registry.ts"
import type { Seed } from "../lib/rng.ts"

export type BotGameResult =
  | { readonly kind: "finished"; readonly score: number; readonly actions: number }
  | {
      readonly kind: "failed"
      readonly score: number
      readonly error: { readonly kind: string; readonly message: string }
    }

export type BotFrame = { readonly score: number; readonly timeLeft: number; readonly view: Json }

export type BotHooks = {
  /** Real-time pause. Tests pass an instant one. */
  readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>
  readonly onLog?: (line: string) => void
  readonly onFrame?: (frame: BotFrame) => void
  readonly signal?: AbortSignal
}

export type BotGameOptions = {
  readonly game: GameId
  readonly program: Program
  readonly spec: Pick<BotSpec, "actLagMs" | "speed">
  readonly seed: Seed
}

const MIN_WAIT_MS = 16

/**
 * Plays one game with a player's rules. Each moment the first matching rule
 * runs; an action lands after the bot's Reflex lag and a wait lets time pass,
 * so game time moves the way it would for a human, a bot can't act faster
 * than its Reflex level allows, and nothing a player builds can hang.
 */
export async function playBotGame(
  options: BotGameOptions,
  hooks: BotHooks,
): Promise<BotGameResult> {
  const { model, bot } = gameById(options.game)
  const { blocks } = bot
  const lag = options.spec.actLagMs
  let state = model.init(options.seed)
  let memory = blocks.memory?.init()
  let actions = 0
  const fired = options.program.map(() => 0)
  const signal = hooks.signal ?? new AbortController().signal

  const pass = async (ms: number) => {
    const dt = Math.min(Math.max(0, ms), timeLeft(model, state))
    state = advance(model, state, dt)
    hooks.onFrame?.({
      score: model.score(state),
      timeLeft: timeLeft(model, state),
      view: botView(model, state, lag),
    })
    if (dt > 0) await hooks.sleep(dt / options.spec.speed, signal)
  }

  try {
    while (!isOver(model, state)) {
      const view = botView(model, state, lag)
      if (blocks.memory) memory = blocks.memory.observe(view, memory)
      const { step, rule } = decide(blocks, options.program, view, memory)
      if (rule !== null) fired[rule] = (fired[rule] ?? 0) + 1
      if ("wait" in step) {
        // oxlint-disable-next-line no-await-in-loop -- game time is sequential: each step lands before the next
        await pass(Math.max(MIN_WAIT_MS, step.wait))
        continue
      }
      const parsed = parseAction(model, step.act[0], step.act[1])
      // A game's own blocks produced a bad action: its bug, not the player's.
      if (!parsed.ok) throw new Error(`${options.game} blocks: ${parsed.message}`)
      // oxlint-disable-next-line no-await-in-loop -- the action lands one lag later, before the next look
      await pass(lag)
      if (!isOver(model, state)) {
        state = model.act(state, parsed.action)
        actions++
      }
    }
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") {
      const error = { kind: "Aborted", message: "Stopped." }
      return { kind: "failed", score: model.score(state), error }
    }
    throw e
  }
  hooks.onLog?.(fired.map((n, i) => `rule ${i + 1} x${n}`).join(", ") || "no rules")
  return { kind: "finished", score: model.score(state), actions }
}

export const instantSleep = async () => {}

export const realSleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(new DOMException("aborted", "AbortError"))
    const t = setTimeout(resolve, ms)
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(t)
        reject(new DOMException("aborted", "AbortError"))
      },
      { once: true },
    )
  })
