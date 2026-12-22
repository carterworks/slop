import { int, next, type Seed } from "../../lib/rng.ts"
import { range, verb, type GameModel } from "../contract.ts"

export type Critter = "gopher" | "golden" | "cat"

export type Occupant = {
  readonly id: number
  readonly kind: Critter
  readonly bornAt: number
  readonly leavesAt: number
}

export type BonkResult = "hit" | "golden" | "cat" | "whiff"

export type BonkState = {
  readonly seed: Seed
  readonly t: number
  readonly score: number
  readonly combo: number
  readonly nextId: number
  readonly nextSpawnAt: number
  readonly holes: readonly (Occupant | null)[]
  readonly lastBonk: {
    readonly hole: number
    readonly at: number
    readonly result: BonkResult
  } | null
  readonly bonked: number
  readonly escaped: number
}

export type BonkAction = { readonly bonk: number }

export const HOLES = 9
const DURATION = 30_000

// A whiff costs nothing but breaks the combo, so mashing is legal but never optimal.
const POINTS: Record<BonkResult, number> = { hit: 10, golden: 50, cat: -25, whiff: 0 }

const progress = (t: number) => Math.min(1, t / DURATION)
const spawnGap = (t: number) => 820 - 470 * progress(t)
const stayFor = (t: number) => 1350 - 620 * progress(t)

function spawn(state: BonkState): BonkState {
  const empty = state.holes.flatMap((h, i) => (h === null ? [i] : []))
  let seed = state.seed
  const [gapJitter, s1] = next(seed)
  seed = s1
  const nextSpawnAt = state.t + spawnGap(state.t) * (0.7 + gapJitter * 0.6)
  if (empty.length === 0) return { ...state, seed, nextSpawnAt }
  const [slot, s2] = int(seed, 0, empty.length)
  const [roll, s3] = next(s2)
  seed = s3
  const kind: Critter = roll < 0.08 ? "golden" : roll < 0.24 ? "cat" : "gopher"
  const stay = kind === "golden" ? stayFor(state.t) * 0.55 : stayFor(state.t)
  const hole = empty[slot] ?? 0
  const holes = state.holes.map((h, i) =>
    i === hole ? { id: state.nextId, kind, bornAt: state.t, leavesAt: state.t + stay } : h,
  )
  return { ...state, seed, holes, nextSpawnAt, nextId: state.nextId + 1 }
}

export const bonk: GameModel<BonkState, BonkAction> = {
  durationMs: DURATION,
  init: (seed) => ({
    seed,
    t: 0,
    score: 0,
    combo: 0,
    nextId: 1,
    nextSpawnAt: 400,
    holes: Array.from({ length: HOLES }, () => null),
    lastBonk: null,
    bonked: 0,
    escaped: 0,
  }),
  tick(state, dt) {
    const t = state.t + dt
    let escaped = 0
    const holes = state.holes.map((h) => {
      if (h && h.leavesAt <= t) {
        if (h.kind !== "cat") escaped++
        return null
      }
      return h
    })
    let s: BonkState = {
      ...state,
      t,
      holes,
      escaped: state.escaped + escaped,
      combo: escaped > 0 ? 0 : state.combo,
    }
    while (s.nextSpawnAt <= t) s = spawn(s)
    return s
  },
  act(state, { bonk: hole }) {
    const target = state.holes[hole] ?? null
    const result: BonkResult =
      target === null ? "whiff" : target.kind === "gopher" ? "hit" : target.kind
    const combo = result === "hit" || result === "golden" ? state.combo + 1 : 0
    const bonus = result === "hit" || result === "golden" ? Math.min(combo, 10) * 2 : 0
    return {
      ...state,
      holes: state.holes.map((h, i) => (i === hole ? null : h)),
      score: Math.max(0, state.score + POINTS[result] + bonus),
      combo,
      bonked: state.bonked + (result === "hit" || result === "golden" ? 1 : 0),
      lastBonk: { hole, at: state.t, result },
    }
  },
  elapsed: (s) => s.t,
  score: (s) => s.score,
  finished: () => false,
  view: (s) => ({
    combo: s.combo,
    critters: s.holes.flatMap((h, hole) =>
      h ? [{ hole, kind: h.kind, msLeft: Math.max(0, Math.round(h.leavesAt - s.t)) }] : [],
    ),
  }),
  actions: {
    bonk: verb(
      range("hole", 0, HOLES - 1),
      "Bonk that hole. Holes go left to right, top to bottom.",
    ),
  },
}
