import { expect, test } from "@playwright/test"
import { gotoFresh, importSave, openSite, visible } from "../support/app.ts"
import { makeStorySave } from "../support/save.ts"

test.describe("simulation resilience", () => {
  test.setTimeout(60_000)

  test("a rejecting advance stops the loop once and offers a reload", async ({ page }) => {
    await gotoFresh(page)
    await page.evaluate(() => {
      window.farm!.game.advance = async () => {
        throw new Error("advance exploded")
      }
    })

    const banner = visible(page, "sim-error")
    await expect(banner).toBeVisible({ timeout: 20_000 })
    await expect(banner.getByRole("button", { name: "Reload" })).toBeVisible()
    await expect(banner).toContainText("advance exploded")
    await page.waitForTimeout(1500)
    await expect(page.locator('[data-testid="sim-error"]')).toHaveCount(1)
  })

  test("a throwing renderer does not stop the simulation", async ({ page }) => {
    await gotoFresh(page)
    await importSave(page, await makeStorySave(page, 5, { cash: 10, siteBalance: 5 }))
    await openSite(page, "playcash")
    await page.getByTestId("pc-hero-play").click()
    await expect(visible(page, "play-canvas")).toBeVisible()

    const before = await page.evaluate(() => window.farm!.game.view().tick)
    await page.evaluate(() => {
      HTMLCanvasElement.prototype.getContext = function () {
        throw new Error("context exploded")
      }
    })
    await expect
      .poll(() => page.evaluate(() => window.farm!.game.view().tick), { timeout: 10_000 })
      .toBeGreaterThan(before)
    await expect(page.getByTestId("sim-error")).toHaveCount(0)
  })
})
