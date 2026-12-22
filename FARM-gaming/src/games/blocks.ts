/**
 * FARMhand bots are programmed with blocks: an ordered list of rules, each
 * "WHEN <condition> DO <action>". Every moment the bot runs the first rule
 * whose condition matches. Each game declares its own condition and action
 * blocks; the shared ones (always, time left, wait) live here. Blocks and the
 * options inside them have a tier, unlocked by b0tfarm's Block Packs.
 */

/** 0 is free; 1-3 need that Block Pack level. */
export type Tier = 0 | 1 | 2 | 3

export type Option = { readonly value: string; readonly label: string; readonly tier: Tier }
export const option = (value: string, label: string, tier: Tier = 0): Option => ({
  value,
  label,
  tier,
})

/** Every parameter is a pick from a list, so a phone shows its own picker. */
export type Params = Readonly<Record<string, string>>
type ParamSpecs = Readonly<Record<string, readonly Option[]>>

/** A condition matched. `target` is "it" for the action, when the condition picks something. */
export type Match = { readonly target?: unknown }

/** What the bot does next: a game action (verb and argument), or let time pass. */
export type Step =
  | { readonly act: readonly [verb: string, arg?: unknown] }
  | { readonly wait: number }

type Block = {
  /** Words with {param} holes, e.g. "a {kind} is up, pick {which}". */
  readonly label: string
  readonly tier: Tier
  readonly params?: ParamSpecs
}

export type Condition<V, M> = Block & {
  /** What "it" is when this matches (e.g. "critter"); absent for conditions that pick nothing. */
  readonly picks?: string
  test(view: V, params: Params, memory: M): Match | null
}

export type Action<V, M> = Block & {
  /** Uses "it", so the rule's condition must pick something. */
  readonly needsTarget?: boolean
  /** null when it can't do anything right now; the bot moves on to the next rule. */
  run(view: V, params: Params, target: unknown, memory: M): Step | null
}

export type GameBlocks<V, M = undefined> = {
  /** What a bot keeps between moments, for blocks that remember (e.g. cards it has seen). */
  readonly memory?: { init(): M; observe(view: V, memory: M): M }
  readonly conditions: Readonly<Record<string, Condition<V, M>>>
  readonly actions: Readonly<Record<string, Action<V, M>>>
}

export type BlockUse = { readonly block: string; readonly params: Params }
export type Rule = { readonly when: BlockUse; readonly do: BlockUse }
export type Program = readonly Rule[]

/** Fields every bot view has (see botView in contract.ts). */
type Shared = { readonly msLeft: number }

const SECONDS = [option("2", "2", 1), option("5", "5", 1), option("10", "10", 1)]
const MS = ["16", "30", "50", "100", "200", "400", "800"].map((ms) => option(ms, ms))

const SHARED_CONDITIONS: Readonly<Record<string, Condition<Shared, unknown>>> = {
  always: { label: "always", tier: 0, test: () => ({}) },
  timeLeft: {
    label: "less than {s} seconds are left",
    tier: 1,
    params: { s: SECONDS },
    test: (v, p) => (v.msLeft < Number(p["s"]) * 1000 ? {} : null),
  },
}

const SHARED_ACTIONS: Readonly<Record<string, Action<Shared, unknown>>> = {
  wait: {
    label: "wait {ms} ms",
    tier: 0,
    params: { ms: MS },
    run: (_v, p) => ({ wait: Number(p["ms"]) }),
  },
}

/** A game's blocks plus the shared ones, typed against its view. */
export function defineBlocks<V extends Shared, M = undefined>(
  blocks: GameBlocks<V, M>,
): GameBlocks<V, M> {
  return {
    ...blocks,
    conditions: { ...(SHARED_CONDITIONS as GameBlocks<V, M>["conditions"]), ...blocks.conditions },
    actions: { ...(SHARED_ACTIONS as GameBlocks<V, M>["actions"]), ...blocks.actions },
  }
}

/** Without a matching rule a bot doesn't freeze, it looks again a moment later. */
export const IDLE_MS = 50

/** Rule slots a fresh FARMhand has; b0tfarm sells more. */
export const STARTING_RULES = 3

export type Decision = { readonly step: Step; readonly rule: number | null }

/** The first rule that matches and can act, top to bottom. */
export function decide<V, M>(
  blocks: GameBlocks<V, M>,
  program: Program,
  view: V,
  memory: M,
): Decision {
  for (const [i, rule] of program.entries()) {
    const when = blocks.conditions[rule.when.block]
    const act = blocks.actions[rule.do.block]
    if (!when || !act) continue
    const match = when.test(view, rule.when.params, memory)
    if (!match) continue
    if (act.needsTarget && match.target === undefined) continue
    const step = act.run(view, rule.do.params, match.target, memory)
    if (step) return { step, rule: i }
  }
  return { step: { wait: IDLE_MS }, rule: null }
}

const PACK = (tier: Tier) => `Block Pack ${tier}`

/** Words for a block as used, with each param's chosen option filled in. */
export function describe(block: Block, params: Params): string {
  return block.label.replace(/\{(\w+)\}/g, (_, name: string) => {
    const options = block.params?.[name] ?? []
    return options.find((o) => o.value === params[name])?.label ?? "?"
  })
}

/**
 * Why a program can't run as written, one line per problem; empty when it's fine.
 * `tier` is the player's Block Pack level and `maxRules` their rule slots.
 */
export function checkProgram<V, M>(
  blocks: GameBlocks<V, M>,
  program: Program,
  limits: { readonly tier: number; readonly maxRules: number },
): string[] {
  const problems: string[] = []
  if (program.length > limits.maxRules) {
    const slots = limits.maxRules === 1 ? "1 rule slot" : `${limits.maxRules} rule slots`
    problems.push(`${program.length} rules, but you have ${slots}`)
  }
  for (const [i, rule] of program.entries()) {
    const n = `rule ${i + 1}`
    const when = blocks.conditions[rule.when.block]
    const act = blocks.actions[rule.do.block]
    if (!when) problems.push(`${n}: unknown WHEN block "${rule.when.block}"`)
    if (!act) problems.push(`${n}: unknown DO block "${rule.do.block}"`)
    if (!when || !act) continue
    for (const [block, use] of [
      [when, rule.when],
      [act, rule.do],
    ] as const) {
      if (block.tier > limits.tier) {
        problems.push(`${n}: "${describe(block, use.params)}" needs ${PACK(block.tier)}`)
        continue
      }
      for (const [name, options] of Object.entries(block.params ?? {})) {
        const chosen = options.find((o) => o.value === use.params[name])
        if (!chosen) problems.push(`${n}: pick a ${name} for "${block.label}"`)
        else if (chosen.tier > limits.tier)
          problems.push(`${n}: "${chosen.label}" needs ${PACK(chosen.tier)}`)
      }
    }
    if (act.needsTarget && !when.picks) {
      problems.push(`${n}: "${describe(act, rule.do.params)}" needs a WHEN that picks something`)
    }
  }
  return problems
}

/** A program as plain text, one numbered rule per line, for docs and forum posts. */
export function programText<V, M>(blocks: GameBlocks<V, M>, program: Program): string {
  return program
    .map((r, i) => {
      const when = blocks.conditions[r.when.block]
      const act = blocks.actions[r.do.block]
      const w = when ? describe(when, r.when.params) : r.when.block
      const d = act ? describe(act, r.do.params) : r.do.block
      return `${i + 1}. WHEN ${w} DO ${d}`
    })
    .join("\n")
}
