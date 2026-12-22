import { cleanup, render } from "@testing-library/react"
import { afterEach, expect, it } from "vitest"
import { createApp, type App } from "../../app/app.ts"
import { AppProvider } from "../../app/context.tsx"
import { TabRouter } from "../../browser/nav.tsx"
import { loadScenario } from "../../debug/actions.ts"
import { memoryPersistence } from "../../world/store.ts"
import { Preroll } from "./Preroll.tsx"

let app: App | null = null
afterEach(() => {
  cleanup()
  app?.dispose()
  app = null
})

function mount(noAds: boolean) {
  // latencyScale 1: under ?fast (0) the pre-roll is always skipped.
  app = createApp({ persistence: memoryPersistence(), latencyScale: 1 })
  loadScenario(app.store, "won", app.store.now())
  app.store.dispatch({ type: "setAdmin", setting: "noAds", on: noAds })
  const tabId = app.store.getState().browser.tabs[0]!.id
  return render(
    <AppProvider app={app}>
      <TabRouter tabId={tabId} url="http://buxbonanza.biz/play/bonk" setStatus={() => {}}>
        <Preroll>
          <p>the game</p>
        </Preroll>
      </TabRouter>
    </AppProvider>,
  )
}

const sponsors = (view: ReturnType<typeof render>) =>
  view.queryByRole("dialog", { name: "Message from our sponsors" })

it("shows a word from our sponsors before the game", () => {
  expect(sponsors(mount(false))).not.toBeNull()
})

it("skips the sponsors once the admin of the Internet turns ads off", () => {
  expect(sponsors(mount(true))).toBeNull()
})
