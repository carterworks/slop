import { defineBlocks, option, type Program } from "../blocks.ts"
import { answerOf, type Op } from "./model.ts"

type Question = { readonly a: number; readonly b: number; readonly op: Op }
export type View = {
  readonly msLeft: number
  readonly lag: number
  readonly strikesLeft: number
  readonly msToNext: number
  readonly question: Question
  readonly choices: readonly number[]
}

const HOW: Readonly<Record<string, (q: Question) => number>> = {
  add: (q) => q.a + q.b,
  subtract: (q) => q.a - q.b,
  multiply: (q) => q.a * q.b,
  work: answerOf,
}

const GUESS: Readonly<Record<string, (choices: readonly number[]) => number>> = {
  first: () => 0,
  smallest: (cs) => cs.indexOf(Math.min(...cs)),
  biggest: (cs) => cs.indexOf(Math.max(...cs)),
}

export const blocks = defineBlocks<View>({
  conditions: {
    question: {
      label: "a {op} question is up",
      tier: 0,
      picks: "question",
      params: {
        op: [
          option("any", "math"),
          option("+", "plus"),
          option("-", "minus"),
          option("x", "times"),
        ],
      },
      // Answers sent during the pause between questions are ignored, so a question
      // only counts as up once an answer sent now would land after the pause.
      test: (v, p) =>
        v.msToNext <= v.lag && (p["op"] === "any" || v.question.op === p["op"])
          ? { target: v }
          : null,
    },
    lastStrike: {
      label: "one more wrong and I'm out",
      tier: 1,
      test: (v) => (v.strikesLeft <= 1 ? {} : null),
    },
  },
  actions: {
    answer: {
      label: "answer it by {how}",
      tier: 0,
      needsTarget: true,
      params: {
        how: [
          option("add", "adding"),
          option("subtract", "subtracting"),
          option("multiply", "multiplying"),
          option("work", "working it out", 1),
        ],
      },
      run(_v, p, it) {
        const { question, choices } = it as View
        const pick = choices.indexOf(HOW[p["how"] ?? ""]?.(question) ?? Number.NaN)
        return pick >= 0 ? { act: ["pick", pick] } : null
      },
    },
    guess: {
      label: "guess {which}",
      tier: 0,
      needsTarget: true,
      params: {
        which: [
          option("first", "the first one"),
          option("smallest", "the smallest one"),
          option("biggest", "the biggest one"),
        ],
      },
      run(_v, p, it) {
        const pick = GUESS[p["which"] ?? ""]?.((it as View).choices) ?? -1
        return pick >= 0 ? { act: ["pick", pick] } : null
      },
    },
    waitNext: {
      label: "wait for the next question",
      tier: 2,
      run: (v) => (v.msToNext > v.lag ? { wait: v.msToNext - v.lag } : null),
    },
  },
})

const rule = (
  when: string,
  whenParams: Record<string, string>,
  act: string,
  actParams: Record<string, string> = {},
) => ({ when: { block: when, params: whenParams }, do: { block: act, params: actParams } })

/** Can only add, so every minus or times question is a guess, and it dawdles between questions. */
export const starterRules: Program = [
  rule("question", { op: "any" }, "answer", { how: "add" }),
  rule("question", { op: "any" }, "guess", { which: "first" }),
  rule("always", {}, "wait", { ms: "800" }),
]

export const solutionRules: Program = [
  rule("question", { op: "any" }, "answer", { how: "work" }),
  rule("always", {}, "waitNext"),
]
