import { dynamicComponent, Loading, Show } from "solid-js"
import { view } from "../state/game.ts"
import { sites } from "../sites/registry.ts"
import { DnsError } from "./dns-error.tsx"
import { navigateTabTo, openTab } from "./tabs.ts"
import { tabTarget, type BrowserTab } from "./tabs-model.ts"
import type { SiteId } from "./types.ts"

/** One tab's page: the registered site component, its Loading boundary and the DNS error page. */
export function SiteHost(props: { tab: BrowserTab }) {
  const target = () => tabTarget(props.tab)
  const def = () => sites[target().site]
  const path = () => target().path ?? ""
  const reachable = () => {
    const current = view()
    return current !== null && def().reachable(current)
  }
  const Site = dynamicComponent(() => def().component)

  return (
    <Show when={reachable()} fallback={<DnsError host={def().host} path={path()} navigate={navigate} />}>
      <Loading on={def().id} fallback={<PageLoading />}>
        <Site path={path()} navigate={navigate} openTab={openNewTab} faviconFor={faviconFor} />
      </Loading>
    </Show>
  )

  function navigate(next: Parameters<typeof navigateTabTo>[1]): void {
    navigateTabTo(props.tab.id, next)
  }

  function openNewTab(next: Parameters<typeof openTab>[0]): void {
    openTab(next)
  }

  function faviconFor(site: SiteId) {
    return sites[site].favicon()
  }
}

function PageLoading() {
  return (
    <div class="page-loading" aria-hidden="true">
      <span class="page-loading-bar" />
    </div>
  )
}
