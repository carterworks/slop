import { int, next, type Seed } from "../../lib/rng.ts"
import { ref, verb, type GameModel } from "../contract.ts"

/**
 * Pop-Up Panic: pop-up windows fill a 3x3 desktop. Ads want their [x], gold
 * bonus windows want a click, fake virus alerts want their Cancel button (their
 * [x] is a trap). Any ad or alert left alone pops into two more ads, and a
 * pop-up with nowhere to go costs a stick of RAM. Three gone and the PC crashes.
 */
export type Kind = "ad" | "bonus" | "fake"
export type Corner = "tl" | "tr" | "bl" | "br"

export type Popup = {
  readonly id: number
  readonly kind: Kind
  readonly slot: number
  readonly corner: Corner
  /** Which art and title this window uses, an index into TITLES[kind]. */
  readonly variant: number
  /** Where it sits inside its slot, 0..1 each, so the desktop looks messy. */
  readonly dx: number
  readonly dy: number
  readonly bornAt: number
  readonly expiresAt: number
}

export type FxKind = "closed" | "bonus" | "cancel" | "lost" | "popped" | "oops" | "ram"

export type Fx = {
  readonly id: number
  readonly at: number
  readonly slot: number
  readonly kind: FxKind
  readonly points: number
}

export type PopState = {
  readonly seed: Seed
  readonly t: number
  readonly score: number
  readonly streak: number
  readonly lives: number
  readonly nextId: number
  readonly nextSpawnAt: number
  readonly popups: readonly Popup[]
  readonly fx: readonly Fx[]
  readonly blocked: number
  readonly hurtAt: number | null
}

export type PopAction = { readonly close: number } | { readonly click: number }

export const SLOTS = 9
export const COLUMNS = 3
export const LIVES = 3
const DURATION = 40_000
const FX_KEEP = 12
// One overflow usually brings friends; one stick of RAM per burst is fair.
const HURT_GRACE_MS = 1_500

export const TITLES: Record<Kind, readonly [string, ...string[]]> = {
  ad: ["FREE Smileys!!", "U WON an iPod", "Cheap Ink!!!", "Hot Ringtones", "Lose 30 lbs"],
  bonus: ["BONUS BUX!", "Gold Coupon", "Jackpot!!"],
  fake: ["Security Alert", "VIRUS FOUND", "System Error"],
}

const BASE: Record<"ad" | "bonus" | "fake", number> = { ad: 10, bonus: 50, fake: 20 }

export const multiplier = (streak: number) => Math.min(4, 1 + Math.floor(streak / 4))

const progress = (t: number) => Math.min(1, t / DURATION)
const spawnGap = (t: number) => 1050 - 480 * progress(t)
const lifetime = (kind: Kind, t: number, roll: number) =>
  kind === "bonus" ? 1600 + roll * 700 : 2900 + roll * 1500 - 800 * progress(t)

const CORNERS: readonly [Corner, ...Corner[]] = ["tl", "tr", "bl", "br"]

function addFx(s: PopState, slot: number, kind: FxKind, points: number): PopState {
  const fx = [...s.fx, { id: s.nextId, at: s.t, slot, kind, points }].slice(-FX_KEEP)
  return { ...s, fx, nextId: s.nextId + 1 }
}

function spawn(s: PopState, forced: Kind | null): PopState {
  let seed = s.seed
  let kind: Kind = forced ?? "ad"
  if (forced === null) {
    const [roll, s1] = next(seed)
    seed = s1
    kind = roll < 0.14 ? "bonus" : roll < 0.32 ? "fake" : "ad"
  }
  const taken = new Set(s.popups.map((p) => p.slot))
  const free = Array.from({ length: SLOTS }, (_, i) => i).filter((i) => !taken.has(i))
  if (free.length === 0) {
    const [where, s2] = int(seed, 0, SLOTS)
    const st = { ...s, seed: s2 }
    if (s.hurtAt !== null && s.t - s.hurtAt < HURT_GRACE_MS) return st
    return addFx({ ...st, lives: s.lives - 1, hurtAt: s.t, streak: 0 }, where, "ram", 0)
  }
  const [slotIx, s2] = int(seed, 0, free.length)
  const [cornerIx, s3] = int(s2, 0, CORNERS.length)
  const [variant, s4] = int(s3, 0, TITLES[kind].length)
  const [dx, s5] = next(s4)
  const [dy, s6] = next(s5)
  const [life, s7] = next(s6)
  const popup: Popup = {
    id: s.nextId,
    kind,
    slot: free[slotIx] ?? 0,
    corner: CORNERS[cornerIx] ?? "tr",
    variant,
    dx: Math.round(dx * 100) / 100,
    dy: Math.round(dy * 100) / 100,
    bornAt: s.t,
    expiresAt: s.t + Math.round(lifetime(kind, s.t, life)),
  }
  return { ...s, seed: s7, nextId: s.nextId + 1, popups: [...s.popups, popup] }
}

