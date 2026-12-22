import type { SiteId, SiteTarget } from "./types.ts"

/** Per-tab history, like a browser: a stack with a cursor, and a reload counter. */
export interface BrowserTab {
  readonly id: string
  readonly history: readonly SiteTarget[]
  readonly index: number
  /** Bumped by reload so the shell remounts the site fresh. */
  readonly nonce: number
}

export interface TabsSnapshot {
  readonly tabs: readonly BrowserTab[]
  readonly activeId: string
}

export const NEW_TAB_TARGET: SiteTarget = { site: "newtab" }

const HISTORY_LIMIT = 50

export function sameTarget(a: SiteTarget, b: SiteTarget): boolean {
  return a.site === b.site && (a.path ?? "") === (b.path ?? "")
}

export function normalizeTarget(target: SiteTarget): SiteTarget {
  const path = (target.path ?? "").replace(/^\/+/, "").replace(/\/+$/, "")
  return path === "" ? { site: target.site } : { site: target.site, path }
}

function nextTabId(tabs: readonly BrowserTab[]): string {
  let max = 0
  for (const tab of tabs) {
    const number = Number.parseInt(tab.id.slice("tab_".length), 10)
    if (Number.isFinite(number) && number > max) max = number
  }
  return `tab_${max + 1}`
}

function replaceTab(snapshot: TabsSnapshot, tab: BrowserTab): TabsSnapshot {
  return {
    tabs: snapshot.tabs.map((candidate) => (candidate.id === tab.id ? tab : candidate)),
    activeId: snapshot.activeId,
  }
}

export function createTabs(target: SiteTarget = NEW_TAB_TARGET): TabsSnapshot {
  const tab: BrowserTab = { id: "tab_1", history: [normalizeTarget(target)], index: 0, nonce: 0 }
  return { tabs: [tab], activeId: tab.id }
}

export function findTab(snapshot: TabsSnapshot, id: string): BrowserTab | undefined {
  return snapshot.tabs.find((tab) => tab.id === id)
}

/** The active tab; a snapshot always keeps at least one tab, so this is total. */
export function activeTab(snapshot: TabsSnapshot): BrowserTab {
  return findTab(snapshot, snapshot.activeId) ?? (snapshot.tabs[0] as BrowserTab)
}

export function tabTarget(tab: BrowserTab): SiteTarget {
  return tab.history[tab.index] ?? NEW_TAB_TARGET
}

export function activeTarget(snapshot: TabsSnapshot): SiteTarget {
  return tabTarget(activeTab(snapshot))
}

export function canGoBack(tab: BrowserTab): boolean {
  return tab.index > 0
}

export function canGoForward(tab: BrowserTab): boolean {
  return tab.index < tab.history.length - 1
}

export function openTab(snapshot: TabsSnapshot, target: SiteTarget, focus = true): TabsSnapshot {
  const tab: BrowserTab = {
    id: nextTabId(snapshot.tabs),
    history: [normalizeTarget(target)],
    index: 0,
    nonce: 0,
  }
  return { tabs: [...snapshot.tabs, tab], activeId: focus ? tab.id : snapshot.activeId }
}

export function selectTab(snapshot: TabsSnapshot, id: string): TabsSnapshot {
  return findTab(snapshot, id) === undefined ? snapshot : { ...snapshot, activeId: id }
}

export function closeTab(snapshot: TabsSnapshot, id: string): TabsSnapshot {
  const removedAt = snapshot.tabs.findIndex((tab) => tab.id === id)
  if (removedAt === -1) return snapshot
  const tabs = snapshot.tabs.filter((tab) => tab.id !== id)
  if (tabs.length === 0) return createTabs()
  if (snapshot.activeId !== id) return { tabs, activeId: snapshot.activeId }
  // Focus the next tab to the right, else the last one left, like browsers do.
  const neighbor = tabs[Math.min(removedAt, tabs.length - 1)] as BrowserTab
  return { tabs, activeId: neighbor.id }
}

