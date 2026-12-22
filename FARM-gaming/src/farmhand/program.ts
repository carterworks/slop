import type { GameBlocks, Program, Rule } from "../games/blocks.ts"

type Part = "when" | "do"

/** A new rule that does nothing clever: the player changes it from here. */
export const addRule = (p: Program): Program => [
  ...p,
  { when: { block: "always", params: {} }, do: { block: "wait", params: { ms: "50" } } },
]

export const removeRule = (p: Program, i: number): Program => p.filter((_, j) => j !== i)

export function moveRule(p: Program, from: number, to: number): Program {
  const rule = p[from]
  if (!rule) return p
  const rest = p.filter((_, j) => j !== from)
  const at = Math.max(0, Math.min(to, rest.length))
  return [...rest.slice(0, at), rule, ...rest.slice(at)]
}

const update = (p: Program, i: number, f: (r: Rule) => Rule): Program =>
  p.map((r, j) => (j === i ? f(r) : r))

/** Swap a rule's WHEN or DO block, giving each option the first choice within `tier`. */
export function setBlock<V, M>(
  blocks: GameBlocks<V, M>,
  p: Program,
  i: number,
  part: Part,
  block: string,
  tier: number,
): Program {
  const spec = part === "when" ? blocks.conditions[block] : blocks.actions[block]
  const params = Object.fromEntries(
    Object.entries(spec?.params ?? {}).map(([name, options]) => [
      name,
      (options.find((o) => o.tier <= tier) ?? options[0])?.value ?? "",
    ]),
  )
  return update(p, i, (r) => ({ ...r, [part]: { block, params } }))
}

export const setParam = (p: Program, i: number, part: Part, name: string, value: string): Program =>
  update(p, i, (r) => ({
    ...r,
    [part]: { ...r[part], params: { ...r[part].params, [name]: value } },
  }))
