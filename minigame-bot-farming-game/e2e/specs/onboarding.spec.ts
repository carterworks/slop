import { expect, test } from "@playwright/test"
import { earnOneAd, gotoFresh, gotoPage, importSave, makeRichSave, screen, view } from "../support/farm.ts"

test.describe("first session", () => {
  test.setTimeout(150_000)

  test("play, watch an ad, then run a burner bot", async ({ page }) => {
    await gotoFresh(page)
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your Phone")
    await expect(page.getByTestId("play-canvas")).toBeVisible()
    await expect(page.getByTestId("play-controls")).toContainText(/tap|Space/i)

    const before = await view(page)
    expect(before.cash).toBe(0)

    await earnOneAd(page)
    await expect.poll(() => screen(page).then((live) => live?.phase)).not.toBe("ad")

    const afterAd = await view(page)
    expect(afterAd.cash).toBeGreaterThan(before.cash)
    expect(afterAd.stats.adsCompleted).toBeGreaterThan(0)
    await expect(page.getByTestId("cash-display")).not.toHaveText("$0.00")

    await gotoPage(page, "overview")
    const checklist = page.getByTestId("onboarding").locator("li")
    await expect(checklist.filter({ hasText: "Play a round" })).toHaveClass(/done/)
    await expect(checklist.filter({ hasText: "Sit through an ad" })).toHaveClass(/done/)

    await makeRichSave(page, { cash: 1000 })
    await gotoPage(page, "store")
    await expect(page.getByTestId("cash-display")).toHaveText("$1,000.00")

    await page.getByTestId("buy-device-burner").click()
    await expect(page.getByText("Burner Phone purchased", { exact: true })).toBeVisible()
    await expect.poll(() => view(page).then((data) => data.cash)).toBe(992)
    const burner = (await view(page)).devices.find((device) => device.model === "burner")
    expect(burner).toBeDefined()

    await page.getByTestId("store-tab-modules").click()
    await page.getByTestId("buy-module-cam.clip").click()
    await expect(page.getByText("Potato Cam installed", { exact: true })).toBeVisible()
    await expect
      .poll(() => view(page).then((data) => data.devices.find((device) => device.id === burner!.id)?.modules ?? []))
      .toContain("cam.clip")

    await page.evaluate((deviceId) => {
      window.farm!.game.dispatch({ type: "setDeviceGame", deviceId, game: "hop" })
    }, burner!.id)

    await gotoPage(page, "programs")
    await expect(page.getByTestId("editor-textarea")).toBeVisible()
    await page.getByTestId("save-program").click()
    await expect(page.getByText("Program saved", { exact: true })).toBeVisible()
    await page.getByTestId("deploy-button").click()
    const panel = page.getByTestId("deploy-panel")
    await expect(panel).toBeVisible()
    await panel.getByRole("checkbox").first().check()
    await page.getByTestId("deploy-confirm").click()
    await expect(page.getByText("Program deployed", { exact: true })).toBeVisible()
    await expect
      .poll(() => view(page).then((data) => data.devices.find((device) => device.id === burner!.id)?.programId))
      .not.toBeNull()

    await gotoPage(page, "devices")
    const card = page.getByTestId(`device-card-${burner!.id}`)
    await expect(card).toBeVisible()
    await expect(card.locator(".badge")).toHaveText(/Bot (starting|running|lagging)/, { timeout: 15_000 })
  })

  test("the deployed starter earns after watching ads", async ({ page }) => {
    await gotoFresh(page)
    const save = await makeRichSave(page, {
      cash: 1000,
      devices: [{ model: "burner", game: "hop", module: "cam.clip" }],
    })
    // Start one tick away from a closable 15 s ad so the bot does not have to play a long round first.
    const burner = save.devices.find((device) => device.model === "burner")
    expect(burner).toBeDefined()
    burner!.phase = "ad"
    burner!.phaseTicks = 899
    burner!.ad = { seed: 1234, durationTicks: 900, elapsedTicks: 899, invalid: false }
    burner!.sessionTicks = 300
    burner!.sessionInvalid = false
    burner!.suspicion = 0
    await importSave(page, save)

    await gotoPage(page, "programs")
    await page.getByTestId("save-program").click()
    await expect(page.getByText("Program saved", { exact: true })).toBeVisible()
    await page.getByTestId("deploy-button").click()
    await page.getByTestId("deploy-panel").getByRole("checkbox").first().check()
    await page.getByTestId("deploy-confirm").click()
    const started = Date.now()
    await expect
      .poll(
        () => view(page).then((data) => data.devices.find((device) => device.model === "burner")?.adsCompleted ?? 0),
        { timeout: 30_000 },
      )
      .toBeGreaterThan(0)
    console.log(`[earn] first paid impression after ${Date.now() - started}ms`)
  })
})
