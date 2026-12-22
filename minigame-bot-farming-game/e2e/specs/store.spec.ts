import { expect, test } from "@playwright/test"
import { gotoFresh, gotoPage, makeRichSave, stopPersonal, view } from "../support/farm.ts"

test.describe("store", () => {
  test("unaffordable devices say how much cash is missing", async ({ page }) => {
    await gotoFresh(page)
    await stopPersonal(page)
    await gotoPage(page, "store")

    const burner = page.getByTestId("buy-device-burner")
    await expect(burner).toBeDisabled()
    await expect(burner).toContainText("Need $8.00 more")
  })

  test("a full rack disables buying", async ({ page }) => {
    await gotoFresh(page)
    await makeRichSave(page, {
      cash: 500,
      devices: [{ model: "burner" }, { model: "burner" }, { model: "burner" }],
    })
    await gotoPage(page, "store")

    const burner = page.getByTestId("buy-device-burner")
    await expect(burner).toBeDisabled()
    await expect(burner).toContainText("Rack full")
  })

  test("buying shows a toast and deducts the price", async ({ page }) => {
    await gotoFresh(page)
    await makeRichSave(page, { cash: 100 })
    await stopPersonal(page)
    await gotoPage(page, "store")

    await expect(page.getByTestId("cash-display")).toHaveText("$100.00")
    await page.getByTestId("buy-device-burner").click()

    await expect(page.getByText("Burner Phone purchased", { exact: true })).toBeVisible()
    await expect(page.getByText("Purchase complete.", { exact: true })).toBeVisible()
    await expect.poll(() => view(page).then((data) => data.cash)).toBe(92)
    await expect.poll(() => view(page).then((data) => data.devices.length)).toBe(2)
    await expect(page.getByTestId("cash-display")).toHaveText("$92.00")
  })
})
