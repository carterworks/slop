import { normalizeUrl } from "./url.ts"

export type TabId = number

export type Tab = {
  readonly id: TabId
  /** Visited URLs, oldest first. `index` points at the current one. */
  readonly history: readonly [string, ...string[]]
  readonly index: number
}

export type BrowserState = {
  readonly tabs: readonly [Tab, ...Tab[]]
  readonly activeTabId: TabId
  readonly nextTabId: TabId
  readonly panel: "none" | "farmhand"
}

export const HOME_URL = "http://start.wayfarer/"

export type BrowserCommand =
  | {
      readonly type: "navigate"
      readonly tabId: TabId
      readonly url: string
      readonly replace?: boolean
    }
  | { readonly type: "go"; readonly tabId: TabId; readonly delta: number }
  | { readonly type: "openTab"; readonly url: string; readonly background?: boolean }
  | { readonly type: "closeTab"; readonly tabId: TabId }
  | { readonly type: "activateTab"; readonly tabId: TabId }
  | { readonly type: "setPanel"; readonly panel: BrowserState["panel"] }

export const initialBrowser = (): BrowserState => ({
  tabs: [{ id: 1, history: [HOME_URL], index: 0 }],
  activeTabId: 1,
  nextTabId: 2,
  panel: "none",
})

export const currentUrl = (tab: Tab): string => tab.history[tab.index] ?? tab.history[0]

export const activeTab = (b: BrowserState): Tab =>
  b.tabs.find((t) => t.id === b.activeTabId) ?? b.tabs[0]

const MAX_HISTORY = 50
const MAX_TABS = 12

function mapTab(b: BrowserState, id: TabId, f: (t: Tab) => Tab): BrowserState {
  const tabs = b.tabs.map((t) => (t.id === id ? f(t) : t)) as unknown as BrowserState["tabs"]
  return { ...b, tabs }
}

export function reduceBrowser(b: BrowserState, cmd: BrowserCommand): BrowserState {
  switch (cmd.type) {
    case "navigate": {
      const url = normalizeUrl(cmd.url)
      return mapTab(b, cmd.tabId, (t) => {
        if (currentUrl(t) === url) return t
        if (cmd.replace) {
          const history = t.history.map((h, i) =>
            i === t.index ? url : h,
          ) as unknown as Tab["history"]
          return { ...t, history }
        }
        const kept = t.history.slice(Math.max(0, t.index + 2 - MAX_HISTORY), t.index + 1)
        const history = [...kept, url] as unknown as Tab["history"]
        return { ...t, history, index: history.length - 1 }
      })
    }
    case "go":
      return mapTab(b, cmd.tabId, (t) => ({
        ...t,
        index: Math.max(0, Math.min(t.history.length - 1, t.index + cmd.delta)),
      }))
    case "openTab": {
      if (b.tabs.length >= MAX_TABS) {
        return reduceBrowser(b, { type: "navigate", tabId: b.activeTabId, url: cmd.url })
      }
      const tab: Tab = { id: b.nextTabId, history: [normalizeUrl(cmd.url)], index: 0 }
      return {
        ...b,
        tabs: [...b.tabs, tab],
        nextTabId: b.nextTabId + 1,
        activeTabId: cmd.background ? b.activeTabId : tab.id,
      }
    }
    case "closeTab": {
      const remaining = b.tabs.filter((t) => t.id !== cmd.tabId)
      const [first, ...rest] = remaining
      if (!first) {
        return {
          ...b,
          tabs: [{ id: b.nextTabId, history: [HOME_URL], index: 0 }],
          activeTabId: b.nextTabId,
          nextTabId: b.nextTabId + 1,
        }
      }
      const closedIndex = b.tabs.findIndex((t) => t.id === cmd.tabId)
      const neighbour = remaining[Math.max(0, closedIndex - 1)] ?? first
      return {
        ...b,
        tabs: [first, ...rest],
        activeTabId: b.activeTabId === cmd.tabId ? neighbour.id : b.activeTabId,
      }
    }
    case "activateTab":
      return b.tabs.some((t) => t.id === cmd.tabId) ? { ...b, activeTabId: cmd.tabId } : b
    case "setPanel":
      return { ...b, panel: cmd.panel }
  }
}
