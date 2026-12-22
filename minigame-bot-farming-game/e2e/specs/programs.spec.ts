import { expect, test } from "@playwright/test"
import { gotoFresh, gotoPage, view } from "../support/farm.ts"

const CHECK_TIMEOUT = 15_000

test.describe("program editor", () => {
  test.beforeEach(async ({ page }) => {
    await gotoFresh(page)
    await gotoPage(page, "programs")
    await expect(page.getByTestId("editor-textarea")).toBeVisible()
  })

  test("syntax diagnostics appear and clear", async ({ page }) => {
    const editor = page.getByTestId("editor-textarea")
    const diagnostics = page.getByTestId("diagnostics")

    await editor.fill("while (true) {")
    await expect(diagnostics).toContainText(/SyntaxError|Unexpected/i, { timeout: CHECK_TIMEOUT })

    await editor.fill("const ok = 1\n")
    await expect(diagnostics).toContainText("Syntax looks fine", { timeout: CHECK_TIMEOUT })
  })

  test("the code limit blocks saving and shows a size diagnostic", async ({ page }) => {
    const limit = (await view(page)).codeLimit
    await page.getByTestId("editor-textarea").fill("x".repeat(limit + 50))

    await expect(page.getByTestId("char-count")).toContainText(`${limit + 50} / ${limit}`)
    await expect(page.getByTestId("char-count")).toHaveClass(/over/)
    await expect(page.getByTestId("save-program")).toBeDisabled()
    await expect(page.getByTestId("diagnostics")).toContainText(`the limit is ${limit}`, { timeout: CHECK_TIMEOUT })
  })

  test("save keeps the program in the saved list", async ({ page }) => {
    const name = "Fleet clicker"
    await page.getByTestId("program-name").fill(name)
    await page.getByTestId("editor-textarea").fill("const clicks = 1\n")
    await page.getByTestId("save-program").click()

    await expect(page.getByText("Program saved", { exact: true })).toBeVisible()
    await expect
      .poll(() => view(page).then((data) => data.programs.some((program) => program.name === name)))
      .toBe(true)

    const toggle = page.getByTestId("open-program-list")
    if (await toggle.isVisible()) {
      await toggle.click()
      await expect(page.getByTestId("program-drawer")).toContainText(name)
    } else {
      await expect(page.locator(".program-item").filter({ hasText: name })).toBeVisible()
    }
  })
})
