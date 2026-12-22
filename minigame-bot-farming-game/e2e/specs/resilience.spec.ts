import { expect, test } from "@playwright/test"
import { gotoFresh, gotoPage } from "../support/farm.ts"

test.describe("simulation resilience", () => {
  test("a rejecting advance stops the loop once and offers a reload", async ({ page }) => {
    await gotoFresh(page)
    await page.evaluate(() => {
      window.farm!.game.advance = async () => {
        throw new Error("advance exploded")
      }
    })

    const banner = page.getByTestId("sim-error")
    await expect(banner).toBeVisible({ timeout: 20_000 })
    await expect(banner.getByRole("button", { name: "Reload" })).toBeVisible()
    await page.waitForTimeout(1500)
    await expect(banner).toBeVisible()
    await expect(page.locator('[data-testid="sim-error"]')).toHaveCount(1)
  })

  test("a throwing renderer does not stop the simulation", async ({ page }) => {
    await gotoFresh(page)
    await gotoPage(page, "play")
    const before = await page.evaluate(() => window.farm!.game.view().tick)
    await page.evaluate(() => {
      HTMLCanvasElement.prototype.getContext = function () {
        throw new Error("context exploded")
      }
    })
    await page.waitForTimeout(1000)
    const after = await page.evaluate(() => window.farm!.game.view().tick)
    expect(after).toBeGreaterThan(before)
    await expect(page.getByTestId("sim-error")).toHaveCount(0)
  })
})
