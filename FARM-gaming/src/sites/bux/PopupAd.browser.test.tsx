import { act, cleanup, render } from "@testing-library/react"
import { userEvent } from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createApp, type App } from "../../app/app.ts"
import { AppProvider } from "../../app/context.tsx"
import { TabRouter } from "../../browser/nav.tsx"
import { loadScenario } from "../../debug/actions.ts"
import { memoryPersistence } from "../../world/store.ts"
import { PopupAd, PopupWindow } from "./PopupAd.tsx"

afterEach(cleanup)

function mount() {
  const onClose = vi.fn<() => void>()
  const view = render(
    <PopupWindow onClose={onClose}>
      <p>Refer a friend</p>
    </PopupWindow>,
  )
  const dialog = view.getByRole("dialog", { name: "Special Offer!!! - Wayfarer" })
  return { view, dialog, onClose, user: userEvent.setup() }
}

it("is an open, non-modal <dialog>", () => {
  const { dialog } = mount()
  expect(dialog).toBeInstanceOf(HTMLDialogElement)
  expect((dialog as HTMLDialogElement).open).toBe(true)
  expect(dialog.matches(":modal")).toBe(false)
})

it("doesn't take focus from what the player is typing in", () => {
  const input = document.createElement("input")
  document.body.append(input)
  input.focus()
  mount()
  expect(document.activeElement).toBe(input)
  input.remove()
})

it("closes with its X", async () => {
  const { view, onClose, user } = mount()
  await user.click(view.getByRole("button", { name: "Close pop-up" }))
  await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce())
})

it("drags around the window by its title bar", async () => {
  const { view, dialog } = mount()
  const before = { left: dialog.offsetLeft, top: dialog.offsetTop }
  const bar = view.getByText("Special Offer!!! - Wayfarer")
  const at = (x: number, y: number) => ({
    pointerId: 1,
    button: 0,
    clientX: before.left + x,
    clientY: before.top + y,
    bubbles: true,
  })
  bar.dispatchEvent(new PointerEvent("pointerdown", at(40, 10)))
  bar.dispatchEvent(new PointerEvent("pointermove", at(10, 60)))
  bar.dispatchEvent(new PointerEvent("pointerup", at(10, 60)))
  await vi.waitFor(() => {
    expect(dialog.offsetLeft).toBe(before.left - 30)
    expect(dialog.offsetTop).toBe(before.top + 50)
  })
})

it("moves with the arrow keys from its window icon", async () => {
  const { view, dialog, user } = mount()
  const before = { left: dialog.offsetLeft, top: dialog.offsetTop }
  view.getByRole("button", { name: /Move pop-up/ }).focus()
  await user.keyboard("{ArrowDown}{ArrowRight}")
  expect(dialog.offsetTop).toBeGreaterThan(before.top)
  expect(dialog.offsetLeft).toBeGreaterThan(before.left)
})

describe("PopupAd", () => {
  let app: App | null = null
  afterEach(() => {
    vi.useRealTimers()
    app?.dispose()
    app = null
  })

  function mountAd(options: { noAds?: boolean } = {}) {
    vi.useFakeTimers()
    app = createApp({ persistence: memoryPersistence(), latencyScale: 0 })
    loadScenario(app.store, "won", app.store.now())
    if (options.noAds) app.store.dispatch({ type: "setAdmin", setting: "noAds", on: true })
    const tabId = app.store.getState().browser.tabs[0]!.id
    return render(
      <AppProvider app={app}>
        <TabRouter tabId={tabId} url="http://buxbonanza.biz/" setStatus={() => {}}>
          <PopupAd />
        </TabRouter>
      </AppProvider>,
    )
  }
  const popup = (view: ReturnType<typeof render>) =>
    view.queryByRole("dialog", { name: "Special Offer!!! - Wayfarer" })

  it("pops up after a while", () => {
    const view = mountAd()
    act(() => vi.advanceTimersByTime(26_000))
    expect(popup(view)).not.toBeNull()
  })

  it("never pops up once the admin of the Internet turns ads off", () => {
    const view = mountAd({ noAds: true })
    act(() => vi.advanceTimersByTime(26_000))
    expect(popup(view)).toBeNull()
  })

  it("gets out of the way when a game starts under it", () => {
    const view = mountAd()
    act(() => vi.advanceTimersByTime(26_000))
    const game = document.createElement("div")
    game.dataset["playing"] = ""
    game.textContent = "playing"
    document.body.append(game)
    act(() => vi.advanceTimersByTime(1_000))
    expect(popup(view)).toBeNull()
    game.remove()
  })

  it("waits if the only game playing is in a hidden tab", () => {
    const hidden = document.createElement("div")
    hidden.hidden = true
    hidden.innerHTML = "<div data-playing>playing</div>"
    document.body.append(hidden)
    const view = mountAd()
    act(() => vi.advanceTimersByTime(26_000))
    expect(popup(view)).not.toBeNull()
    hidden.remove()
  })
})
