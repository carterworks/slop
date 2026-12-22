import { Result } from "effect"
import { ECONOMY } from "../economy.ts"
import { UPGRADES } from "../farm/catalog.ts"
import { gameById } from "../games/registry.ts"
import { bux } from "../lib/money.ts"
import type { Command } from "../world/commands.ts"
import { describeError } from "../world/errors.ts"
import { createWorldStore, memoryPersistence, type WorldStore } from "../world/store.ts"
import type { Millis, World } from "../world/types.ts"

type Run = (cmd: Command) => void

export type Scenario = {
  readonly id: string
  readonly label: string
  readonly description: string
  readonly build: (run: Run, store: WorldStore) => void
  /** null when `world` is in the promised state, else what's wrong. The scenario test runs it. */
  readonly check: (world: World) => string | null
}

const steps = {
  signUp(run: Run) {
    run({ type: "signUp", username: "tester", displayName: "Tess", password: "hunter22" })
  },
  join(run: Run) {
    run({ type: "joinBux" })
    run({ type: "linkBank" })
  },
  /** Perfect human games until the Bux balance reaches `target`. */
  bux(run: Run, store: WorldStore, target: number) {
    while ((store.getState().profile?.bux?.balance ?? 0) < target) {
      run({ type: "recordGame", game: "math", score: gameById("math").parScore * 3, by: "human" })
    }
  },
  /** Earns and cashes out until the bank holds `cents`. */
  bank(run: Run, store: WorldStore, cents: number) {
    while ((store.getState().profile?.bank.balance ?? 0) < cents) {
      steps.bux(run, store, 120_000)
      run({ type: "cashOut", amount: bux(Number.MAX_SAFE_INTEGER) })
    }
  },
  farm(run: Run, store: WorldStore) {
    steps.bank(run, store, UPGRADES.farmhand.prices[0])
    run({ type: "buyUpgrade", upgrade: "farmhand" })
    run({ type: "installFarm" })
  },
}

const profileOf = (w: World) => w.profile

/**
 * Game states the debug panel (and scripts/shoot.ts) can jump to. Each one is
 * played through the real reducer, so it's always a state the game can reach.
 */
export const SCENARIOS = [
  {
    id: "fresh",
    label: "Brand new player",
    description: "No account. The Wayfarer start page.",
    build: () => {},
    check: (w) => (w.profile === null ? null : "has a profile"),
  },
  {
    id: "signed",
    label: "Omnivore account",
    description: "Signed up; the spam that leads to BuxBonanza is on its way.",
    build: (run) => steps.signUp(run),
    check: (w) => (profileOf(w) && !profileOf(w)?.bux ? null : "should have an account only"),
  },
  {
    id: "member",
    label: "BuxBonanza member",
    description: "Joined with the 250 Bux bonus, bank linked.",
    build: (run) => {
      steps.signUp(run)
      steps.join(run)
    },
    check: (w) => (profileOf(w)?.bux?.bankLinked ? null : "should be a member with a bank"),
  },
  {
    id: "cashout",
    label: "Ready to cash out",
    description: "Enough Bux for the first cash-out, never cashed out.",
    build: (run, store) => {
      steps.signUp(run)
      steps.join(run)
      steps.bux(run, store, ECONOMY.minCashout * 2)
    },
    check: (w) => {
      const m = profileOf(w)?.bux
      return m && m.balance >= ECONOMY.minCashout && m.cashouts === 0 ? null : "can't cash out"
    },
  },
  {
    id: "rich",
    label: "Can afford FARMhand",
    description: "Cashed out enough to buy FARMhand on b0tfarm.tk; not bought yet.",
    build: (run, store) => {
      steps.signUp(run)
      steps.join(run)
      steps.bank(run, store, UPGRADES.farmhand.prices[0] + 500)
    },
    check: (w) => {
      const p = profileOf(w)
      return p && !p.farm && p.bank.balance >= UPGRADES.farmhand.prices[0] ? null : "can't buy"
    },
  },
  {
    id: "farmer",
    label: "FARMhand installed",
    description: "FARMhand bought and installed, no bots running.",
    build: (run, store) => {
      steps.signUp(run)
      steps.join(run)
      steps.farm(run, store)
    },
    check: (w) => (profileOf(w)?.farm?.installed ? null : "FARMhand not installed"),
  },
  {
    id: "farming",
    label: "Bot farming",
    description: "A Bonk-a-Gopher bot running the starter script.",
    build: (run, store) => {
      steps.signUp(run)
      steps.join(run)
      steps.farm(run, store)
      run({ type: "setSlot", index: 0, game: "bonk", enabled: true })
    },
    check: (w) => (profileOf(w)?.farm?.slots[0]?.enabled ? null : "no bot running"),
  },
  {
    id: "captcha",
    label: "Stuck on a CAPTCHA",
    description: "Bots stopped until a human verifies on BuxBonanza.",
    build: (run, store) => {
      steps.signUp(run)
      steps.join(run)
      steps.farm(run, store)
      while (store.getState().profile?.bux?.captcha.status !== "required") {
        run({ type: "recordGame", game: "bonk", score: 50, by: "bot" })
      }
    },
    check: (w) => (profileOf(w)?.bux?.captcha.status === "required" ? null : "no CAPTCHA required"),
  },
  {
    id: "vip",
    label: "Can buy the Password",
    description: "VIP invite received and enough money for The Password To The Internet.",
    build: (run, store) => {
      steps.signUp(run)
      steps.join(run)
      steps.farm(run, store)
      steps.bank(run, store, UPGRADES.hunter2.prices[0] + 10_000)
    },
    check: (w) => {
      const p = profileOf(w)
      if (!p?.story.flags.vipInvited) return "not invited to VIP"
      return p.bank.balance >= UPGRADES.hunter2.prices[0] ? null : "can't afford the Password"
    },
  },
  {
    id: "won",
    label: "Won the game",
    description: "Owns The Password To The Internet; admin switches unlocked.",
    build: (run, store) => {
      steps.signUp(run)
      steps.join(run)
      steps.farm(run, store)
      steps.bank(run, store, UPGRADES.hunter2.prices[0] + 10_000)
      run({ type: "buyUpgrade", upgrade: "hunter2" })
    },
    check: (w) => (profileOf(w)?.wonAt ? null : "hasn't won"),
  },
] as const satisfies readonly Scenario[]

export type ScenarioId = (typeof SCENARIOS)[number]["id"]

export const isScenarioId = (id: string): id is ScenarioId => SCENARIOS.some((s) => s.id === id)

const STEP_MS = 5_000

function play(scenario: Scenario, start: Millis): { world: World; end: Millis } {
  let t = start
  const store = createWorldStore({ persistence: memoryPersistence(), now: () => t, saveDelayMs: 0 })
  scenario.build((cmd) => {
    t += STEP_MS
    const r = store.dispatch(cmd)
    if (Result.isFailure(r)) {
      throw new Error(`scenario ${scenario.id}: ${cmd.type} failed: ${describeError(r.failure)}`)
    }
  }, store)
  return { world: store.getState(), end: t }
}

/**
 * The scenario's world, with its last command at `now`: mail it scheduled
 * arrives on its normal timer after loading, exactly as in real play.
 */
export function buildScenario(id: ScenarioId, now: Millis): World {
  const scenario: Scenario | undefined = SCENARIOS.find((s) => s.id === id)
  if (!scenario) throw new Error(`unknown scenario ${id}`)
  const dry = play(scenario, 0)
  return play(scenario, now - dry.end).world
}
