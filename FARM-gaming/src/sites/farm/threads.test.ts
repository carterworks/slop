import { describe, expect, it } from "vitest"
import { findThread, SECTIONS, THREADS } from "./threads.ts"

describe("forum threads", () => {
  it("gives every thread posts and an id no other thread uses", () => {
    expect(THREADS.filter((t) => t.posts.length === 0)).toEqual([])
    const ids = THREADS.map((t) => t.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it("lists every section's threads and finds each one by id", () => {
    expect(SECTIONS.flatMap((s) => s.threads)).toEqual(THREADS)
    for (const s of SECTIONS) {
      for (const t of s.threads) expect(findThread(t.id)).toEqual({ section: s, thread: t })
    }
    expect(findThread("nope")).toBeUndefined()
  })

  it("has an off topic section with its own threads", () => {
    const offTopic = SECTIONS.find((s) => s.id === "offtopic")
    expect(offTopic?.threads.length).toBeGreaterThanOrEqual(6)
  })

  it("keeps real website brands out, since the sim has its own internet", () => {
    const text = THREADS.flatMap((t) => [
      t.title,
      t.posts.flatMap((p) => [p.text, p.sig ?? ""]),
    ]).flat()
    for (const line of text) expect(line).not.toMatch(/myspace|youtube|google|facebook|ebay/i)
  })
})
