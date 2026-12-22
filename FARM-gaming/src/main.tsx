import "@fontsource/dejavu-sans/400.css"
import "@fontsource/dejavu-sans/700.css"
import "@fontsource/pt-sans/400.css"
import "@fontsource/pt-sans/700.css"
import "@fontsource/comic-neue/400.css"
import "@fontsource/comic-neue/700.css"
import "./styles/global.css"
import { lazy, StrictMode, Suspense } from "react"
import { createRoot } from "react-dom/client"
import { createApp } from "./app/app.ts"
import { AppBoundary } from "./app/AppBoundary.tsx"
import { AppProvider } from "./app/context.tsx"
import { Browser } from "./browser/Browser.tsx"
import { debugEnabled, takeScenarioParam } from "./debug/flag.ts"
import { startVitals } from "./runtime/vitals.ts"
import { localPersistence } from "./world/store.ts"

const params = new URLSearchParams(location.search)
const latencyScale = params.has("fast") ? 0 : 1

const app = createApp({ persistence: localPersistence(), latencyScale })

if (import.meta.env.DEV || params.has("debug")) {
  Object.assign(globalThis, { __farm: app })
}
startVitals(app.traces)

// Off for players: the panel and its scenarios are a separate chunk loaded only when enabled.
const debug = debugEnabled()
const DebugPanel = debug ? lazy(() => import("./debug/DebugPanel.tsx")) : null
const scenario = debug ? takeScenarioParam() : null
if (scenario) {
  const { isScenarioId } = await import("./debug/scenarios.ts")
  const { loadScenario } = await import("./debug/actions.ts")
  if (isScenarioId(scenario)) loadScenario(app.store, scenario, app.store.now())
  else console.warn(`unknown scenario "${scenario}"`)
}

const root = document.getElementById("root")
if (!root) throw new Error("missing #root")

createRoot(root).render(
  <StrictMode>
    <AppBoundary>
      <AppProvider app={app}>
        <Browser />
        {DebugPanel ? (
          <Suspense fallback={null}>
            <DebugPanel />
          </Suspense>
        ) : null}
      </AppProvider>
    </AppBoundary>
  </StrictMode>,
)
