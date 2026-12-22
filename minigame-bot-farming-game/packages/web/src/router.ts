import type { SiteId, SiteTarget } from "./shell/types.ts"

export type AddressResult =
  | { readonly kind: "site"; readonly target: SiteTarget }
  | { readonly kind: "search"; readonly query: string }

const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i

/**
 * Turns whatever the player typed into a destination. Anything that is not one of the fake
 * hosts becomes a search on the New Tab page, which is also the browser's only error page.
 */
export function parseAddress(input: string, hosts: Readonly<Record<SiteId, string>>): AddressResult {
  const trimmed = input.trim().replace(SCHEME, "")
  if (trimmed === "") return { kind: "site", target: { site: "newtab" } }

  const slash = trimmed.search(/[/?#]/)
  const host = (slash === -1 ? trimmed : trimmed.slice(0, slash)).toLowerCase()
  const rest = slash === -1 ? "" : trimmed.slice(slash).replace(/^\/+/, "")

  for (const [site, siteHost] of Object.entries(hosts) as [SiteId, string][]) {
    if (siteHost.toLowerCase() !== host && site !== host) continue
    return { kind: "site", target: rest === "" ? { site } : { site, path: rest } }
  }
  return { kind: "search", query: trimmed }
}

/** What the address bar shows: host, a slash, then the site's path. */
export function formatAddress(host: string, path: string): string {
  return `${host}/${path}`
}

/** The same address as a browsable New Tab search URL. */
export function searchTarget(query: string): SiteTarget {
  return { site: "newtab", path: `search?q=${encodeURIComponent(query)}` }
}

/** Path → query value for the New Tab results page; null when the path is not a search. */
export function searchQuery(path: string): string | null {
  if (!path.startsWith("search")) return null
  const index = path.indexOf("?")
  const params = new URLSearchParams(index === -1 ? "" : path.slice(index + 1))
  return params.get("q") ?? ""
}
