import { cleanup, render } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { afterEach, describe, expect, it } from "vitest"
import { createApp, type App } from "../app/app.ts"
import { AppProvider } from "../app/context.tsx"
import { memoryPersistence } from "../world/store.ts"
import { Browser } from "./Browser.tsx"

let app: App | null = null

afterEach(() => {
  cleanup()
  app?.dispose()
  app = null
})

function mount(persistence = memoryPersistence(), latencyScale = 0) {
  app = createApp({ persistence, latencyScale })
  const view = render(
    <AppProvider app={app}>
      <Browser />
    </AppProvider>,
  )
  return { app, view, user: userEvent.setup() }
}

describe("Wayfarer", () => {
  it("switches Omnivore accounts from the Tools menu", async () => {
    const { view, user } = mount()
    await user.click(view.getByRole("button", { name: "Tools" }))
    await user.click(await view.findByRole("menuitem", { name: "Switch Omnivore Account..." }))
    await expect
      .poll(() => (view.getByRole("textbox", { name: "Address" }) as HTMLInputElement).value)
      .toBe("https://omnivore.com/login")
  })

  it("Stop ends a slow page load instead of starting it over", async () => {
    const { view, user } = mount(memoryPersistence(), 1)
    const address = view.getByRole("textbox", { name: "Address" })
    await user.clear(address)
    await user.type(address, "b0tfarm.tk{Enter}")
    await user.click(await view.findByRole("button", { name: "Stop" }))
    expect(await view.findByRole("button", { name: "Reload" })).toBeTruthy()
    await new Promise((r) => setTimeout(r, 300))
    expect(view.queryByRole("button", { name: "Stop" })).toBeNull()
  })

  it("navigates by address bar and goes back", async () => {
    const { view, user } = mount()
    const address = view.getByRole("textbox", { name: "Address" })
    await user.clear(address)
    await user.type(address, "downloadmoreram.biz{Enter}")
    expect(await view.findByText(/Source for Free Downloadable Memory/i)).toBeTruthy()
    await user.click(view.getByRole("button", { name: "Back" }))
    expect(await view.findByText(/Getting started with Wayfarer/)).toBeTruthy()
  })

  it("shows a parked page or Server not found for unknown hosts", async () => {
    const { view, user } = mount()
    const address = view.getByRole("textbox", { name: "Address" })
    await user.clear(address)
    await user.type(address, "geocities.com/area51{Enter}")
    expect(await view.findByText("This domain may be for sale!", { exact: false })).toBeTruthy()
    await user.clear(address)
    await user.type(address, "h4x0r-webring.tk{Enter}")
    expect(await view.findByText("Server not found")).toBeTruthy()
  })

  it("opens and closes tabs", async () => {
    const { view, user, app: current } = mount()
    await user.click(view.getByRole("button", { name: "New tab" }))
    expect(current.store.getState().browser.tabs).toHaveLength(2)
    await user.click(view.getAllByRole("button", { name: /^Close / })[1]!)
    expect(current.store.getState().browser.tabs).toHaveLength(1)
  })

  it("keeps the session across a reload", async () => {
    const persistence = memoryPersistence()
    const first = mount(persistence)
    first.app.store.dispatch({
      type: "signUp",
      username: "reload",
      displayName: "Re",
      password: "hunter22",
    })
    first.app.store.flush()
    first.view.unmount()
    first.app.dispose()
    app = null
    const second = mount(persistence)
    expect(second.app.store.getState().profile?.user.username).toBe("reload")
  })
})
