import { afterEach, describe, expect, it, vi } from "vitest"
import { AD_CATEGORIES, AD_PALETTES, adCopy } from "./ad-copy.ts"

afterEach(() => vi.restoreAllMocks())

describe("adCopy", () => {
  it("is deterministic for a seed", () => {
    expect(adCopy(42)).toEqual(adCopy(42))
    expect(adCopy(7)).toEqual(adCopy(7))
  })

  it("produces different creatives for different seeds", () => {
    const creative = JSON.stringify(adCopy(1))
    expect(JSON.stringify(adCopy(2))).not.toBe(creative)
  })

  it("never calls Math.random", () => {
    vi.spyOn(Math, "random").mockImplementation(() => {
      throw new Error("ads must be deterministic")
    })
    expect(() => adCopy(1234)).not.toThrow()
  })

  it("always fills every creative field", () => {
    const categoryIds = new Set(AD_CATEGORIES.map((category) => category.id))
    for (let seed = 0; seed < 250; seed++) {
      const copy = adCopy(seed)
      expect(copy.brand.length).toBeGreaterThan(2)
      expect(categoryIds.has(copy.category)).toBe(true)
      expect(copy.tagline.length).toBeGreaterThan(0)
      expect(copy.claim.length).toBeGreaterThan(0)
      expect(copy.cta.length).toBeGreaterThan(0)
      expect(AD_PALETTES).toContainEqual(copy.palette)
      expect(copy.rating).toMatch(/^4\.[2-9]$/)
    }
  })

  it("uses a healthy variety of brands", () => {
    const brands = new Set(Array.from({ length: 80 }, (_, seed) => adCopy(seed).brand))
    expect(brands.size).toBeGreaterThan(20)
  })
})
