import { describe, expect, it } from "vitest"
import { currentUrl, initialBrowser, reduceBrowser, type BrowserState } from "./state.ts"
import { normalizeUrl, parseUrl } from "./url.ts"

describe("urls", () => {
  it("normalizes hosts and adds a scheme", () => {
    expect(normalizeUrl("www.BuxBonanza.biz/games")).toBe("http://buxbonanza.biz/games")
    expect(normalizeUrl("free money")).toBe("http://search.fetch.com/?q=free%20money")
    expect(parseUrl("https://bank.omnivore.com/").secure).toBe(true)
    expect(normalizeUrl("bank.omnivore.com/card")).toBe("https://bank.omnivore.com/card")
  })
})

describe("tabs", () => {
  const tab = (b: BrowserState) => b.tabs.find((t) => t.id === b.activeTabId)!

  it("navigates, goes back and drops forward history", () => {
    let b = initialBrowser()
    b = reduceBrowser(b, { type: "navigate", tabId: 1, url: "a.com" })
    b = reduceBrowser(b, { type: "navigate", tabId: 1, url: "b.com" })
    b = reduceBrowser(b, { type: "go", tabId: 1, delta: -1 })
    expect(currentUrl(tab(b))).toBe("http://a.com/")
    b = reduceBrowser(b, { type: "navigate", tabId: 1, url: "c.com" })
    expect(tab(b).history).toHaveLength(3)
    b = reduceBrowser(b, { type: "go", tabId: 1, delta: 5 })
    expect(currentUrl(tab(b))).toBe("http://c.com/")
  })

  it("closing the last tab opens a fresh home tab", () => {
    let b = initialBrowser()
    b = reduceBrowser(b, { type: "closeTab", tabId: 1 })
    expect(b.tabs).toHaveLength(1)
    expect(b.activeTabId).not.toBe(1)
  })

  it("closing the active tab activates a neighbour", () => {
    let b = initialBrowser()
    b = reduceBrowser(b, { type: "openTab", url: "a.com" })
    b = reduceBrowser(b, { type: "openTab", url: "b.com" })
    b = reduceBrowser(b, { type: "closeTab", tabId: b.activeTabId })
    expect(currentUrl(tab(b))).toBe("http://a.com/")
  })
})
