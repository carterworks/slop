import { expect, test, type Page } from "@playwright/test"
import { dispatch, gotoFresh, importSave, openSite, visible } from "../support/app.ts"
import { makeStorySave } from "../support/save.ts"

async function readyMobile(page: Page, siteBalance = 5): Promise<void> {
  await gotoFresh(page)
  await importSave(page, await makeStorySave(page, 5, { cash: 100, siteBalance }))
}

test.describe("phone touch", () => {
  test.setTimeout(90_000)

  test("tapping the PlayCash screen flaps the bird", async ({ page }) => {
    test.skip(!test.info().project.name.startsWith("mobile"), "touch-only check")
    await readyMobile(page)
    await openSite(page, "playcash")
    await page.getByTestId("pc-hero-play").click()
    const canvas = visible(page, "play-canvas")
    await expect(canvas).toBeVisible()

    await page.evaluate(() => {
      const game = window.farm!.game
      window.e2eMinBirdVy = 1
      const timer = setInterval(() => {
        const live = game.screen("personal")
        if (live?.phase !== "game") return
        const state = live.state as { birdVy?: number } | null
        window.e2eMinBirdVy = Math.min(window.e2eMinBirdVy ?? 1, state?.birdVy ?? 1)
      }, 16)
      setTimeout(() => clearInterval(timer), 3000)
    })
    await canvas.tap()
    await expect.poll(() => page.evaluate(() => window.e2eMinBirdVy ?? 1)).toBeLessThan(-0.8)
  })

  test("two fingers hold independent buttons", async ({ page }) => {
    test.skip(test.info().project.name !== "mobile", "CDP touch input is Chromium-only")
    await readyMobile(page, 200)
    await dispatch(page, { type: "buyGame", game: "lanes" })
    await dispatch(page, { type: "setDeviceGame", deviceId: "personal", game: "lanes" })
    await openSite(page, "playcash")
    await page.getByTestId("pc-game-lanes").click()
    const canvas = visible(page, "play-canvas")
    await expect(canvas).toBeVisible()
    await expect.poll(() => page.evaluate(() => window.farm!.game.screen("personal")?.game)).toBe("lanes")

    await page.evaluate(() => {
      const game = window.farm!.game
      const original = game.dispatch.bind(game)
      const inputs: { button: string; down: boolean }[] = []
      window.e2eInputs = inputs
      game.dispatch = (command) => {
        if (command.type === "input") inputs.push({ button: String(command.button), down: Boolean(command.down) })
        return original(command)
      }
    })

    const box = await canvas.boundingBox()
    expect(box).not.toBeNull()
    const y = box!.y + box!.height / 2
    const left = { x: box!.x + box!.width * 0.25, y, id: 1 }
    const right = { x: box!.x + box!.width * 0.75, y, id: 2 }
    const client = await page.context().newCDPSession(page)
    await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [left, right] })
    await expect.poll(() => page.evaluate(() => window.e2eInputs?.filter((event) => event.down).length ?? 0)).toBe(2)
    // A touchEnd names the finger being lifted; the other stays down.
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [right] })
    await expect
      .poll(() =>
        page.evaluate(() => window.e2eInputs?.some((event) => event.button === "right" && !event.down) ?? false),
      )
      .toBe(true)
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })

    const inputs = await page.evaluate(() => window.e2eInputs ?? [])
    const leftEvents = inputs.filter((event) => event.button === "left")
    const rightEvents = inputs.filter((event) => event.button === "right")
    expect(leftEvents.find((event) => event.down)).toEqual({ button: "left", down: true })
    expect(rightEvents.find((event) => event.down)).toEqual({ button: "right", down: true })
    const rightUp = inputs.findIndex((event) => event.button === "right" && !event.down)
    const leftUp = inputs.findIndex((event) => event.button === "left" && !event.down)
    expect(rightUp).toBeGreaterThan(-1)
    expect(leftUp).toBeGreaterThan(rightUp)
    expect(leftEvents.find((event) => !event.down)).toEqual({ button: "left", down: false })
  })

  test("the bottom address bar reloads the current site in place", async ({ page }) => {
    test.skip(!test.info().project.name.startsWith("mobile"), "the desktop address bar is an input")
    await readyMobile(page)
    await openSite(page, "zoomail")
    const before = await page.evaluate(() => localStorage.getItem("clickfarm.tabs.v1"))
    await expect(visible(page, "address-bar")).toContainText("zoomail.net")
    await visible(page, "address-bar").click()
    await expect.poll(() => page.evaluate(() => localStorage.getItem("clickfarm.tabs.v1"))).not.toBe(before)
    await expect(page.locator(".browser-page:not([hidden]) .site-zoomail")).toBeVisible()
    await expect(visible(page, "address-bar")).toContainText("zoomail.net")
  })
})
