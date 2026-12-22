import { Show } from "solid-js"
import { formatMoney, formatRate } from "../../format.ts"
import { view } from "../../state/game.ts"
import { openTab } from "../../shell/tabs.ts"
// oxlint-disable-next-line import/no-unassigned-import -- Vite bundles the stylesheet; there is no value to bind.
import "./dashboard.css"

/**
 * The toolbar popover the browser shell mounts next to the address bar. Compact on purpose:
 * it answers "is it running, and is it making money" without opening the dashboard.
 *
 * `onOpen` is optional because the shell may mount the popup before it can pass one; the
 * fallback opens the dashboard through the shell's own tab model.
 */
export function AutoTapPopup(props: { onOpen?: () => void }) {
  const instances = () => (view()?.devices ?? []).filter((device) => device.id !== "personal")
  const running = () => instances().filter((device) => device.status !== "off").length
  const openDashboard = () => {
    if (props.onOpen) props.onOpen()
    else openTab({ site: "autotap" })
  }

  return (
    <div class="site-autotap-popup" data-testid="autotap-popup">
      <Show when={view()} fallback={<p class="at-muted at-popup-loading">AutoTap is waking up…</p>}>
        {(data) => (
          <>
            <header class="at-popup-head">
              <span class="at-logo at-logo-sm">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" aria-hidden="true">
                  <path
                    d="M13.5 3 5 14h5.2L9.8 21 19 9.6h-5.6z"
                    fill="currentColor"
                    stroke="currentColor"
                    stroke-width="0.8"
                    stroke-linejoin="round"
                  />
                </svg>
              </span>
              <strong>AutoTap Pro</strong>
              <span class="at-popup-live" aria-label="Extension active" />
            </header>
            <dl class="at-popup-rows">
              <div>
                <dt>instances</dt>
                <dd>
                  {running()}/{instances().length} running
                </dd>
              </div>
              <div>
                <dt>earnings</dt>
                <dd>{formatRate(data().earningsPerMinute)}</dd>
              </div>
              <div>
                <dt>bank</dt>
                <dd>{formatMoney(data().cash)}</dd>
              </div>
              <div>
                <dt>playcash</dt>
                <dd>{formatMoney(data().siteBalance)}</dd>
              </div>
            </dl>
            <button
              class="at-btn at-btn-primary at-popup-open"
              onClick={openDashboard}
              data-testid="autotap-popup-open"
            >
              Open dashboard
            </button>
          </>
        )}
      </Show>
    </div>
  )
}
