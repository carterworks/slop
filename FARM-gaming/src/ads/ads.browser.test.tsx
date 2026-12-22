import { act, cleanup, render } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { AD_SIZES, type AdFormat } from "./contract.ts"
import { allAds } from "./registry.ts"

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe.each(allAds().map((a) => [a.id, a] as const))("ad %s", (_id, ad) => {
  it.each(ad.formats.map((f) => [f]))("renders as %s without throwing", (format) => {
    const view = render(
      <div style={{ width: 468, height: 600, containerType: "size" }}>
        <ad.Ad format={format} click={() => {}} />
      </div>,
    )
    expect(view.container.textContent?.length ?? 0).toBeGreaterThan(0)
  })
})

describe("mini-game ads", () => {
  it.each([
    ["punch-the-chimp", "Punch the chimp", 3],
    ["honk-hunt", "Shoot the goose", 3],
  ])("%s claims the prize once per win, not on every tap after", (id, target, toWin) => {
    const ad = allAds().find((a) => a.id === id)!
    let clicks = 0
    const view = render(
      <div style={{ width: 728, height: 90, containerType: "size" }}>
        <ad.Ad format={ad.formats[0]!} click={() => clicks++} />
      </div>,
    )
    const tap = () =>
      view
        .getByRole("button", { name: target })
        .dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }))
    for (let i = 0; i < toWin + 2; i++) act(tap)
    expect(clicks).toBe(1)
  })
})

function mount(id: string, format: AdFormat, onClick: () => void) {
  const ad = allAds().find((a) => a.id === id)!
  const { width, height } = AD_SIZES[format]
  return render(
    <div style={{ width, height, containerType: "size" }}>
      <ad.Ad format={format} click={onClick} />
    </div>,
  )
}

const formatsOf = (id: string) =>
  allAds()
    .find((a) => a.id === id)!
    .formats.map((f) => [f])

describe("iq-test-quiz", () => {
  it.each(formatsOf("iq-test-quiz"))(
    "a human scores 147 and claims once per win, then retakes from Q1 (%s)",
    (format) => {
      let clicks = 0
      const view = mount("iq-test-quiz", format, () => clicks++)
      const answer = (name: "YES" | "NO") => act(() => view.getByRole("button", { name }).click())
      for (let round = 1; round <= 2; round++) {
        expect(view.container.textContent).toContain("Q1")
        answer("YES")
        answer("NO")
        expect(view.container.textContent).toContain("Are you a robot?")
        answer("NO")
        expect(view.container.textContent).toContain("147")
        const claim = view.getByRole("button", { name: /full results/i })
        act(() => claim.click())
        act(() => claim.click())
        expect(clicks).toBe(round)
        expect(view.queryByRole("button", { name: /full results/i })).toBeNull()
      }
    },
  )

  it("a robot waits forever below 100%, never claims, and starts over", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] })
    let clicks = 0
    const view = mount("iq-test-quiz", "box", () => clicks++)
    for (let i = 0; i < 3; i++) act(() => view.getByRole("button", { name: "YES" }).click())
    expect(view.container.textContent).toContain("Robots cannot take the IQ test")
    expect(view.queryByRole("button", { name: "YES" })).toBeNull()
    const bar = view.getByRole("progressbar") as HTMLProgressElement
    let last = bar.value
    for (let i = 0; i < 12; i++) {
      act(() => vi.advanceTimersByTime(400))
      if (!bar.isConnected) break
      expect(bar.value).toBeGreaterThanOrEqual(last)
      expect(bar.value).toBeLessThan(100)
      last = bar.value
    }
    expect(last).toBeGreaterThan(90)
    act(() => vi.advanceTimersByTime(10_000))
    expect(view.container.textContent).toContain("Q1")
    expect(view.queryByRole("progressbar")).toBeNull()
    expect(clicks).toBe(0)
  })
})

describe("scroll-for-prize", () => {
  it.each(formatsOf("scroll-for-prize"))(
    "four presses of Scroll down reveal the prize, claimed once per win (%s)",
    (format) => {
      let clicks = 0
      const view = mount("scroll-for-prize", format, () => clicks++)
      const down = () => act(() => view.getByRole("button", { name: "Scroll down" }).click())
      const claimButton = () => view.queryByRole("button", { name: /claim your free gift card/i })
      for (let round = 1; round <= 2; round++) {
        for (let i = 0; i < 3; i++) down()
        expect(claimButton()).toBeNull()
        down()
        down()
        const claim = claimButton()!
        expect(claim).not.toBeNull()
        expect(clicks).toBe(round - 1)
        act(() => claim.click())
        act(() => claim.click())
        expect(clicks).toBe(round)
        expect(claimButton()).toBeNull()
      }
    },
  )

  it("shows the next line of the text window on each press", () => {
    const view = mount("scroll-for-prize", "box", () => {})
    const down = () => act(() => view.getByRole("button", { name: "Scroll down" }).click())
    for (const line of ["Keep scrolling...", "Almost there!!", "A little more..."]) {
      down()
      expect(view.container.textContent).toContain(line)
    }
    act(() => view.getByRole("button", { name: "Scroll up" }).click())
    expect(view.container.textContent).toContain("Almost there!!")
  })
})
