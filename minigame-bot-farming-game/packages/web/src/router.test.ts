import { describe, expect, it } from "vitest"
import { formatAddress, parseAddress, searchQuery, searchTarget } from "./router.ts"
import type { SiteId } from "./shell/types.ts"

const hosts: Record<SiteId, string> = {
  newtab: "newtab",
  zoomail: "zoomail.net",
  playcash: "playcash.win",
  bank: "neighborly.bank",
  "autotap-shop": "autotap.onion",
  autotap: "autotap://dashboard",
}

describe("address parsing", () => {
  it("opens a known host at the site root", () => {
    expect(parseAddress("zoomail.net", hosts)).toEqual({ kind: "site", target: { site: "zoomail" } })
    expect(parseAddress("  ZOOMAIL.NET/  ", hosts)).toEqual({ kind: "site", target: { site: "zoomail" } })
    expect(parseAddress("https://playcash.win", hosts)).toEqual({ kind: "site", target: { site: "playcash" } })
    expect(parseAddress("", hosts)).toEqual({ kind: "site", target: { site: "newtab" } })
  })

  it("keeps the site path, including queries", () => {
    expect(parseAddress("playcash.win/cashout", hosts)).toEqual({
      kind: "site",
      target: { site: "playcash", path: "cashout" },
    })
    expect(parseAddress("zoomail.net/inbox/email_3", hosts)).toEqual({
      kind: "site",
      target: { site: "zoomail", path: "inbox/email_3" },
    })
    expect(parseAddress("zoomail.net/inbox?q=hi", hosts)).toEqual({
      kind: "site",
      target: { site: "zoomail", path: "inbox?q=hi" },
    })
  })

  it("turns an unknown host into a New Tab search", () => {
    expect(parseAddress("www.google.com", hosts)).toEqual({ kind: "search", query: "www.google.com" })
    expect(parseAddress("how do i stop", hosts)).toEqual({ kind: "search", query: "how do i stop" })
  })

  it("accepts the bare site id as well as the host", () => {
    expect(parseAddress("playcash", hosts)).toEqual({ kind: "site", target: { site: "playcash" } })
  })
})

describe("address formatting", () => {
  it("shows host, slash and path", () => {
    expect(formatAddress("zoomail.net", "inbox")).toBe("zoomail.net/inbox")
    expect(formatAddress("newtab", "")).toBe("newtab/")
  })

  it("round-trips the search page path", () => {
    const target = searchTarget("cats & dogs")
    expect(searchQuery(target.path ?? "")).toBe("cats & dogs")
    expect(searchQuery("inbox")).toBeNull()
  })
})
