import { STARTING_RULES } from "../games/blocks.ts"
import { isGameId } from "../games/registry.ts"
import { dollars, type Cents } from "../lib/money.ts"

export type UpgradeId =
  | "farmhand"
  | "reflex"
  | "slots"
  | "turbo"
  | "captcha"
  | "autocash"
  | "blocks"
  | "rules"
  | "hunter2"

export type Upgrade = {
  readonly id: UpgradeId
  readonly name: string
  readonly pitch: string
  /** Price of each level, in order. Its length is the max level. */
  readonly prices: readonly [Cents, ...Cents[]]
  readonly requires: readonly UpgradeId[]
  readonly section: "core" | "mods" | "vip"
}

export const UPGRADES: Record<UpgradeId, Upgrade> = {
  farmhand: {
    id: "farmhand",
    name: "FARMhand Lite v0.9b",
    pitch:
      "browser extension that plays BuxBonanza games 4 u while u do other stuff. 1 bot slot. sees the game, plays every game on buxbonanza, comes w/ starter rules for every game. 100% undetectable*",
    prices: [dollars(12.99)],
    requires: [],
    section: "core",
  },
  reflex: {
    id: "reflex",
    name: "Reflex Overclock",
    pitch:
      "cuts ur bots reaction lag on every move. each level is faster. lvl 3 is basically cheating (it is all cheating)",
    prices: [dollars(29.99), dollars(99.99), dollars(299.99)],
    requires: ["farmhand"],
    section: "mods",
  },
  slots: {
    id: "slots",
    name: "Extra Bot Slot",
    pitch: "run another bot at the same time. more bots = more bux. this is called scaling",
    prices: [dollars(39.99), dollars(119.99), dollars(299.99), dollars(599.99)],
    requires: ["farmhand"],
    section: "mods",
  },
  turbo: {
    id: "turbo",
    name: "TurboClock",
    pitch:
      "makes the games run faster when a bot is playing. 1.5x, 2.5x, 4x. buxbonanza servers cant tell the difference",
    prices: [dollars(79.99), dollars(249.99), dollars(599.99)],
    requires: ["farmhand"],
    section: "mods",
  },
  captcha: {
    id: "captcha",
    name: "CAPTCHA Crusher",
    pitch:
      "solves the 'are u human' checks automatically so ur bots never stop. powered by a guy named Dmitri",
    prices: [dollars(249.99)],
    requires: ["farmhand"],
    section: "mods",
  },
  autocash: {
    id: "autocash",
    name: "AutoCashout Daemon",
    pitch: "converts bux to $$$ every time it hits 1000. no more clicking cash out like a caveman",
    prices: [dollars(59.99)],
    requires: ["farmhand"],
    section: "mods",
  },
  blocks: {
    id: "blocks",
    name: "Block Pack",
    pitch:
      "smarter blocks 4 ur bot rules. every game gets new ones: pick the one leaving soonest, remember stuff, aim ahead of ur lag. pack 3 is what the pros use",
    prices: [dollars(24.99), dollars(79.99), dollars(199.99)],
    requires: ["farmhand"],
    section: "mods",
  },
  rules: {
    id: "rules",
    name: "Rule Slot",
    pitch:
      "one more rule per bot. more rules = smarter bot. we sell them one at a time so u keep coming back",
    prices: [dollars(14.99), dollars(39.99), dollars(99.99), dollars(199.99)],
    requires: ["farmhand"],
    section: "mods",
  },
  hunter2: {
    id: "hunter2",
    name: "The Password To The Internet",
    pitch:
      "the master password. the one they dont want u to have. log in as the admin of the entire internet. one (1) copy available.",
    prices: [dollars(1999.99)],
    requires: ["farmhand"],
    section: "vip",
  },
}

export const UPGRADE_IDS = Object.keys(UPGRADES) as UpgradeId[]

export const emptyUpgrades = (): Record<UpgradeId, number> =>
  Object.fromEntries(UPGRADE_IDS.map((id) => [id, 0])) as Record<UpgradeId, number>

export type PriceQuote =
  | { readonly kind: "available"; readonly price: Cents; readonly level: number }
  | { readonly kind: "maxed" }
  | { readonly kind: "locked"; readonly missing: readonly UpgradeId[] }

export function quote(id: UpgradeId, owned: Readonly<Record<UpgradeId, number>>): PriceQuote {
  const u = UPGRADES[id]
  const level = owned[id]
  const missing = u.requires.filter((r) => owned[r] === 0)
  if (missing.length > 0) return { kind: "locked", missing }
  const price = u.prices[level]
  if (price === undefined) return { kind: "maxed" }
  return { kind: "available", price, level: level + 1 }
}

/** Every number a bot's performance depends on, derived from owned upgrades. */
export type BotSpec = {
  /** Sim time between a bot deciding on an action and the action landing. */
  readonly actLagMs: number
  /** Sim time per real time. */
  readonly speed: number
  readonly slotCount: number
  /** Highest block tier the player's bots can use (Block Pack level). */
  readonly blockTier: number
  /** Rules per bot program. */
  readonly maxRules: number
}

const REFLEX_LAG = [450, 220, 110, 35] as const
const TURBO_SPEED = [1, 1.5, 2.5, 4] as const

export function botSpec(owned: Readonly<Record<UpgradeId, number>>): BotSpec {
  return {
    actLagMs: REFLEX_LAG[owned.reflex] ?? 35,
    speed: TURBO_SPEED[owned.turbo] ?? 4,
    slotCount: owned.farmhand > 0 ? 1 + owned.slots : 0,
    blockTier: owned.blocks,
    maxRules: STARTING_RULES + owned.rules,
  }
}

/** Every game in src/games is botable as soon as FARMhand is owned. */
export const canBotPlay = (game: string, owned: Readonly<Record<UpgradeId, number>>) =>
  owned.farmhand > 0 && isGameId(game)
