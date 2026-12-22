import { int, next, shuffle, type Seed } from "../../lib/rng.ts"
import { range, verb, type GameModel } from "../contract.ts"

export type Op = "+" | "-" | "x"

export type Problem = {
  readonly a: number
  readonly b: number
  readonly op: Op
  readonly choices: readonly [number, number, number, number]
  readonly shownAt: number
}

export type MathState = {
  readonly seed: Seed
  readonly t: number
  readonly score: number
  readonly streak: number
  readonly solved: number
  readonly wrong: number
  readonly problem: Problem
  readonly lastAnswer: { readonly correct: boolean; readonly at: number } | null
}

export type MathAction = { readonly pick: number }

const DURATION = 45_000
/** Pause before the next question can be answered; caps how fast even a perfect bot can farm. */
export const NEXT_QUESTION_MS = 350

export const answerOf = (p: Pick<Problem, "a" | "b" | "op">) =>
  p.op === "+" ? p.a + p.b : p.op === "-" ? p.a - p.b : p.a * p.b

function makeProblem(seed: Seed, level: number, shownAt: number): readonly [Problem, Seed] {
  let s = seed
  const [opRoll, s1] = next(s)
  s = s1
  const op: Op =
    level < 3 ? (opRoll < 0.6 ? "+" : "-") : opRoll < 0.35 ? "+" : opRoll < 0.6 ? "-" : "x"
  const cap = op === "x" ? 4 + Math.min(level, 8) : 10 + level * 6
  const [a0, s2] = int(s, 1, cap)
  const [b0, s3] = int(s2, 1, cap)
  s = s3
  const [a, b] = op === "-" && b0 > a0 ? [b0, a0] : [a0, b0]
  const answer = answerOf({ a, b, op })
  const wrong = new Set<number>()
  while (wrong.size < 3) {
    const [delta, s4] = int(s, 1, 6)
    const [sign, s5] = next(s4)
    s = s5
    const candidate = answer + (sign < 0.5 ? -delta : delta) * (op === "x" && sign > 0.8 ? a : 1)
    if (candidate !== answer && candidate >= 0) wrong.add(candidate)
  }
  const [mixed, s6] = shuffle(s, [answer, ...wrong])
  const choices = mixed as unknown as Problem["choices"]
  return [{ a, b, op, choices, shownAt }, s6]
}

export const math: GameModel<MathState, MathAction> = {
  durationMs: DURATION,
  init(seed) {
    const [problem, s] = makeProblem(seed, 0, 0)
    return { seed: s, t: 0, score: 0, streak: 0, solved: 0, wrong: 0, problem, lastAnswer: null }
  },
  tick: (s, dt) => ({ ...s, t: s.t + dt }),
  act(state, { pick }) {
    if (state.t < state.problem.shownAt) return state
    const chosen = state.problem.choices[pick]
    const correct = chosen === answerOf(state.problem)
    const thinking = state.t - state.problem.shownAt
    const speedBonus = correct ? Math.max(0, Math.round((3000 - thinking) / 100)) : 0
    const streak = correct ? state.streak + 1 : 0
    const solved = state.solved + (correct ? 1 : 0)
    const [problem, seed] = makeProblem(
      state.seed,
      Math.floor(solved / 3),
      state.t + NEXT_QUESTION_MS,
    )
    return {
      ...state,
      seed,
      problem,
      streak,
      solved,
      wrong: state.wrong + (correct ? 0 : 1),
      score: Math.max(0, state.score + (correct ? 20 + speedBonus + Math.min(streak, 5) * 2 : -25)),
      lastAnswer: { correct, at: state.t },
    }
  },
  elapsed: (s) => s.t,
  score: (s) => s.score,
  finished: (s) => s.wrong >= 5,
  view: (s) => ({
    streak: s.streak,
    strikesLeft: 5 - s.wrong,
    msToNext: Math.max(0, Math.round(s.problem.shownAt - s.t)),
    question: { a: s.problem.a, b: s.problem.b, op: s.problem.op },
    choices: [...s.problem.choices],
  }),
  actions: {
    pick: verb(range("choice", 0, 3), "Answer with view.choices[choice]."),
  },
}
