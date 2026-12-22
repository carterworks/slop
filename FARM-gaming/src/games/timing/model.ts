import { next, type Seed } from "../../lib/rng.ts"
import { noArg, verb, type GameModel } from "../contract.ts"

export type Zone = { readonly start: number; readonly end: number }

export type Grade = "perfect" | "good" | "miss"

export type TimingState = {
  readonly seed: Seed
  readonly t: number
  readonly score: number
  readonly round: number
  readonly lives: number
  /** Needle position 0..1, bouncing back and forth. */
  readonly needle: number
  readonly direction: 1 | -1
  /** Needle travel per second, in track widths. */
  readonly speed: number
  readonly zone: Zone
  readonly lastStop: { readonly at: number; readonly needle: number; readonly grade: Grade } | null
}

export type TimingAction = { readonly stop: true }

const DURATION = 40_000

function newRound(seed: Seed, round: number): readonly [Zone, number, Seed] {
  const width = Math.max(0.05, 0.22 - round * 0.012)
  const [pos, s1] = next(seed)
  const [jitter, s2] = next(s1)
  const start = 0.05 + pos * (0.9 - width)
  const speed = 0.55 + round * 0.07 + jitter * 0.15
  return [{ start, end: start + width }, speed, s2]
}

export const gradeOf = (needle: number, zone: Zone): Grade => {
  if (needle < zone.start || needle > zone.end) return "miss"
  const center = (zone.start + zone.end) / 2
  const half = (zone.end - zone.start) / 2
  return Math.abs(needle - center) <= half * 0.3 ? "perfect" : "good"
}

export const timing: GameModel<TimingState, TimingAction> = {
  durationMs: DURATION,
  init(seed) {
    const [zone, speed, s] = newRound(seed, 0)
    return {
      seed: s,
      t: 0,
      score: 0,
      round: 0,
      lives: 3,
      needle: 0,
      direction: 1,
      speed,
      zone,
      lastStop: null,
    }
  },
  tick(state, dt) {
    let needle = state.needle + state.direction * state.speed * (dt / 1000)
    let direction = state.direction
    while (needle > 1 || needle < 0) {
      if (needle > 1) {
        needle = 2 - needle
        direction = -1
      } else {
        needle = -needle
        direction = 1
      }
    }
    return { ...state, t: state.t + dt, needle, direction }
  },
  act(state) {
    if (state.lastStop && state.t - state.lastStop.at < 250) return state
    const grade = gradeOf(state.needle, state.zone)
    const round = grade === "miss" ? state.round : state.round + 1
    const [zone, speed, seed] =
      grade === "miss"
        ? ([state.zone, state.speed, state.seed] as const)
        : newRound(state.seed, round)
    const points = grade === "perfect" ? 60 + round * 5 : grade === "good" ? 25 + round * 2 : 0
    return {
      ...state,
      seed,
      zone,
      speed,
      round,
      score: state.score + points,
      lives: state.lives - (grade === "miss" ? 1 : 0),
      lastStop: { at: state.t, needle: state.needle, grade },
    }
  },
  elapsed: (s) => s.t,
  score: (s) => s.score,
  finished: (s) => s.lives <= 0,
  view: (s) => ({
    lives: s.lives,
    round: s.round,
    needle: Number(s.needle.toFixed(4)),
    direction: s.direction,
    speed: Number(s.speed.toFixed(4)),
    zone: { start: Number(s.zone.start.toFixed(4)), end: Number(s.zone.end.toFixed(4)) },
  }),
  actions: {
    stop: verb(noArg, "Stop the needle where it is when your act lands."),
  },
}
