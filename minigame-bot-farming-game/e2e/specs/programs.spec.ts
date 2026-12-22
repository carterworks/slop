import { expect, test } from "@playwright/test"
import { SAVE_KEY, gotoFresh, importSave, openSite, view, visible, waitForFarm } from "../support/app.ts"
import { makeStorySave } from "../support/save.ts"

test.describe("dashboard script editor", () => {
  test.setTimeout(90_000)

  test.beforeEach(async ({ page }) => {
    await gotoFresh(page)
    await importSave(page, await makeStorySave(page, 10))
    await openSite(page, "dashboard")
    await page.getByTestId("autotap-nav-scripts").click()
    await expect(visible(page, "autotap-scripts")).toBeVisible()
    await expect(visible(page, "editor-textarea")).toBeVisible()
  })

  test("syntax diagnostics appear and clear when fixed", async ({ page }) => {
    const editor = visible(page, "editor-textarea")
    const diagnostics = visible(page, "diagnostics")

    await editor.fill("while (true) {")
    await expect(diagnostics).toContainText(/SyntaxError|Unexpected/i, { timeout: 15_000 })

    await editor.fill("const ok = 1\n")
    await expect(diagnostics).toContainText("Syntax looks fine", { timeout: 15_000 })
  })

  test("the code limit blocks saving and shows a size diagnostic", async ({ page }) => {
    const limit = (await view(page)).codeLimit
    const size = limit + 50
    await visible(page, "editor-textarea").fill("x".repeat(size))

    await expect(visible(page, "char-count")).toContainText(`${size} / ${limit}`)
    await expect(visible(page, "char-count")).toHaveClass(/over/)
    await expect(visible(page, "save-program")).toBeDisabled()
    await expect(visible(page, "diagnostics")).toContainText(`the limit is ${limit}`, { timeout: 15_000 })
  })

  test("saving keeps the program in the saved list and across a reload", async ({ page }) => {
    const name = "Fleet clicker"
    await page.getByTestId("program-name").fill(name)
    await visible(page, "editor-textarea").fill("const clicks = 1\n")
    await page.getByTestId("save-program").click()

    await expect(page.getByText("Saved ✓")).toBeVisible()
    await expect
      .poll(() => view(page).then((data) => data.programs.some((program) => program.name === name)))
      .toBe(true)
    await expect
      .poll(
        () =>
          page.evaluate((key) => {
            const raw = localStorage.getItem(key)
            if (raw === null) return false
            const saved = JSON.parse(raw) as { programs?: { name?: string }[] }
            return saved.programs?.some((program) => program.name === name) ?? false
          }, SAVE_KEY),
        { timeout: 15_000 },
      )
      .toBe(true)

    await page.reload()
    await waitForFarm(page)
    await expect(visible(page, "autotap-scripts")).toBeVisible()
    await expect(visible(page, "program-name")).toHaveValue(name)
    await expect
      .poll(() => view(page).then((data) => data.programs.some((program) => program.name === name)))
      .toBe(true)
  })
})
