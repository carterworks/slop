import { int, type Seed } from "../../lib/rng.ts"
import { noArg, range, verb, type GameModel } from "../contract.ts"

/**
 * LeechLord Burn Rush: files finish downloading into a queue and you burn them
 * onto three 700 MB CD-Rs. A disc filled exactly to 700 MB burns itself for a
 * bonus; anything less you can burn by hand for less. Files are whole 100 MB
 * units, so this is bin packing against a clock. Never burn an .exe.
 */
export type Kind = "mp3" | "zip" | "wmv" | "avi" | "iso" | "movie" | "virus"

export const UNITS: Record<Kind, number> = {
  mp3: 1,
  zip: 2,
  wmv: 3,
  avi: 4,
  iso: 5,
  movie: 7,
  virus: 1,
}

export const MB_PER_UNIT = 100
export const DISC_UNITS = 7
export const DRIVES = 3
export const QUEUE_MAX = 5
export const BURN_MS = 4000
const DURATION = 60_000
const FIRST_GAP = 1700
const LAST_GAP = 1000

export const POINTS_PER_UNIT = 5
export const FULL_POINTS = 150
export const VIRUS_PENALTY = 50
export const ZAP_POINTS = 5
export const TIMEOUT_PENALTY = 10

export type DownloadFile = { readonly id: number; readonly name: string; readonly kind: Kind }

export type Disc = {
  readonly files: readonly DownloadFile[]
  /** Ms until the tray opens again; 0 when the drive is idle. */
  readonly burnLeft: number
}

export type Flash = {
  readonly id: number
  readonly kind: "drop" | "full" | "burn" | "virus" | "zap" | "trash" | "timeout" | "nofit" | "busy"
  readonly disc: number | null
  readonly points: number
  readonly at: number
}

export type LeechState = {
  readonly seed: Seed
  readonly t: number
  readonly score: number
  readonly queue: readonly DownloadFile[]
  readonly nextIn: number
  readonly nextId: number
  readonly discs: readonly Disc[]
  readonly fullDiscs: number
  readonly last: Flash | null
}

export type LeechAction =
  | { readonly drop: number }
  | { readonly burn: number }
  | { readonly trash: true }

const NAMES: Record<Kind, readonly [string, ...string[]]> = {
  mp3: [
    "numa_numa.mp3",
    "ringtone_remix.mp3",
    "emo_anthem.mp3",
    "dj_kevin_mix.mp3",
    "crunk_jam.mp3",
    "theme_song.mp3",
  ],
  zip: ["greatest_hits.zip", "emo_mix_2006.zip", "totally_hits_23.zip", "rap_bootlegs.zip"],
  wmv: ["skate_fails.wmv", "cat_piano.wmv", "office_prank.wmv", "dance_off.wmv"],
  avi: ["anime_ep04.avi", "mecha_ep12.avi", "ninja_ep31.avi", "cartoon_s02e07.avi"],
  iso: ["linux_distro.iso", "game_rip.iso", "office_2003.iso", "flight_sim.iso"],
  movie: ["SPACE.MOVIE.DVDRiP.avi", "SUPERHERO.2006.CAM.avi", "PIRATE.FLICK.TS.avi"],
  virus: [
    "free_ringtones.exe",
    "kittens.jpg.exe",
    "FREE_IPOD.exe",
    "codec_update.exe",
    "song.mp3.exe",
    "smiley_pack.exe",
    "win_a_prize.exe",
  ],
}

const WEIGHTS: readonly (readonly [Kind, number])[] = [
  ["mp3", 14],
  ["zip", 20],
  ["wmv", 20],
  ["avi", 16],
  ["iso", 8],
  ["movie", 6],
  ["virus", 12],
]
const TOTAL_WEIGHT = WEIGHTS.reduce((n, [, w]) => n + w, 0)

export const units = (d: Disc) => d.files.reduce((n, f) => n + UNITS[f.kind], 0)

export const gapAt = (t: number) =>
  Math.round(FIRST_GAP - (FIRST_GAP - LAST_GAP) * Math.min(1, t / DURATION))

function makeFile(seed: Seed, id: number): readonly [DownloadFile, Seed] {
  const [roll, s1] = int(seed, 0, TOTAL_WEIGHT)
  let acc = 0
  let kind: Kind = "mp3"
  for (const [k, w] of WEIGHTS) {
    acc += w
    if (roll < acc) {
      kind = k
      break
    }
  }
  const names = NAMES[kind]
  const [i, s2] = int(s1, 0, names.length)
  return [{ id, kind, name: names[i] ?? names[0] }, s2]
}

const withScore = (s: LeechState, points: number) => ({
  ...s,
  score: Math.max(0, s.score + points),
})

const flash = (s: LeechState, kind: Flash["kind"], disc: number | null, points: number) => ({
  ...s,
  last: { id: (s.last?.id ?? 0) + 1, kind, disc, points, at: s.t },
})

