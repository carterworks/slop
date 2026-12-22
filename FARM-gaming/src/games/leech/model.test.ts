import { describe, expect, it } from "vitest"
import { seedFrom } from "../../lib/rng.ts"
import { advance, parseAction } from "../contract.ts"
import {
  BURN_MS,
  FULL_POINTS,
  leech,
  QUEUE_MAX,
  TIMEOUT_PENALTY,
  VIRUS_PENALTY,
  type DownloadFile,
  type Kind,
  type LeechState,
} from "./model.ts"

const file = (id: number, kind: Kind): DownloadFile => ({ id, kind, name: `f${id}` })
const withQueue = (kinds: Kind[]): LeechState => ({
  ...leech.init(seedFrom(7)),
  queue: kinds.map((k, i) => file(i + 100, k)),
})

describe("leech", () => {
  it("auto-burns a disc filled to exactly 700 MB for the full bonus", () => {
    let s = withQueue(["iso", "zip"])
    s = leech.act(leech.act(s, { drop: 0 }), { drop: 0 })
    expect(s.score).toBe(FULL_POINTS)
    expect(s.fullDiscs).toBe(1)
    expect(s.discs[0]?.burnLeft).toBe(BURN_MS)
    s = leech.tick(s, BURN_MS)
    expect(s.discs[0]).toEqual({ files: [], burnLeft: 0 })
  })

  it("refuses a file that would overflow the disc and keeps it in the queue", () => {
    const s = leech.act(leech.act(withQueue(["iso", "wmv"]), { drop: 1 }), { drop: 1 })
    expect(s.queue[0]?.kind).toBe("wmv")
    expect(s.last?.kind).toBe("nofit")
  })

  it("pays 5 per 100 MB for a partial burn", () => {
    const s = leech.act(leech.act(withQueue(["avi"]), { drop: 2 }), { burn: 2 })
    expect(s.score).toBe(20)
    expect(s.discs[2]?.burnLeft).toBe(BURN_MS)
  })

  it("wipes the disc and costs points when a virus is burned", () => {
    let s = withQueue(["avi", "virus"])
    s = { ...s, score: 100 }
    s = leech.act(leech.act(s, { drop: 0 }), { drop: 0 })
    expect(s.discs[0]?.files).toEqual([])
    expect(s.score).toBe(100 - VIRUS_PENALTY)
  })

  it("times out the oldest download when the queue overflows", () => {
    let s = { ...withQueue(Array<Kind>(QUEUE_MAX).fill("mp3")), score: 50 }
    s = advance(leech, s, s.nextIn)
    expect(s.queue).toHaveLength(QUEUE_MAX)
    expect(s.score).toBe(50 - TIMEOUT_PENALTY)
  })

  it("parses each action shape", () => {
    expect(parseAction(leech, "drop", 2).ok).toBe(true)
    expect(parseAction(leech, "burn", 0).ok).toBe(true)
    expect(parseAction(leech, "trash").ok).toBe(true)
    expect(parseAction(leech, "drop", 3).ok).toBe(false)
    expect(parseAction(leech, "trash", 1).ok).toBe(false)
  })
})
