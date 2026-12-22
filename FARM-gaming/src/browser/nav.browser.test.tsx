import { cleanup, render } from "@testing-library/react"
import { afterEach, expect, it } from "vitest"
import { createApp, type App } from "../app/app.ts"
import { AppProvider } from "../app/context.tsx"
import { memoryPersistence } from "../world/store.ts"
import { SimLink, TabRouter } from "./nav.tsx"

let app: App | null = null
afterEach(() => {
  cleanup()
  app?.dispose()
  app = null
})

it("middle-click opens a sim tab, never a real browser tab", () => {
  app = createApp({ persistence: memoryPersistence(), latencyScale: 0 })
  const tabId = app.store.getState().browser.tabs[0]!.id
  const view = render(
    <AppProvider app={app}>
      <TabRouter tabId={tabId} url="http://start.wayfarer/" setStatus={() => {}}>
        <SimLink href="http://omnivore.com/">Omnivore</SimLink>
      </TabRouter>
    </AppProvider>,
  )
  const link = view.getByRole("link", { name: "Omnivore" })
  const middle = new MouseEvent("auxclick", { button: 1, bubbles: true, cancelable: true })
  link.dispatchEvent(middle)
  expect(middle.defaultPrevented).toBe(true)
  const tabs = app.store.getState().browser.tabs
  expect(tabs).toHaveLength(2)
})
