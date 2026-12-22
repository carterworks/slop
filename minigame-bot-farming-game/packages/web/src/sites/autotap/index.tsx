import { lazy } from "solid-js"
import type { SiteDef } from "../../shell/types.ts"

const DashboardSite = lazy(() => import("./dashboard.tsx"), { export: "DashboardSite" })

function titleFor(path: string): string {
  const [first, second] = path
    .split("?")[0]!
    .replace(/^\/+|\/+$/g, "")
    .split("/")
  if (first === "instances") return second ? `Instance ${second} · AutoTap Pro` : "Instances · AutoTap Pro"
  if (first === "scripts") return second ? "Editor · AutoTap Pro" : "Scripts · AutoTap Pro"
  return "AutoTap Pro — Overview"
}

export const site: SiteDef = {
  id: "autotap",
  host: "autotap://dashboard",
  title: titleFor,
  secure: true,
  favicon: () => (
    <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <rect width="16" height="16" rx="3.5" fill="#e2510a" />
      <path d="M9.4 2.6 4.6 9.1h3.1L7.3 13.4l4.1-6.6H8.2z" fill="#fff8f3" />
    </svg>
  ),
  reachable: (view) => view.account.extension,
  component: DashboardSite,
}
