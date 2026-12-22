import { lazy } from "solid-js"
import type { SiteDef } from "../../shell/types.ts"

const BankSite = lazy(() => import("./bank.tsx"), { export: "BankSite" })

const TITLES: Record<string, string> = {
  "": "Accounts · Neighborly Bank & Trust",
  statements: "Statements · Neighborly Bank & Trust",
  security: "Security · Neighborly Bank & Trust",
  contact: "Contact · Neighborly Bank & Trust",
}

function titleFor(path: string): string {
  const key = path
    .split("?")[0]!
    .replace(/^\/+|\/+$/g, "")
    .toLowerCase()
  return TITLES[key] ?? TITLES[""]!
}

export const site: SiteDef = {
  id: "bank",
  host: "neighborly.bank",
  title: titleFor,
  secure: true,
  favicon: () => (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <rect width="16" height="16" rx="2" fill="#16283f" />
      <path d="M8 3.4 13 5.6v3.1c0 2.4-2 3.9-5 4.9-3-1-5-2.5-5-4.9V5.6z" fill="#f4efe1" />
      <circle cx="8" cy="7.6" r="1.1" fill="#7c1f2c" />
      <path d="M8 8.6v2.1" stroke="#7c1f2c" stroke-width="1" stroke-linecap="round" />
    </svg>
  ),
  reachable: (view) => view.bookmarks.includes("bank"),
  component: BankSite,
}
