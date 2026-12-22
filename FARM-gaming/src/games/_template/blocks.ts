// TEMPLATE: a game's FARMhand blocks. See src/games/AGENTS.md and src/games/blocks.ts.
import { defineBlocks, option, type Program } from "../blocks.ts"
import { BUTTONS } from "./model.ts"

type View = { readonly msLeft: number; readonly lag: number; readonly lit: number }

const BUTTON_OPTIONS = Array.from({ length: BUTTONS }, (_, i) =>
  option(String(i), `button ${i + 1}`),
)

export const blocks = defineBlocks<View>({
  conditions: {
    lit: {
      label: "a button is lit",
      tier: 0,
      picks: "button",
      test: (v) => ({ target: v.lit }),
    },
  },
  actions: {
    pressIt: {
      label: "press it",
      tier: 1,
      needsTarget: true,
      run: (_v, _p, it) => ({ act: ["press", it as number] }),
    },
    press: {
      label: "press {button}",
      tier: 0,
      params: { button: BUTTON_OPTIONS },
      run: (_v, p) => ({ act: ["press", Number(p["button"])] }),
    },
  },
})

const rule = (when: string, act: string, actParams: Record<string, string> = {}) => ({
  when: { block: when, params: {} },
  do: { block: act, params: actParams },
})

/** Presses button 1 no matter what's lit, slowly. */
export const starter: Program = [rule("always", "press", { button: "0" })]

export const solution: Program = [rule("lit", "pressIt"), rule("always", "wait", { ms: "16" })]