const spawnAds = (s: PopState, n: number) => {
  let out = s
  for (let i = 0; i < n && out.lives > 0; i++) out = spawn(out, "ad")
  return out
}

const without = (s: PopState, id: number): PopState => ({
  ...s,
  popups: s.popups.filter((p) => p.id !== id),
})

function expire(s: PopState, p: Popup): PopState {
  const gone = without(s, p.id)
  if (p.kind === "bonus") return addFx(gone, p.slot, "lost", 0)
  return spawnAds(addFx({ ...gone, streak: 0 }, p.slot, "popped", 0), 2)
}

function scheduledSpawn(s: PopState): PopState {
  const [jitter, seed] = next(s.seed)
  const nextSpawnAt = s.t + Math.round(spawnGap(s.t) * (0.7 + jitter * 0.6))
  return spawn({ ...s, seed, nextSpawnAt }, null)
}

function reward(s: PopState, p: Popup, kind: FxKind): PopState {
  const points = BASE[p.kind] * multiplier(s.streak)
  const done = { ...without(s, p.id), score: s.score + points, streak: s.streak + 1 }
  return addFx({ ...done, blocked: s.blocked + 1 }, p.slot, kind, points)
}

export const popblock: GameModel<PopState, PopAction> = {
  durationMs: DURATION,
  init: (seed) => ({
    seed,
    t: 0,
    score: 0,
    streak: 0,
    lives: LIVES,
    nextId: 1,
    nextSpawnAt: 300,
    popups: [],
    fx: [],
    blocked: 0,
    hurtAt: null,
  }),
  tick(state, dt) {
    const end = Math.min(DURATION, state.t + dt)
    let s = state
    // Events run in time order so a big dt plays out exactly like many small ones.
    while (s.lives > 0) {
      const due = s.popups.reduce<Popup | null>(
        (soonest, p) => (soonest === null || p.expiresAt < soonest.expiresAt ? p : soonest),
        null,
      )
      if (due !== null && due.expiresAt <= end && due.expiresAt <= s.nextSpawnAt) {
        s = expire({ ...s, t: Math.max(s.t, due.expiresAt) }, due)
      } else if (s.nextSpawnAt <= end) {
        s = scheduledSpawn({ ...s, t: Math.max(s.t, s.nextSpawnAt) })
      } else break
    }
    return { ...s, t: s.lives > 0 ? end : s.t }
  },
  act(state, action) {
    if (state.lives <= 0) return state
    const id = "close" in action ? action.close : action.click
    const p = state.popups.find((x) => x.id === id)
    if (!p) return state
    if ("close" in action) {
      if (p.kind === "ad") return reward(state, p, "closed")
      if (p.kind === "bonus") return addFx({ ...without(state, id), streak: 0 }, p.slot, "lost", 0)
      return spawnAds(addFx({ ...without(state, id), streak: 0 }, p.slot, "oops", 0), 2)
    }
    if (p.kind === "bonus") return reward(state, p, "bonus")
    if (p.kind === "fake") return reward(state, p, "cancel")
    // Clicking an ad does what ads do: opens another one.
    return spawnAds(addFx({ ...state, streak: 0 }, p.slot, "oops", 0), 1)
  },
  elapsed: (s) => s.t,
  score: (s) => s.score,
  finished: (s) => s.lives <= 0,
  view: (s) => ({
    ram: s.lives,
    streak: s.streak,
    multiplier: multiplier(s.streak),
    freeSlots: SLOTS - s.popups.length,
    popups: s.popups.map((p) => ({
      id: p.id,
      kind: p.kind,
      title: TITLES[p.kind][p.variant] ?? "",
      slot: p.slot,
      corner: p.corner,
      msLeft: Math.max(0, Math.round(p.expiresAt - s.t)),
    })),
  }),
  actions: {
    close: verb(ref("id"), 'Hit that pop-up\'s [x]. Right for "ad" windows.'),
    click: verb(ref("id"), 'Click its body: claims a "bonus", or hits CANCEL on a "fake" alert.'),
  },
}
