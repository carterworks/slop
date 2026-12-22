import { expect, test, type Page } from "@playwright/test"
import { buildSave, FARMER, go, loadSave } from "../e2e/fixtures.ts"

type Vitals = Partial<Record<"CLS" | "INP" | "LCP" | "TTFB", number>>

const readVitals = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as { __vitals?: () => Vitals }).__vitals?.() ?? {})

test("start page loads within budget", async ({ page }) => {
  await page.goto("/?fast")
  await expect(page.getByRole("textbox", { name: "Address" })).toBeVisible()
  await page.waitForTimeout(500)
  const v = await readVitals(page)
  expect(v.LCP ?? 0).toBeLessThan(2500)
  expect(v.CLS ?? 0).toBeLessThan(0.1)
})

test("a running bot keeps the main thread responsive", async ({ page }) => {
  test.slow()
  await loadSave(page, buildSave(FARMER))
  await page.goto("/?fast&debug")
  await page.getByRole("button", { name: "FARMhand" }).click()
  await page
    .getByRole("complementary", { name: "FARMhand" })
    .getByRole("button", { name: "START" })
    .click()
  await go(page, "buxbonanza.biz/games")
  await page.waitForTimeout(3000)
  const longTasks = await page.evaluate(() => {
    const app = (
      globalThis as unknown as {
        __farm?: { traces: { get(): { name: string; durationMs: number }[] } }
      }
    ).__farm
    return (app?.traces.get() ?? []).filter((s) => s.name === "longtask" && s.durationMs > 120)
      .length
  })
  expect(longTasks).toBeLessThanOrEqual(2)
})
