import { defineBlocks, option, type Program } from "../blocks.ts"

type File = { readonly name: string; readonly mb: number }
type Disc = { readonly mb: number; readonly msBurning: number }
export type View = {
  readonly msLeft: number
  readonly lag: number
  readonly capacity: number
  readonly files: readonly File[]
  readonly discs: readonly Disc[]
  readonly msToNext: number
  readonly queueMax: number
}

const isVirus = (f: File) => f.name.endsWith(".exe")
const idle = (d: Disc) => d.msBurning === 0
const room = (v: View, i: number, f: File) => {
  const d = v.discs[i]
  return d !== undefined && idle(d) && d.mb + f.mb <= v.capacity
}
const discs = (v: View) => v.discs.map((_, i) => i)
const fullest = (v: View, ids: readonly number[]) =>
  ids.toSorted((a, b) => (v.discs[b]?.mb ?? 0) - (v.discs[a]?.mb ?? 0))[0]
// Last burns start this long before the buzzer plus one reflex lag per drive, so each lands in time.
const BUZZER_MS = 1000

function fitting(v: View, which: string | undefined): number | undefined {
  const f = v.files[0]
  if (!f) return undefined
  const ids = discs(v).filter((i) => room(v, i, f))
  if (which === "best") return fullest(v, ids)
  if (which === "exact") return ids.find((i) => v.discs[i]?.mb === v.capacity - f.mb)
  return ids[0]
}

const asDisc = (it: unknown) => it as number

export const blocks = defineBlocks<View>({
  conditions: {
    virus: {
      label: "the next file is a virus",
      tier: 1,
      test: (v) => (v.files[0] && isVirus(v.files[0]) ? {} : null),
    },
    fits: {
      label: "a disc can take the next file, pick {which}",
      tier: 0,
      picks: "disc",
      params: {
        which: [
          option("first", "the first one"),
          option("exact", "one it fills to 700MB", 1),
          option("best", "the one it fits best", 2),
        ],
      },
      test(v, p) {
        const i = fitting(v, p["which"])
        return i === undefined ? null : { target: i }
      },
    },
    disc: {
      label: "a disc is idle and {fullness}",
      tier: 0,
      picks: "disc",
      params: {
        fullness: [
          option("any", "not empty"),
          option("tooFull", "too full for the next file", 1),
          option("buzzer", "not empty, with time almost up", 1),
        ],
      },
      test(v, p) {
        const f = v.files[0]
        const ids = discs(v).filter((i) => {
          const d = v.discs[i]
          if (!d || !idle(d) || d.mb === 0) return false
          if (p["fullness"] === "tooFull") return f !== undefined && d.mb + f.mb > v.capacity
          if (p["fullness"] === "buzzer") return v.msLeft < BUZZER_MS + v.discs.length * v.lag
          return true
        })
        const i = fullest(v, ids)
        return i === undefined ? null : { target: i }
      },
    },
    full: {
      label: "the download list is full",
      tier: 1,
      test: (v) => (v.files.length >= v.queueMax ? {} : null),
    },
  },
  actions: {
    trash: {
      label: "trash the next file",
      tier: 0,
      run: (v) => (v.files[0] ? { act: ["trash"] } : null),
    },
    drop: {
      label: "put the next file on it",
      tier: 0,
      needsTarget: true,
      run(v, _p, it) {
        const f = v.files[0]
        return f && room(v, asDisc(it), f) ? { act: ["drop", asDisc(it)] } : null
      },
    },
    burn: {
      label: "burn it",
      tier: 0,
      needsTarget: true,
      run(v, _p, it) {
        const d = v.discs[asDisc(it)]
        return d && idle(d) && d.mb > 0 ? { act: ["burn", asDisc(it)] } : null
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

/** Piles files onto the first disc with room, viruses included, and burns half-empty discs. */
export const starterRules: Program = [
  rule("fits", { which: "first" }, "drop"),
  rule("disc", { fullness: "any" }, "burn"),
  rule("always", {}, "wait", { ms: "400" }),
]

export const solutionRules: Program = [
  rule("disc", { fullness: "buzzer" }, "burn"),
  rule("virus", {}, "trash"),
  rule("fits", { which: "best" }, "drop"),
  rule("disc", { fullness: "tooFull" }, "burn"),
  rule("full", {}, "trash"),
  rule("always", {}, "wait", { ms: "16" }),
]
