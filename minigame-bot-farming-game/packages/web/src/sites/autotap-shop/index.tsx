import { lazy } from "solid-js"
import type { SiteDef } from "../../shell/types.ts"

const ShopSite = lazy(() => import("./shop.tsx"), { export: "ShopSite" })

const TITLES: Record<string, string> = {
  "": "AutoTap Pro v6.6.6 :: vendor d3fin1tely_l3git",
  market: "the market :: autotap.onion",
  hardware: "hardware :: autotap.onion",
  functions: "functions :: autotap.onion",
  plans: "plans :: autotap.onion",
  scripts: "script engine :: autotap.onion",
  proxies: "proxies :: autotap.onion",
  identities: "identities :: autotap.onion",
}

function titleFor(path: string): string {
  const key = path
    .split("?")[0]!
    .replace(/^\/+|\/+$/g, "")
    .toLowerCase()
  return TITLES[key] ?? TITLES[""]!
}

export const site: SiteDef = {
  id: "autotap-shop",
  host: "autotap.onion",
  title: titleFor,
  secure: false,
  favicon: () => (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <rect width="16" height="16" rx="2" fill="#060908" />
      <path
        d="M8 2.6c2.6 0 4.6 2.1 4.6 4.8 0 3.2-2.9 5.1-4.6 6-1.7-.9-4.6-2.8-4.6-6C3.4 4.7 5.4 2.6 8 2.6z"
        fill="#46f39a"
        opacity="0.9"
      />
      <path d="M8 6v3.4M8 11.2h.01" stroke="#060908" stroke-width="1.3" stroke-linecap="round" />
    </svg>
  ),
  reachable: (view) => view.bookmarks.includes("autotap-shop"),
  component: ShopSite,
}
