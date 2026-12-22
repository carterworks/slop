import { act, cleanup, render } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { afterEach, expect, it } from "vitest"
import { createApp, type App } from "../app/app.ts"
import { AppProvider } from "../app/context.tsx"
import { memoryPersistence } from "../world/store.ts"
import { MailNotifier } from "./MailNotifier.tsx"

let app: App | null = null
afterEach(() => {
  cleanup()
  app?.dispose()
  app = null
})

it("toasts new mail, and the player can close it", async () => {
  app = createApp({ persistence: memoryPersistence(), latencyScale: 0 })
  const view = render(
    <AppProvider app={app}>
      <MailNotifier />
    </AppProvider>,
  )
  act(() => {
    app!.store.dispatch({
      type: "signUp",
      username: "pat_2006",
      displayName: "Pat",
      password: "hunter22",
    })
  })
  const close = await view.findByRole("button", { name: "Close notification" })
  const shown = ["Welcome to Omnivore, Pat!", "Your Omnivore Bank checking account is open"].find(
    (s) => view.queryByText(s) !== null,
  )
  expect(shown).toBeDefined()
  await userEvent.setup().click(close)
  await expect.poll(() => view.queryByText(shown!)).toBeNull()
})

it("moves to the left while FARMhand's panel is open on the right", async () => {
  app = createApp({ persistence: memoryPersistence(), latencyScale: 0 })
  const view = render(
    <AppProvider app={app}>
      <MailNotifier panelOpen />
    </AppProvider>,
  )
  act(() => {
    app!.store.dispatch({
      type: "signUp",
      username: "pat_2006",
      displayName: "Pat",
      password: "hunter22",
    })
  })
  const toast = await view.findByText("OmniMail Notifier")
  expect(toast.getBoundingClientRect().left).toBeLessThan(window.innerWidth / 2)
})
