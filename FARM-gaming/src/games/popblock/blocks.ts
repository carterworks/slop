import { defineBlocks, option, type Program } from "../blocks.ts"
import type { Kind } from "./model.ts"

type Popup = { readonly id: number; readonly kind: Kind; readonly msLeft: number }
type View = { readonly msLeft: number; readonly lag: number; readonly popups: readonly Popup[] }

export const blocks = defineBlocks<View>({
  conditions: {
    popup: {
      label: "a {kind} is up, pick {which}",
      tier: 0,
      picks: "pop-up",
      params: {
        kind: [
          option("any", "pop-up"),
          option("ad", "ad"),
          option("bonus", "bonus window"),
          option("fake", "virus alert"),
        ],
        which: [
          option("oldest", "the oldest"),
          option("soonest", "the one leaving soonest", 1),
          option("reachable", "one I'll reach in time", 2),
        ],
      },
      test(v, p) {
        let found = v.popups.filter((w) => p["kind"] === "any" || w.kind === p["kind"])
        if (p["which"] === "reachable") found = found.filter((w) => w.msLeft > v.lag)
        if (p["which"] !== "oldest") found = found.toSorted((a, b) => a.msLeft - b.msLeft)
        return found[0] ? { target: found[0] } : null
      },
    },
    clear: {
      label: "no pop-ups are up",
      tier: 0,
      test: (v) => (v.popups.length === 0 ? {} : null),
    },
  },
  actions: {
    close: {
      label: "close it",
      tier: 0,
      needsTarget: true,
      run: (_v, _p, it) => ({ act: ["close", (it as Popup).id] }),
    },
    click: {
      label: "click it",
      tier: 0,
      needsTarget: true,
      run: (_v, _p, it) => ({ act: ["click", (it as Popup).id] }),
    },
    handle: {
      label: "hit the right button on it",
      tier: 1,
      needsTarget: true,
      run: (_v, _p, it) => {
        const w = it as Popup
        return { act: [w.kind === "ad" ? "close" : "click", w.id] }
      },
    },
  },
})

const rule = (
  when: string,
  whenParams: Record<string, string>,
  act: string,
  actParams: Record<string, string> = {},
) => ({ when: { block: when, params: whenParams }, do: { block: act, params: actParams } })

/** Closes the oldest window whatever it is, fakes and bonuses included, then dawdles. */
export const starterRules: Program = [
  rule("popup", { kind: "any", which: "oldest" }, "close"),
  rule("always", {}, "wait", { ms: "400" }),
]

export const solutionRules: Program = [
  rule("popup", { kind: "bonus", which: "reachable" }, "click"),
  rule("popup", { kind: "any", which: "reachable" }, "handle"),
  rule("always", {}, "wait", { ms: "16" }),
]