export function navigateTab(snapshot: TabsSnapshot, id: string, target: SiteTarget): TabsSnapshot {
  const tab = findTab(snapshot, id)
  if (tab === undefined) return snapshot
  const next = normalizeTarget(target)
  if (sameTarget(tabTarget(tab), next)) return snapshot
  const history = [...tab.history.slice(0, tab.index + 1), next].slice(-HISTORY_LIMIT)
  return replaceTab(snapshot, { ...tab, history, index: history.length - 1 })
}

export function goBack(snapshot: TabsSnapshot, id: string): TabsSnapshot {
  const tab = findTab(snapshot, id)
  if (tab === undefined || !canGoBack(tab)) return snapshot
  return replaceTab(snapshot, { ...tab, index: tab.index - 1 })
}

export function goForward(snapshot: TabsSnapshot, id: string): TabsSnapshot {
  const tab = findTab(snapshot, id)
  if (tab === undefined || !canGoForward(tab)) return snapshot
  return replaceTab(snapshot, { ...tab, index: tab.index + 1 })
}

export function reloadTab(snapshot: TabsSnapshot, id: string): TabsSnapshot {
  const tab = findTab(snapshot, id)
  return tab === undefined ? snapshot : replaceTab(snapshot, { ...tab, nonce: tab.nonce + 1 })
}

// ---------------------------------------------------------------------------------------
// Persistence: "clickfarm.tabs.v1"
// ---------------------------------------------------------------------------------------

interface StoredTab {
  readonly id: string
  readonly targets: readonly SiteTarget[]
  readonly index: number
}

export function serializeTabs(snapshot: TabsSnapshot): string {
  const tabs: StoredTab[] = snapshot.tabs.map((tab) => ({ id: tab.id, targets: tab.history, index: tab.index }))
  return JSON.stringify({ version: 1, activeId: snapshot.activeId, tabs })
}

function isTarget(value: unknown, isSite: (candidate: string) => candidate is SiteId): value is SiteTarget {
  if (typeof value !== "object" || value === null) return false
  const target = value as { site?: unknown; path?: unknown }
  if (typeof target.site !== "string" || !isSite(target.site)) return false
  return target.path === undefined || typeof target.path === "string"
}

/** Anything unreadable falls back to one fresh New Tab, so a stale save can't wedge the browser. */
export function parseTabs(raw: string | null, isSite: (candidate: string) => candidate is SiteId): TabsSnapshot {
  if (raw === null) return createTabs()
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return createTabs()
  }
  if (typeof parsed !== "object" || parsed === null) return createTabs()
  const data = parsed as { activeId?: unknown; tabs?: unknown }
  if (!Array.isArray(data.tabs) || data.tabs.length === 0) return createTabs()

  const tabs: BrowserTab[] = []
  for (const entry of data.tabs) {
    if (typeof entry !== "object" || entry === null) return createTabs()
    const stored = entry as { id?: unknown; targets?: unknown; index?: unknown }
    if (typeof stored.id !== "string" || !Array.isArray(stored.targets) || stored.targets.length === 0)
      return createTabs()
    if (!stored.targets.every((target) => isTarget(target, isSite))) return createTabs()
    if (typeof stored.index !== "number" || !Number.isInteger(stored.index)) return createTabs()
    if (stored.index < 0 || stored.index >= stored.targets.length) return createTabs()
    if (tabs.some((tab) => tab.id === stored.id)) return createTabs()
    tabs.push({
      id: stored.id,
      history: (stored.targets as readonly SiteTarget[]).map(normalizeTarget),
      index: stored.index,
      nonce: 0,
    })
  }
  const activeId =
    typeof data.activeId === "string" && tabs.some((tab) => tab.id === data.activeId)
      ? data.activeId
      : (tabs[0] as BrowserTab).id
  return { tabs, activeId }
}
