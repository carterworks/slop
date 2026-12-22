import { describe, expect, it } from "vitest"
import { decide, type Program } from "../blocks.ts"
import { blocks, type View } from "./blocks.ts"

const view = (discs: [mb: number, msBurning?: number][], files: string[]): View => ({
  msLeft: 30_000,
  lag: 35,
  capacity: 700,
  queueMax: 5,
  msToNext: 1000,
  discs: discs.map(([mb, msBurning = 0]) => ({ mb, msBurning })),
  files: files.map((f) => {
    const [name = "", mb = "0"] = f.split(":")
    return { name, mb: Number(mb) }
  }),
})

const pick = (which: string, v: View) =>
  blocks.conditions["fits"]?.test(v, { which }, undefined)?.target ?? null

describe("a disc can take the next file", () => {
  it("never picks a busy disc or one the file would overflow", () => {
    const v = view([[500, 2000], [600], [200]], ["a.wmv:300"])
    expect(pick("first", v)).toBe(2)
    expect(pick("best", v)).toBe(2)
  })

  it("doesn't match with no file waiting or no room anywhere", () => {
    expect(pick("first", view([[0], [0], [0]], []))).toBeNull()
    expect(pick("first", view([[100], [0, 500], [300]], ["m.avi:700"]))).toBeNull()
  })

  it("best fit takes the fullest disc that still has room", () => {
    const v = view([[100], [400], [500]], ["a.zip:200"])
    expect(pick("first", v)).toBe(0)
    expect(pick("best", v)).toBe(2)
  })

  it("exact fill only matches a disc the file tops off at 700MB", () => {
    expect(pick("exact", view([[100], [400], [500]], ["a.wmv:300"]))).toBe(1)
    expect(pick("exact", view([[100], [400], [500]], ["a.mp3:100"]))).toBeNull()
  })

  it("takes a virus like any 100MB file, so a virus rule has to come first", () => {
    expect(pick("best", view([[600], [0], [0]], ["x.exe:100"]))).toBe(0)
  })
})

describe("the next file is a virus", () => {
  const virus = (name: string) =>
    blocks.conditions["virus"]?.test(view([[0], [0], [0]], [`${name}:100`]), {}, undefined)

  it("spots .exe files, even ones dressed up as songs", () => {
    expect(virus("song.mp3.exe")).toEqual({})
    expect(virus("song.mp3")).toBeNull()
  })
})

describe("a disc is idle and", () => {
  const disc = (fullness: string, v: View) =>
    blocks.conditions["disc"]?.test(v, { fullness }, undefined)?.target ?? null

  it("not empty: picks the fullest idle disc with files on it", () => {
    expect(disc("any", view([[100], [600, 1000], [300]], []))).toBe(2)
    expect(disc("any", view([[0], [0], [0]], []))).toBeNull()
  })

  it("too full for the next file: only when the file won't fit there", () => {
    expect(disc("tooFull", view([[500], [200], [0]], ["a.wmv:300"]))).toBe(0)
    expect(disc("tooFull", view([[400], [200], [0]], ["a.wmv:300"]))).toBeNull()
  })

  it("time almost up: leaves room for one reflex lag per drive", () => {
    const at = (msLeft: number, lag: number) => ({ ...view([[300], [0], [0]], []), msLeft, lag })
    expect(disc("buzzer", at(3000, 35))).toBeNull()
    expect(disc("buzzer", at(1000, 35))).toBe(0)
    expect(disc("buzzer", at(2000, 450))).toBe(0)
  })
})

describe("actions", () => {
  const rule = (when: string, whenParams: Record<string, string>, act: string) => ({
    when: { block: when, params: whenParams },
    do: { block: act, params: {} },
  })

  it("puts the next file on the picked disc and burns the picked disc", () => {
    const v = view([[500], [300], [0]], ["a.zip:200"])
    const program: Program = [rule("fits", { which: "best" }, "drop")]
    expect(decide(blocks, program, v, undefined).step).toEqual({ act: ["drop", 0] })
    const burn: Program = [rule("disc", { fullness: "any" }, "burn")]
    expect(decide(blocks, burn, v, undefined).step).toEqual({ act: ["burn", 0] })
  })

  it("won't put a file on a disc it overflows; the bot moves on", () => {
    const v = view([[600], [0], [0]], ["a.zip:200"])
    const program: Program = [rule("disc", { fullness: "any" }, "drop")]
    expect(decide(blocks, program, v, undefined).rule).toBeNull()
  })

  it("trashes only when there's a file", () => {
    const program: Program = [rule("always", {}, "trash")]
    expect(decide(blocks, program, view([[0], [0], [0]], []), undefined).rule).toBeNull()
  })
})
