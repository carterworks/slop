import { cleanup, render } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { afterEach, expect, it } from "vitest"
import { createApp, type App } from "../app/app.ts"
import { AppProvider } from "../app/context.tsx"
import { memoryPersistence } from "../world/store.ts"
import DebugPanel from "./DebugPanel.tsx"

let app: App | null = null

afterEach(() => {
  cleanup()
  app?.dispose()
  app = null
})

it("jumps to a scenario and reports it", async () => {
  app = createApp({ persistence: memoryPersistence(), latencyScale: 0 })
  const view = render(
    <AppProvider app={app}>
      <DebugPanel />
    </AppProvider>,
  )
  const user = userEvent.setup()
  await user.click(view.getByRole("button", { name: "Open debug panel" }))
  expect(view.getByText("no account")).toBeTruthy()
  await user.click(view.getByRole("button", { name: /FARMhand installed/ }))
  expect((await view.findByRole("status")).textContent).toMatch(/Loaded farmer/)
  expect(app.store.getState().profile?.farm?.installed).toBe(true)
  expect(view.getByText(/FARMhand installed/, { selector: "p" })).toBeTruthy()
})
