/**
 * Simulated URLs. Every site is reached over "http://host/path?query".
 * Anything the user types is coerced into that shape; unknown hosts are
 * still valid URLs and render the browser's "server not found" page.
 */
export type SimUrl = {
  readonly host: string
  readonly path: string
  readonly search: string
  readonly secure: boolean
}

export function parseUrl(raw: string): SimUrl {
  const text = raw.trim()
  const withScheme = /^[a-z]+:\/\//i.test(text) ? text : `http://${text}`
  try {
    const u = new URL(withScheme)
    return {
      host: u.hostname.toLowerCase().replace(/^www\./, ""),
      path: u.pathname || "/",
      search: u.search,
      secure: u.protocol === "https:",
    }
  } catch {
    return {
      host: "search.fetch.com",
      path: "/",
      search: `?q=${encodeURIComponent(text)}`,
      secure: false,
    }
  }
}

export const formatUrl = (u: SimUrl) =>
  `${u.secure ? "https" : "http"}://${u.host}${u.path}${u.search}`

/** Looks like a hostname or URL rather than a search query. */
export const looksLikeUrl = (text: string) => {
  const t = text.trim()
  return /^[a-z]+:\/\//i.test(t) || (/^[^\s]+\.[a-z0-9]{2,}(\/.*)?$/i.test(t) && !t.includes(" "))
}

/** Hosts that only speak https, like HSTS: typing http:// upgrades. */
export const HTTPS_ONLY = new Set([
  "omnivore.com",
  "mail.omnivore.com",
  "bank.omnivore.com",
  "the.internet",
])

export function normalizeUrl(raw: string): string {
  if (!looksLikeUrl(raw)) {
    return `http://search.fetch.com/?q=${encodeURIComponent(raw.trim())}`
  }
  const u = parseUrl(raw)
  return formatUrl(HTTPS_ONLY.has(u.host) ? { ...u, secure: true } : u)
}

export const sameSite = (a: string, b: string) => parseUrl(a).host === parseUrl(b).host