function arrive(s: LeechState): LeechState {
  const [file, seed] = makeFile(s.seed, s.nextId)
  const next: LeechState = {
    ...s,
    seed,
    nextId: s.nextId + 1,
    nextIn: gapAt(s.t),
    queue: [...s.queue, file],
  }
  if (next.queue.length <= QUEUE_MAX) return next
  const [lost, ...rest] = next.queue
  const dropped = { ...next, queue: rest }
  if (!lost || lost.kind === "virus") return dropped
  return flash(withScore(dropped, -TIMEOUT_PENALTY), "timeout", null, -TIMEOUT_PENALTY)
}

const spin = (d: Disc, dt: number): Disc => {
  if (d.burnLeft <= 0) return d
  const burnLeft = Math.max(0, d.burnLeft - dt)
  return burnLeft === 0 ? { files: [], burnLeft } : { ...d, burnLeft }
}

const setDisc = (s: LeechState, i: number, d: Disc): LeechState => ({
  ...s,
  discs: s.discs.map((x, j) => (j === i ? d : x)),
})

const burnPoints = (u: number) => (u === DISC_UNITS ? FULL_POINTS : u * POINTS_PER_UNIT)

function drop(s: LeechState, i: number): LeechState {
  const file = s.queue[0]
  const disc = s.discs[i]
  if (!file || !disc) return s
  if (disc.burnLeft > 0) return flash(s, "busy", i, 0)
  const rest = { ...s, queue: s.queue.slice(1) }
  if (file.kind === "virus") {
    const wiped = setDisc(rest, i, { files: [], burnLeft: 0 })
    return flash(withScore(wiped, -VIRUS_PENALTY), "virus", i, -VIRUS_PENALTY)
  }
  const u = units(disc) + UNITS[file.kind]
  if (u > DISC_UNITS) return flash(s, "nofit", i, 0)
  const files = [...disc.files, file]
  if (u < DISC_UNITS) return flash(setDisc(rest, i, { files, burnLeft: 0 }), "drop", i, 0)
  const points = burnPoints(u)
  const burning = setDisc(rest, i, { files, burnLeft: BURN_MS })
  return flash(withScore({ ...burning, fullDiscs: s.fullDiscs + 1 }, points), "full", i, points)
}

function burn(s: LeechState, i: number): LeechState {
  const disc = s.discs[i]
  if (!disc) return s
  if (disc.burnLeft > 0) return flash(s, "busy", i, 0)
  const u = units(disc)
  if (u === 0) return s
  const points = burnPoints(u)
  return flash(withScore(setDisc(s, i, { ...disc, burnLeft: BURN_MS }), points), "burn", i, points)
}

function trash(s: LeechState): LeechState {
  const file = s.queue[0]
  if (!file) return s
  const rest = { ...s, queue: s.queue.slice(1) }
  if (file.kind === "virus") return flash(withScore(rest, ZAP_POINTS), "zap", null, ZAP_POINTS)
  return flash(rest, "trash", null, 0)
}

const elapse = (s: LeechState, step: number): LeechState => ({
  ...s,
  t: s.t + step,
  nextIn: s.nextIn - step,
  discs: s.discs.map((d) => spin(d, step)),
})

export const leech: GameModel<LeechState, LeechAction> = {
  durationMs: DURATION,
  init(seed) {
    let s: LeechState = {
      seed,
      t: 0,
      score: 0,
      queue: [],
      nextIn: FIRST_GAP,
      nextId: 1,
      discs: Array.from({ length: DRIVES }, () => ({ files: [], burnLeft: 0 })),
      fullDiscs: 0,
      last: null,
    }
    for (let i = 0; i < 3; i++) s = arrive(s)
    return { ...s, nextIn: FIRST_GAP }
  },
  tick(state, dt) {
    let s = state
    let left = dt
    while (left > 0) {
      const step = Math.min(left, s.nextIn)
      s = elapse(s, step)
      left -= step
      if (s.nextIn <= 0) s = arrive(s)
    }
    return s
  },
  act(s, a) {
    if ("drop" in a) return drop(s, a.drop)
    if ("burn" in a) return burn(s, a.burn)
    return trash(s)
  },
  elapsed: (s) => s.t,
  score: (s) => s.score,
  finished: () => false,
  view: (s) => ({
    capacity: DISC_UNITS * MB_PER_UNIT,
    files: s.queue.map((f) => ({ name: f.name, mb: UNITS[f.kind] * MB_PER_UNIT })),
    discs: s.discs.map((d) => ({ mb: units(d) * MB_PER_UNIT, msBurning: Math.round(d.burnLeft) })),
    msToNext: Math.round(s.nextIn),
    queueMax: QUEUE_MAX,
  }),
  actions: {
    drop: verb(range("disc", 0, DRIVES - 1), "Burn the first file in the queue onto that disc."),
    burn: verb(range("disc", 0, DRIVES - 1), "Burn a disc that isn't full yet (pays less)."),
    trash: verb(noArg, "Throw away the first file (viruses pay +5)."),
  },
}
