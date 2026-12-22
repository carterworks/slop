import { cleanup, render } from "@testing-library/react"
import { afterEach, expect, it } from "vitest"
import { createApp, type App } from "../app/app.ts"
import { AppProvider } from "../app/context.tsx"
import { memoryPersistence } from "../world/store.ts"
import { useSiteQuery } from "./kit.ts"

let app: App | null = null
afterEach(() => {
  cleanup()
  app?.dispose()
  app = null
})

function Message({ id }: { id: string }) {
  const q = useSiteQuery("mail.omnivore.com", `message:${id}`, () => `message ${id}`)
  return <p>{q.data ?? "loading"}</p>
}

it("never shows one query's data under another's key while it loads", async () => {
  app = createApp({ persistence: memoryPersistence(), latencyScale: 1 })
  const tree = (id: string) => (
    <AppProvider app={app!}>
      <Message id={id} />
    </AppProvider>
  )
  const view = render(tree("a"))
  expect(await view.findByText("message a", {}, { timeout: 5000 })).toBeTruthy()
  view.rerender(tree("b"))
  expect(view.queryByText("message a")).toBeNull()
  expect(await view.findByText("message b", {}, { timeout: 5000 })).toBeTruthy()
})

function Seq() {
  const q = useSiteQuery("bank.omnivore.com", "seq", (w) => w.seq)
  return <p>{q.data === undefined ? "loading" : `seq ${q.data}`}</p>
}

it("a page you come back to never shows data from before a change made elsewhere", async () => {
  app = createApp({ persistence: memoryPersistence(), latencyScale: 1 })
  const tree = (show: boolean) => <AppProvider app={app!}>{show ? <Seq /> : null}</AppProvider>
  const view = render(tree(true))
  const before = app.store.getState().seq
  expect(await view.findByText(`seq ${before}`, {}, { timeout: 5000 })).toBeTruthy()
  view.rerender(tree(false))
  app.store.dispatch({
    type: "signUp",
    username: "pat_2006",
    displayName: "Pat",
    password: "hunter22",
  })
  view.rerender(tree(true))
  expect(view.queryByText(`seq ${before}`)).toBeNull()
  expect(
    await view.findByText(`seq ${app.store.getState().seq}`, {}, { timeout: 5000 }),
  ).toBeTruthy()
})
