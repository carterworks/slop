import { Show } from "solid-js"
import { Browser } from "./shell/browser.tsx"
import { bootError, ready, view } from "./state/game.ts"

export function App() {
  return (
    <Show when={view()} fallback={<BootScreen />}>
      <Browser />
    </Show>
  )
}

function BootScreen() {
  return (
    <div class="boot">
      <div class="boot-window">
        <div class="boot-bar-dots" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
        <div class="boot-logo">
          <span aria-hidden="true">◉</span> Click Farm
        </div>
        <Show
          when={bootError()}
          fallback={
            <>
              <div class="boot-progress" aria-hidden="true">
                <span />
              </div>
              <p>{ready() ? "Warming up the engagement units…" : "Booting the engagement units…"}</p>
            </>
          }
        >
          {(error) => (
            <>
              <p class="boot-error">The farm failed to start.</p>
              <pre class="console console-error">{error()}</pre>
              <button class="btn" onClick={() => location.reload()}>
                Reload
              </button>
            </>
          )}
        </Show>
      </div>
    </div>
  )
}
