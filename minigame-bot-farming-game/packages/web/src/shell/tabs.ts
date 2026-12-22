import { createSignal } from "solid-js"
import {
  activeTab as pickActiveTab,
  activeTarget as pickActiveTarget,
  canGoBack,
  canGoForward,
  closeTab as modelCloseTab,
  createTabs,
  goBack as modelGoBack,
  goForward as modelGoForward,
  navigateTab,
  openTab as modelOpenTab,
  parseTabs,
  reloadTab,
  sameTarget,
  selectTab as modelSelectTab,
  serializeTabs,
  tabTarget,
  type BrowserTab,
  type TabsSnapshot,
} from "./tabs-model.ts"
import { isSiteId, type SiteTarget } from "./types.ts"

export const TABS_KEY = "clickfarm.tabs.v1"

function load(): TabsSnapshot {
  try {
    return parseTabs(localStorage.getItem(TABS_KEY), isSiteId)
  } catch {
    return createTabs()
  }
}

const [snapshot, setSnapshot] = createSignal<TabsSnapshot>(load())
export const [tabSwitcherOpen, setTabSwitcherOpen] = createSignal(false)

function commit(next: TabsSnapshot): void {
  setSnapshot(next)
  try {
    localStorage.setItem(TABS_KEY, serializeTabs(next))
  } catch {
    // Storage blocked: the session still works, it just won't restore.
  }
}

export const tabs = (): readonly BrowserTab[] => snapshot().tabs
export const activeTab = (): BrowserTab => pickActiveTab(snapshot())
export const activeTarget = (): SiteTarget => pickActiveTarget(snapshot())
export const activePath = (): string => activeTarget().path ?? ""
export const canBack = (): boolean => canGoBack(activeTab())
export const canForward = (): boolean => canGoForward(activeTab())

export function openTab(target: SiteTarget, focus = true): string {
  const next = modelOpenTab(snapshot(), target, focus)
  commit(next)
  return next.activeId
}

export function newTab(): void {
  openTab({ site: "newtab" })
}

export function closeTab(id: string): void {
  commit(modelCloseTab(snapshot(), id))
}

export function selectTab(id: string): void {
  commit(modelSelectTab(snapshot(), id))
}

export function navigate(target: SiteTarget): void {
  const tab = activeTab()
  if (sameTarget(tabTarget(tab), target)) {
    // Clicking the tab you are already on reloads it, like a browser.
    commit(reloadTab(snapshot(), tab.id))
    return
  }
  commit(navigateTab(snapshot(), tab.id, target))
}

export function navigateTabTo(id: string, target: SiteTarget): void {
  commit(navigateTab(snapshot(), id, target))
}

export function goBack(): void {
  commit(modelGoBack(snapshot(), activeTab().id))
}

export function goForward(): void {
  commit(modelGoForward(snapshot(), activeTab().id))
}

export function reload(): void {
  commit(reloadTab(snapshot(), activeTab().id))
}

/** Story progress can lock a site again only after a reset; forget tabs pointing at dead hosts. */
export function tabsTo(target: SiteTarget): string {
  return openTab(target)
}

export function resetTabs(): void {
  commit(createTabs())
}
