import { createMemo, Show } from "solid-js"
import type { SiteProps } from "../../shell/types.ts"
import { Icon } from "../../components/icons.tsx"
import { formatMoney, formatNumber } from "../../format.ts"
import { view } from "../../state/game.ts"
import { Instances } from "./instances.tsx"
import { Overview } from "./overview.tsx"
import { Scripts } from "./scripts.tsx"
// oxlint-disable-next-line import/no-unassigned-import -- Vite bundles the stylesheet; there is no value to bind.
import "./dashboard.css"

function segmentsOf(path: string): string[] {
  return path
    .split("?")[0]!
    .split("/")
    .map((segment) => segment.trim())
    .filter(Boolean)
}

export function DashboardSite(props: SiteProps) {
  const segments = createMemo(() => segmentsOf(props.path))
  const page = createMemo(() => {
    const first = segments()[0]
    return first === "instances" || first === "scripts" ? first : "overview"
  })
  const param = () => segments()[1] ?? null
  const go = (path: string) => props.navigate({ site: "autotap", path })
  const openShop = (path = "") => props.openTab({ site: "autotap-shop", path })
  const openPlayCash = () => props.openTab({ site: "playcash" })

  const instances = () => (view()?.devices ?? []).filter((device) => device.id !== "personal")

  return (
    <div class="site-autotap" data-testid="site-autotap">
      <header class="at-top">
        <div class="at-top-inner">
          <button class="at-brand" onClick={() => go("")} aria-label="AutoTap home">
            <span class="at-logo">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
                <path
                  d="M13.5 3 5 14h5.2L9.8 21 19 9.6h-5.6z"
                  fill="currentColor"
                  stroke="currentColor"
                  stroke-width="0.8"
                  stroke-linejoin="round"
                />
              </svg>
            </span>
            <span class="at-brand-text">
              <strong>AutoTap</strong>
              <small>Pro · v6.6.6</small>
            </span>
          </button>

          <nav class="at-nav" aria-label="Dashboard sections">
            <button
              class={["at-nav-item", { active: page() === "overview" }]}
              onClick={() => go("")}
              data-testid="autotap-nav-overview"
              aria-current={page() === "overview" ? "page" : undefined}
            >
              Overview
            </button>
            <button
              class={["at-nav-item", { active: page() === "instances" }]}
              onClick={() => go("instances")}
              data-testid="autotap-nav-instances"
              aria-current={page() === "instances" ? "page" : undefined}
            >
              Instances
              <span class="at-nav-count">{formatNumber(instances().length)}</span>
            </button>
            <button
              class={["at-nav-item", { active: page() === "scripts" }]}
              onClick={() => go("scripts")}
              data-testid="autotap-nav-scripts"
              aria-current={page() === "scripts" ? "page" : undefined}
            >
              Scripts
              <span class="at-nav-count">{formatNumber(view()?.programs.length ?? 0)}</span>
            </button>
          </nav>

          <div class="at-balances" aria-label="Balances">
            <span class="at-balance">
              <small>bank</small>
              <strong data-testid="autotap-bank">{formatMoney(view()?.cash ?? 0)}</strong>
            </span>
            <span class="at-balance">
              <small>playcash</small>
              <strong data-testid="autotap-playcash">{formatMoney(view()?.siteBalance ?? 0)}</strong>
            </span>
            <button
              class="at-icon-btn at-shop-link"
              onClick={() => openShop("market")}
              aria-label="Open the AutoTap shop"
            >
              <Icon name="store" size={16} />
            </button>
          </div>
        </div>
      </header>

      <main class="at-body">
        <Show when={view()} fallback={<p class="at-muted at-loading">Starting AutoTap…</p>}>
          <Show when={page() === "overview"}>
            <Overview go={go} openShop={openShop} openPlayCash={openPlayCash} />
          </Show>
          <Show when={page() === "instances"}>
            <Instances deviceId={param()} go={go} openShop={openShop} />
          </Show>
          <Show when={page() === "scripts"}>
            <Scripts programId={param()} go={go} openShop={openShop} />
          </Show>
        </Show>
      </main>
    </div>
  )
}
