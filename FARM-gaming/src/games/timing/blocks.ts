import { defineBlocks, option, type Params, type Program } from "../blocks.ts"
import { gradeOf, type Zone } from "./model.ts"

export type View = {
  readonly msLeft: number
  readonly lag: number
  readonly needle: number
  readonly direction: number
  readonly speed: number
  readonly zone: Zone
}

/** Where the needle will be in `ms`, folded back at each end the way the model bounces it. */
export function needleAfter(needle: number, direction: number, speed: number, ms: number) {
  const x = (((needle + direction * speed * (ms / 1000)) % 2) + 2) % 2
  return x > 1 ? 2 - x : x
}

/** Ms until the needle next crosses `target`, skipping any crossing sooner than `notBefore`. */
export function msUntil(
  needle: number,
  direction: number,
  speed: number,
  target: number,
  notBefore: number,
): number | null {
  let pos = needle
  let dir = direction
  let t = 0
  // Two crossings per lap, so a few laps always find one past any lag a bot can have.
  for (let i = 0; i < 8; i++) {
    const ahead = dir > 0 ? target >= pos : target <= pos
    if (ahead) {
      const at = t + (Math.abs(target - pos) / speed) * 1000
      if (at >= notBefore) return at
    }
    const wall = dir > 0 ? 1 : 0
    t += (Math.abs(wall - pos) / speed) * 1000
    pos = wall
    dir = -dir
  }
  return null
}

const middle = (z: Zone) => (z.start + z.end) / 2

const NEAR = option("near", "near the middle")
const GREEN = option("green", "in the green")
const NOW = [NEAR, GREEN, option("coming", "coming up on the middle", 1)]
const LANDING = [NEAR, GREEN, option("perfect", "in the perfect spot", 2)]

function isIn(where: string | undefined, at: number, direction: number, zone: Zone) {
  switch (where) {
    case "near":
      return Math.abs(at - middle(zone)) < 0.06
    case "green":
      return gradeOf(at, zone) !== "miss"
    case "coming": {
      // A fixed lead, so the STOP still lands near the middle after a quick bot's lag.
      const short = (middle(zone) - at) * direction
      return short > 0.01 && short < 0.07
    }
    case "perfect":
      return gradeOf(at, zone) === "perfect"
    default:
      return false
  }
}

const landsAt = (v: View) => needleAfter(v.needle, v.direction, v.speed, v.lag)

/** The rules loop never waits less than this, so a shorter line-up would overshoot. */
const SHORTEST_WAIT = 16

export const blocks = defineBlocks<View>({
  conditions: {
    needle: {
      label: "the needle is {where}",
      tier: 0,
      params: { where: NOW },
      test: (v, p: Params) => (isIn(p["where"], v.needle, v.direction, v.zone) ? {} : null),
    },
    landing: {
      label: "my STOP would land {where}",
      tier: 2,
      params: { where: LANDING },
      test: (v, p: Params) => (isIn(p["where"], landsAt(v), v.direction, v.zone) ? {} : null),
    },
  },
  actions: {
    stop: {
      label: "hit STOP",
      tier: 0,
      run: () => ({ act: ["stop"] }),
    },
    lineUp: {
      label: "wait for a dead-center STOP",
      tier: 3,
      run(v) {
        const at = msUntil(v.needle, v.direction, v.speed, middle(v.zone), v.lag + SHORTEST_WAIT)
        return at === null ? null : { wait: at - v.lag }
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

/** Stops when the needle looks close, and by the time the STOP lands it's moved on. */
export const starterRules: Program = [
  rule("needle", { where: "near" }, "stop"),
  rule("always", {}, "wait", { ms: "30" }),
]

export const solutionRules: Program = [
  rule("landing", { where: "perfect" }, "stop"),
  rule("always", {}, "lineUp"),
]
