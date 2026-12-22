import { defineBlocks, option, type Program } from "../blocks.ts"

type Critter = {
  readonly hole: number
  readonly kind: "gopher" | "golden" | "cat"
  readonly msLeft: number
}
type View = { readonly msLeft: number; readonly lag: number; readonly critters: readonly Critter[] }

export const blocks = defineBlocks<View>({
  conditions: {
    critter: {
      label: "a {kind} is up, pick {which}",
      tier: 0,
      picks: "critter",
      params: {
        kind: [
          option("any", "critter"),
          option("gopher", "gopher"),
          option("golden", "golden gopher"),
          option("notCat", "anything but the cat", 1),
        ],
        which: [
          option("first", "the first one"),
          option("soonest", "the one leaving soonest", 1),
          option("reachable", "one I'll reach in time", 2),
        ],
      },
      test(v, p) {
        let found = v.critters.filter((c) =>
          p["kind"] === "any"
            ? true
            : p["kind"] === "notCat"
              ? c.kind !== "cat"
              : c.kind === p["kind"],
        )
        if (p["which"] === "reachable") found = found.filter((c) => c.msLeft > v.lag)
        if (p["which"] !== "first") found = found.toSorted((a, b) => a.msLeft - b.msLeft)
        return found[0] ? { target: found[0] } : null
      },
    },
    empty: {
      label: "nothing is up",
      tier: 0,
      test: (v) => (v.critters.length === 0 ? {} : null),
    },
  },
  actions: {
    bonk: {
      label: "bonk it",
      tier: 0,
      needsTarget: true,
      run: (_v, _p, it) => ({ act: ["bonk", (it as Critter).hole] }),
    },
  },
})

const rule = (
  when: string,
  whenParams: Record<string, string>,
  act: string,
  actParams: Record<string, string> = {},
) => ({ when: { block: when, params: whenParams }, do: { block: act, params: actParams } })

/** Bonks whatever pops up first, the cat included, then dawdles. */
export const starterRules: Program = [
  rule("critter", { kind: "any", which: "first" }, "bonk"),
  rule("always", {}, "wait", { ms: "400" }),
]

export const solutionRules: Program = [
  rule("critter", { kind: "golden", which: "reachable" }, "bonk"),
  rule("critter", { kind: "gopher", which: "reachable" }, "bonk"),
  rule("always", {}, "wait", { ms: "16" }),
]
