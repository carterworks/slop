import { expect, test } from "@playwright/test"
import {
  expectNoHorizontalScroll,
  gotoFresh,
  gotoPage,
  leaveAdIfNeeded,
  makeRichSave,
  PAGE_TITLE,
  type HopState,
  type PageName,
} from "../support/farm.ts"

const MOBILE_PAGES: readonly PageName[] = ["overview", "play", "devices", "programs", "store"]

test.describe("touch layout", () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!test.info().project.name.startsWith("mobile"), "mobile-only layout and input checks")
    await page.setViewportSize({ width: 360, height: 740 })
    await gotoFresh(page)
  })

  test("tap-to-play flaps the bird", async ({ page }) => {
    await gotoPage(page, "play")
    const canvas = page.getByTestId("play-canvas")
    await canvas.scrollIntoViewIfNeeded()
    await expect(canvas).toBeVisible()

    await page.evaluate(() => {
      const game = window.farm!.game
      game.dispatch({ type: "setDeviceGame", deviceId: "personal", game: null })
      game.dispatch({ type: "setDeviceGame", deviceId: "personal", game: "hop" })
      window.e2eMinBirdVy = 1
      const timer = setInterval(() => {
        const live = game.screen("personal")
        if (live?.phase === "game") {
          window.e2eMinBirdVy = Math.min(window.e2eMinBirdVy ?? 1, (live.state as HopState).birdVy)
        }
      }, 16)
      setTimeout(() => clearInterval(timer), 2500)
    })

    await canvas.tap()

    await expect.poll(() => page.evaluate(() => window.e2eMinBirdVy ?? 1)).toBeLessThan(-0.8)
  })

  test("bottom tab bar reaches every page without horizontal scroll", async ({ page }) => {
    for (const name of MOBILE_PAGES) {
      await page.locator(`[data-testid="tab-${name}"]:visible`).click()
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(PAGE_TITLE[name])
      await expectNoHorizontalScroll(page)
    }
  })

  test("tab bar targets are at least 40px", async ({ page }) => {
    const sizes = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('[data-testid^="tab-"]')].map((element) => {
        const rect = element.getBoundingClientRect()
        return { id: element.dataset.testid ?? "", width: rect.width, height: rect.height }
      }),
    )
    expect(sizes).toHaveLength(5)
    for (const size of sizes) {
      expect(size.width, `${size.id} width`).toBeGreaterThanOrEqual(40)
      expect(size.height, `${size.id} height`).toBeGreaterThanOrEqual(40)
    }
  })

  test("two fingers hold independent buttons", async ({ page }) => {
    test.skip(test.info().project.name !== "mobile", "CDP touch input is Chromium-only")
    await makeRichSave(page, { cash: 5000, games: ["lanes"] })
    const assigned = await page.evaluate(() => {
      const result = window.farm!.game.dispatch({ type: "setDeviceGame", deviceId: "personal", game: "lanes" })
      return { ok: result.ok, error: result.error }
    })
    expect(assigned, "lanes is assigned to the phone").toEqual({ ok: true, error: undefined })
    await gotoPage(page, "play")
    await leaveAdIfNeeded(page)

    await page.evaluate(() => {
      const game = window.farm!.game
      const original = game.dispatch.bind(game)
      const inputs: { button: string; down: boolean }[] = []
      ;(window as unknown as { e2eInputs: typeof inputs }).e2eInputs = inputs
      game.dispatch = (command) => {
        if (command.type === "input") inputs.push({ button: String(command.button), down: Boolean(command.down) })
        return original(command)
      }
    })

    const canvas = page.getByTestId("play-canvas")
    await canvas.scrollIntoViewIfNeeded()
    const box = await canvas.boundingBox()
    expect(box).not.toBeNull()
    const y = box!.y + box!.height / 2
    const left = { x: box!.x + box!.width * 0.25, y, id: 1 }
    const right = { x: box!.x + box!.width * 0.75, y, id: 2 }

    const client = await page.context().newCDPSession(page)
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [left, right] })
    await page.waitForTimeout(120)
    // A touchEnd names the finger being lifted; the other stays down.
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [right] })
    await page.waitForTimeout(120)
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
    await page.waitForTimeout(120)

    const inputs = await page.evaluate(
      () => (window as unknown as { e2eInputs: { button: string; down: boolean }[] }).e2eInputs,
    )
    const leftEvents = inputs.filter((event) => event.button === "left")
    const rightEvents = inputs.filter((event) => event.button === "right")
    expect(leftEvents.find((event) => event.down)).toEqual({ button: "left", down: true })
    expect(rightEvents.find((event) => event.down)).toEqual({ button: "right", down: true })
    const rightUp = inputs.findIndex((event) => event.button === "right" && !event.down)
    const leftUp = inputs.findIndex((event) => event.button === "left" && !event.down)
    // Lifting the right finger must not release the left one.
    expect(rightUp).toBeGreaterThan(-1)
    expect(leftUp).toBeGreaterThan(rightUp)
    expect(leftEvents.find((event) => !event.down)).toEqual({ button: "left", down: false })
  })
})
