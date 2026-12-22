import { cleanup, render } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { afterEach, describe, expect, it } from "vitest"
import { createApp, type App } from "../../app/app.ts"
import { AppProvider } from "../../app/context.tsx"
import { Browser } from "../../browser/Browser.tsx"
import { memoryPersistence } from "../../world/store.ts"

let app: App | null = null

afterEach(() => {
  cleanup()
  app?.dispose()
  app = null
})

async function openAt(url: string) {
  app = createApp({ persistence: memoryPersistence(), latencyScale: 0 })
  app.store.dispatch({ type: "signUp", username: "linker", displayName: "L", password: "hunter22" })
  app.store.dispatch({ type: "joinBux" })
  const view = render(
    <AppProvider app={app}>
      <Browser />
    </AppProvider>,
  )
  const user = userEvent.setup()
  const address = view.getByRole("textbox", { name: "Address" })
  await user.clear(address)
  await user.type(address, `${url}{Enter}`)
  return { view, user, app }
}

describe("BuxBonanza pages react to commands that emit no events", () => {
  it("cashout page updates after linking the bank", async () => {
    const { view, user } = await openAt("buxbonanza.biz/cashout")
    // The first visit waits for Vite to transform BuxBonanza's lazy chunk, about 2-3 s cold.
    await user.click(
      await view.findByRole("button", { name: "Link Omnivore Bank" }, { timeout: 10_000 }),
    )
    await user.click(await view.findByRole("button", { name: "Allow" }))
    expect(await view.findByText("Linked to Omnivore Bank Everyday Checking")).toBeTruthy()
  })
})
