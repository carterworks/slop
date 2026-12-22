/**
 * The debug panel is on in dev builds and off in production builds, unless
 * localStorage DEBUG_KEY says otherwise ("1" on, "0" off). Phones can't easily
 * edit localStorage, so `?debug=1` and `?debug=0` set it; both then drop the
 * parameter from the address bar.
 */
export const DEBUG_KEY = "farm-gaming:debug"

export function debugEnabled(
  loc: Location = location,
  storage: Storage = localStorage,
  onByDefault: boolean = import.meta.env.DEV,
): boolean {
  const flag = new URLSearchParams(loc.search).get("debug")
  if (flag === "1" || flag === "0") {
    storage.setItem(DEBUG_KEY, flag)
    dropParam(loc, "debug")
  }
  const stored = storage.getItem(DEBUG_KEY)
  return stored === null ? onByDefault : stored === "1"
}

/** Stored as "0" rather than removed, so a dev build doesn't turn it back on. */
export function disableDebug(storage: Storage = localStorage) {
  storage.setItem(DEBUG_KEY, "0")
}

/** `?scenario=<id>` loads a scenario at startup (debug panel on only), then leaves the URL. */
export function takeScenarioParam(loc: Location = location): string | null {
  const params = new URLSearchParams(loc.search)
  const id = params.get("scenario")
  if (id === null) return null
  dropParam(loc, "scenario")
  return id
}

/** Removes one query parameter, leaving the rest as typed (URLSearchParams turns "?fast" into "?fast="). */
function dropParam(loc: Location, name: string) {
  const kept = loc.search
    .slice(1)
    .split("&")
    .filter((part) => part !== "" && decodeURIComponent(part.split("=")[0] ?? "") !== name)
  history.replaceState(
    null,
    "",
    `${loc.pathname}${kept.length ? `?${kept.join("&")}` : ""}${loc.hash}`,
  )
}
