import { Icon } from "../components/icons.tsx"
import type { SiteTarget } from "./types.ts"

/** The browser's fake failure page; also what an unreachable plot site shows. */
export function DnsError(props: { host: string; path: string; navigate: (target: SiteTarget) => void }) {
  return (
    <div class="dns-error" data-testid="dns-error">
      <div class="dns-error-mark" aria-hidden="true">
        <Icon name="alert" size={30} />
      </div>
      <h1>This site can’t be reached</h1>
      <p class="dns-error-host">
        {props.host}
        {props.path === "" ? "" : `/${props.path}`} took too long to respond.
      </p>
      <p class="dns-error-code">DNS_PROBE_FINISHED_NXDOMAIN</p>
      <div class="dns-error-actions">
        <button class="btn" onClick={() => location.reload()} data-testid="dns-reload">
          Reload
        </button>
        <button class="btn btn-primary" onClick={() => props.navigate({ site: "newtab" })} data-testid="dns-newtab">
          New Tab
        </button>
      </div>
    </div>
  )
}
