import { afterEach, describe, expect, it, vi } from "vitest"
import { BANNER_SIZES, bannerClassName, bannerCopy } from "./copy.ts"

afterEach(() => vi.restoreAllMocks())

describe("bannerCopy", () => {
  it("is deterministic per seed and theme", () => {
    expect(bannerCopy(42, "portal")).toEqual(bannerCopy(42, "portal"))
    expect(bannerCopy(9, "darkweb")).toEqual(bannerCopy(9, "darkweb"))
  })

  it("varies with the seed and with the theme", () => {
    expect(JSON.stringify(bannerCopy(1, "portal"))).not.toBe(JSON.stringify(bannerCopy(2, "portal")))
    expect(bannerCopy(7, "portal").headline).not.toBe(bannerCopy(7, "darkweb").headline)
  })

  it("never calls Math.random", () => {
    vi.spyOn(Math, "random").mockImplementation(() => {
      throw new Error("banners must be deterministic")
    })
    expect(() => bannerCopy(1234, "portal")).not.toThrow()
  })

  it("fills every field and keeps the palette in range", () => {
    for (let seed = 0; seed < 300; seed++) {
      for (const theme of ["portal", "darkweb"] as const) {
        const copy = bannerCopy(seed, theme)
        expect(copy.brand.length).toBeGreaterThan(2)
        expect(copy.headline.length).toBeGreaterThan(6)
        expect(copy.sub.length).toBeGreaterThan(10)
        expect(copy.cta.length).toBeGreaterThan(2)
        expect(copy.palette).toBeGreaterThanOrEqual(0)
        expect(copy.palette).toBeLessThan(theme === "darkweb" ? 3 : 6)
      }
    }
  })

  it("uses a healthy variety of headlines per theme", () => {
    const portal = new Set(Array.from({ length: 120 }, (_, seed) => bannerCopy(seed, "portal").headline))
    const darkweb = new Set(Array.from({ length: 120 }, (_, seed) => bannerCopy(seed, "darkweb").headline))
    expect(portal.size).toBeGreaterThan(6)
    expect(darkweb.size).toBeGreaterThan(5)
  })
})

describe("banner slots", () => {
  it("uses the standard-sized ad boxes", () => {
    expect(BANNER_SIZES.leaderboard).toEqual({ width: 728, height: 90 })
    expect(BANNER_SIZES.rectangle).toEqual({ width: 300, height: 250 })
    expect(BANNER_SIZES.skyscraper).toEqual({ width: 160, height: 600 })
    expect(BANNER_SIZES.mobile).toEqual({ width: 320, height: 50 })
  })

  it("names size and theme classes for styling", () => {
    expect(bannerClassName("leaderboard", "portal", 2)).toBe(
      "banner-ad banner-leaderboard banner-portal banner-palette-2",
    )
    expect(bannerClassName("skyscraper", "darkweb", 1)).toBe(
      "banner-ad banner-skyscraper banner-darkweb banner-palette-1",
    )
  })

  it("never emits a negative palette slot", () => {
    expect(bannerClassName("mobile", "portal", -4)).toBe("banner-ad banner-mobile banner-portal banner-palette-0")
  })
})
