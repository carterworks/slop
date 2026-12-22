import { expect, test } from "@playwright/test"
import { gotoFresh, gotoPage } from "../support/farm.ts"

test("pages and store tabs are reachable", async ({ page }) => {
  await gotoFresh(page)

  await gotoPage(page, "devices")
  await expect(page.getByTestId("device-grid")).toBeVisible()

  await gotoPage(page, "programs")
  await expect(page.getByTestId("editor-textarea")).toBeVisible()

  await gotoPage(page, "store")
  await expect(page.getByTestId("store-tab-devices")).toBeVisible()
  await page.getByTestId("store-tab-modules").click()
  await expect(page.getByText("Potato Cam")).toBeVisible()
})

test("your phone renders the play surface", async ({ page }) => {
  await gotoFresh(page)
  await gotoPage(page, "play")
  await expect(page.getByTestId("play-canvas")).toBeVisible()
  await expect(page.getByTestId("play-controls")).toContainText(/tap|Space/i)
})

test("settings menu opens", async ({ page }) => {
  await gotoFresh(page)
  await page.getByTestId("settings-button").first().click()
  await expect(page.getByText("Export save…")).toBeVisible()
  await expect(page.getByText("Reset farm…")).toBeVisible()
})
