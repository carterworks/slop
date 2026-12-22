import { describe, expect, it } from "vitest"
import { parseUrl } from "../browser/url.ts"
import { AD_SIZES } from "./contract.ts"
import { adsFor, allAds, pickAd } from "./registry.ts"

describe.each(allAds().map((a) => [a.id, a] as const))("ad %s", (_id, ad) => {
  it("declares formats, an advertiser and a sim URL", () => {
    expect(ad.formats.length).toBeGreaterThan(0)
    for (const f of ad.formats) expect(AD_SIZES[f]).toBeDefined()
    expect(ad.advertiser.length).toBeGreaterThan(0)
    expect(parseUrl(ad.href).host.length).toBeGreaterThan(0)
  })
})

describe("ad picking", () => {
  it.each(["leaderboard", "skyscraper", "box", "banner", "popup", "preroll"] as const)(
    "has at least two ads for %s",
    (format) => {
      expect(adsFor(format).length).toBeGreaterThanOrEqual(2)
      expect(pickAd(format, 0.5)).not.toBeNull()
    },
  )
})
