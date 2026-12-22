import { describe, expect, it } from "vitest"
import {
  activeTarget,
  closeTab,
  createTabs,
  goBack,
  goForward,
  navigateTab,
  openTab,
  parseTabs,
  reloadTab,
  selectTab,
  serializeTabs,
  tabTarget,
} from "./tabs-model.ts"
import { isSiteId, type SiteId } from "./types.ts"

const zoomail = { site: "zoomail" } as const

describe("tab model", () => {
  it("starts with one New Tab", () => {
    const snapshot = createTabs()
    expect(snapshot.tabs).toHaveLength(1)
    expect(activeTarget(snapshot)).toEqual({ site: "newtab" })
  })

  it("opens, focuses and closes tabs, falling back to a fresh New Tab", () => {
    let snapshot = createTabs()
    snapshot = openTab(snapshot, zoomail)
    snapshot = openTab(snapshot, { site: "playcash", path: "/cashout" })
    expect(snapshot.tabs).toHaveLength(3)
    expect(activeTarget(snapshot)).toEqual({ site: "playcash", path: "cashout" })

    const middle = snapshot.tabs[1]
    expect(middle).toBeDefined()
    snapshot = closeTab(snapshot, middle?.id ?? "")
    expect(snapshot.tabs).toHaveLength(2)

    for (const tab of snapshot.tabs) snapshot = closeTab(snapshot, tab.id)
    expect(snapshot.tabs).toHaveLength(1)
    expect(activeTarget(snapshot)).toEqual({ site: "newtab" })
  })

  it("opens a background tab without stealing focus", () => {
    const snapshot = openTab(createTabs(), zoomail, false)
    expect(activeTarget(snapshot)).toEqual({ site: "newtab" })
    expect(snapshot.tabs).toHaveLength(2)
  })

  it("keeps per-tab history and drops the forward stack on a new navigation", () => {
    let snapshot = navigateTab(createTabs(), "tab_1", { site: "zoomail", path: "inbox" })
    snapshot = navigateTab(snapshot, "tab_1", { site: "zoomail", path: "inbox/email_2" })
    snapshot = goBack(snapshot, "tab_1")
    expect(activeTarget(snapshot)).toEqual({ site: "zoomail", path: "inbox" })
    snapshot = goForward(snapshot, "tab_1")
    expect(activeTarget(snapshot)).toEqual({ site: "zoomail", path: "inbox/email_2" })

    snapshot = goBack(snapshot, "tab_1")
    snapshot = navigateTab(snapshot, "tab_1", { site: "bank" })
    expect(activeTarget(snapshot)).toEqual({ site: "bank" })
    expect(goForward(snapshot, "tab_1")).toBe(snapshot)
  })

  it("ignores a navigation to the page already open instead of stacking duplicates", () => {
    let snapshot = navigateTab(createTabs(), "tab_1", zoomail)
    const same = navigateTab(snapshot, "tab_1", { site: "zoomail", path: "/" })
    expect(same).toBe(snapshot)
    snapshot = navigateTab(snapshot, "tab_1", { site: "zoomail", path: "inbox" })
    expect(tabTarget(snapshot.tabs[0]!).path).toBe("inbox")
  })

  it("reloads by bumping the nonce, not the history", () => {
    const before = createTabs()
    const after = reloadTab(before, "tab_1")
    expect(after.tabs[0]?.nonce).toBe(1)
    expect(tabTarget(after.tabs[0]!)).toEqual(tabTarget(before.tabs[0]!))
    expect(selectTab(after, "nope")).toBe(after)
  })
})

describe("tab persistence", () => {
  it("round-trips tabs, history and the active tab", () => {
    let snapshot = openTab(createTabs(), { site: "playcash", path: "cashout" })
    snapshot = navigateTab(snapshot, snapshot.tabs[0]!.id, zoomail)
    const restored = parseTabs(serializeTabs(snapshot), isSiteId)
    expect(restored.tabs.map((tab) => tab.history)).toEqual(snapshot.tabs.map((tab) => tab.history))
    expect(restored.activeId).toBe(snapshot.activeId)
  })

  it("rejects junk, unknown hosts and out-of-range cursors with one fresh New Tab", () => {
    const fresh = createTabs()
    expect(parseTabs("{not json", isSiteId)).toEqual(fresh)
    expect(parseTabs(JSON.stringify({ version: 1, tabs: [] }), isSiteId)).toEqual(fresh)
    expect(
      parseTabs(
        JSON.stringify({ activeId: "tab_1", tabs: [{ id: "tab_1", targets: [{ site: "myspace" }], index: 0 }] }),
        isSiteId,
      ),
    ).toEqual(fresh)
    expect(
      parseTabs(JSON.stringify({ activeId: "tab_1", tabs: [{ id: "tab_1", targets: [zoomail], index: 4 }] }), isSiteId),
    ).toEqual(fresh)
  })

  it("falls back to the first tab when the stored active id is gone", () => {
    const raw = JSON.stringify({ activeId: "tab_9", tabs: [{ id: "tab_1", targets: [zoomail], index: 0 }] })
    const restored = parseTabs(raw, isSiteId)
    expect(restored.activeId).toBe("tab_1")
    expect(activeTarget(restored)).toEqual(zoomail)
    const ids: SiteId[] = ["newtab", "zoomail"]
    expect(ids.every(isSiteId)).toBe(true)
  })
})
