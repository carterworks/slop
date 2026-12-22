import { describe, expect, it } from "vitest"
import { PAGES, search } from "./index.ts"

const hosts = (q: string, farmUnlocked = false) =>
  search(q, { farmUnlocked }).results.map((r) => new URL(r.url).hostname)

describe("fetch search", () => {
  it("finds buxbonanza for money and games queries", () => {
    expect(hosts("free games")[0]).toBe("buxbonanza.biz")
    expect(hosts("make money online")[0]).toBe("buxbonanza.biz")
    expect(hosts("MAKE MONEY")).toContain("buxbonanza.biz")
  })

  it("answers a cautious player who asks whether BuxBonanza is a scam", () => {
    expect(hosts("is buxbonanza a scam")[0]).toBe("consumerwatchdogs.net")
  })

  it("finds Gary's domain for the password to the internet", () => {
    expect(hosts("password to the internet")).toContain("passwordtotheinternet.com")
  })

  it("finds omnivore for email", () => {
    expect(hosts("email")).toContain("omnivore.com")
    expect(hosts("free e-mail account")).toContain("omnivore.com")
  })

  it("finds downloadmoreram for ram", () => {
    expect(hosts("ram")[0]).toBe("downloadmoreram.biz")
    expect(hosts("my computer is slow")).toContain("downloadmoreram.biz")
  })

  it("does not match ram inside other words", () => {
    expect(hosts("program")).not.toContain("downloadmoreram.biz")
  })

  it("hides the b0tfarm forum post until the farm spam has been sent", () => {
    for (const q of ["bot", "auto play", "cheat"]) {
      const before = search(q, { farmUnlocked: false }).results
      expect(before.some((r) => r.mentionsFarm)).toBe(false)
      const after = search(q, { farmUnlocked: true }).results
      expect(after[0]?.mentionsFarm).toBe(true)
    }
  })

  it("never returns locked pages for an empty or unknown query", () => {
    expect(search("", { farmUnlocked: false }).results).toEqual([])
    const unknown = search("zxqv flurble", { farmUnlocked: false })
    expect(unknown.results.length).toBeGreaterThan(0)
    expect(unknown.results.some((r) => r.mentionsFarm)).toBe(false)
  })

  it("treats a punctuation-only search like any unknown query, not an empty page", () => {
    const r = search("???", { farmUnlocked: false })
    expect(r.results.length).toBeGreaterThan(0)
    expect(r.didYouMean).not.toBeNull()
  })

  it("offers a joke 'did you mean' and filler results for unknown queries", () => {
    const r = search("zxqv flurble", { farmUnlocked: false })
    expect(r.didYouMean).toBeTruthy()
    expect(r.didYouMean).not.toBe("zxqv flurble")
    expect(r.exact).toBe(false)
  })

  it("is deterministic for a given query", () => {
    expect(search("zxqv flurble", { farmUnlocked: false })).toEqual(
      search("zxqv flurble", { farmUnlocked: false }),
    )
  })

  it("has no did-you-mean for matching queries", () => {
    const r = search("hamster dance", { farmUnlocked: false })
    expect(r.exact).toBe(true)
    expect(r.didYouMean).toBeNull()
    expect(r.results[0]?.title.toLowerCase()).toContain("hamster")
  })

  it("has at least 15 joke pages and valid urls", () => {
    expect(PAGES.length).toBeGreaterThanOrEqual(20)
    for (const p of PAGES) expect(() => new URL(p.url)).not.toThrow()
    expect(hosts("center a div")).toContain("geocities.com")
  })

  it("lucky picks the top result", () => {
    expect(search("free games", { farmUnlocked: false }).lucky?.url).toMatch(/buxbonanza\.biz/)
    expect(search("", { farmUnlocked: false }).lucky).toBeNull()
  })
})
