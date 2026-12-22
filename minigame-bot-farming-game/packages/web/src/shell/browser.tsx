import { createEffect, createSignal, For, onSettled, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import { Toast, ToastAction, ToastClose, ToastDescription, ToastRegion, ToastTitle } from "@ui-sdk/solid/toast"
import { Icon } from "../components/icons.tsx"
import { dismissSaveRecovery, downloadSaveBackup, saveRecovery, simError } from "../state/game.ts"
import { createMediaQuery, MOBILE_QUERY } from "./media.ts"
import { MobileBar } from "./mobile-bar.tsx"
import { installEventFeedback } from "./feedback.ts"
import { SiteHost } from "./site-host.tsx"
import { TabStrip } from "./tab-strip.tsx"
import { AddressRow } from "./toolbar.tsx"
import { activeTab, activeTarget, closeTab, newTab, tabs } from "./tabs.ts"
import { type BrowserTab } from "./tabs-model.ts"
import { sites } from "../sites/registry.ts"
// oxlint-disable-next-line import/no-unassigned-import -- Vite bundles the shell stylesheet; there is no value to bind.
import "./browser.css"

export function Browser(): JSX.Element {
  const mobile = createMediaQuery(MOBILE_QUERY)

  onSettled(() => installEventFeedback())
  onSettled(() => installShortcuts())

  createEffect(
    () => activeTarget(),
    (target) => {
      const def = sites[target.site]
      document.title = `${def.title(target.path ?? "")} — Click Farm`
    },
  )

  return (
    <div class="browser" data-layout={mobile() ? "mobile" : "desktop"} data-testid="browser">
      <Show when={!mobile()}>
        <header class="browser-chrome" data-testid="browser-chrome">
          <TabStrip />
          <AddressRow />
        </header>
      </Show>

      <div class="browser-notices">
        <Show when={saveRecovery()}>
          {(message) => (
            <output class="browser-notice" data-testid="save-recovery">
              <span>{message()}</span>
              <button class="btn" onClick={downloadSaveBackup} data-testid="download-backup">
                Download backup
              </button>
              <button class="chrome-btn" onClick={dismissSaveRecovery} aria-label="Dismiss">
                <Icon name="close" size={14} />
              </button>
            </output>
          )}
        </Show>
        <Show when={simError()}>
          {(message) => (
            <div class="browser-notice browser-notice-error" role="alert" data-testid="sim-error">
              <span>The simulation stopped: {message()}</span>
              <button class="btn btn-danger" onClick={() => location.reload()}>
                Reload
              </button>
            </div>
          )}
        </Show>
      </div>

      <main class="browser-viewport" data-testid="page">
        <For each={tabs()} keyed={(tab) => tab.id}>
          {(tab) => <TabPage tab={tab()} active={tab().id === activeTab().id} />}
        </For>
      </main>

      <Show when={mobile()}>
        <MobileBar />
      </Show>

      <ToastRegion class="browser-toasts">
        {(toast) => (
          <Toast class="browser-toast" data-type={toast.type}>
            <span class="browser-toast-icon" aria-hidden="true">
              <Icon
                name={
                  toast.type === "success"
                    ? "check"
                    : toast.type === "error" || toast.type === "warning"
                      ? "alert"
                      : "spark"
                }
                size={14}
              />
            </span>
            <div class="browser-toast-copy">
              <ToastTitle />
              <ToastDescription />
            </div>
            <Show when={toast.action !== undefined}>
              <ToastAction class="browser-toast-action" />
            </Show>
            <ToastClose class="browser-toast-close" aria-label="Dismiss">
              <Icon name="close" size={12} />
            </ToastClose>
          </Toast>
        )}
      </ToastRegion>
    </div>
  )
}

function TabPage(props: { tab: BrowserTab; active: boolean }) {
  const [visited, setVisited] = createSignal(props.active)
  createEffect(
    () => props.active,
    (active) => {
      if (active) setVisited(true)
    },
  )
  return (
    <div class="browser-page" hidden={!props.active}>
      <Show when={visited()} keyed>
        <Show when={`${props.tab.nonce}`} keyed>
          <SiteHost tab={props.tab} />
        </Show>
      </Show>
    </div>
  )
}

/** Browser-style shortcuts; they only fire when a site is not capturing the key itself. */
function installShortcuts(): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    const mod = event.metaKey || event.ctrlKey
    if (!mod) return
    const key = event.key.toLowerCase()
    if (key === "t") {
      event.preventDefault()
      newTab()
    } else if (key === "w") {
      event.preventDefault()
      const count = tabs().length
      if (count <= 1) return
      closeTab(activeTab().id)
    } else if (key === "l") {
      event.preventDefault()
      const input = document.querySelector<HTMLInputElement>('[data-testid="address-bar"]')
      input?.focus()
      input?.select()
    }
  }
  addEventListener("keydown", onKeyDown)
  return () => removeEventListener("keydown", onKeyDown)
}
