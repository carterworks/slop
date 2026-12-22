import { expect, test } from "@playwright/test"
import { gotoFresh, gotoPage, PAGE_TITLE, type PageName } from "../support/farm.ts"

const PAGES: readonly PageName[] = ["overview", "play", "devices", "programs", "store"]

test.describe("accessibility smoke", () => {
  test.beforeEach(async ({ page }) => {
    await gotoFresh(page)
  })

  test("each page has one h1 and named controls", async ({ page }) => {
    for (const name of PAGES) {
      await gotoPage(page, name)
      await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1)
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(PAGE_TITLE[name])

      const unnamed = await page.evaluate(() => {
        const selector =
          "button, a[href], input:not([type=hidden]), select, textarea, [role=switch], [role=tab], [role=button]"
        return [...document.querySelectorAll<HTMLElement>(selector)]
          .filter((element) => {
            if (element.closest('[aria-hidden="true"]')) return false
            if (element.tabIndex < 0) return false
            const rect = element.getBoundingClientRect()
            const style = getComputedStyle(element)
            return rect.width >= 2 && rect.height >= 2 && style.visibility !== "hidden" && style.display !== "none"
          })
          .filter((element) => {
            const label =
              element.getAttribute("aria-label")?.trim() ||
              element.getAttribute("title")?.trim() ||
              element.closest("label")?.textContent?.trim() ||
              element.textContent?.trim() ||
              ""
            return label.length === 0
          })
          .map((element) => element.outerHTML.slice(0, 120))
      })
      expect(unnamed, `unnamed controls on ${name}`).toEqual([])
    }
  })

  test("keyboard focus is visible", async ({ page }) => {
    test.skip(test.info().project.name.startsWith("mobile"), "tab focus is checked on keyboard projects")
    await gotoPage(page, "overview")

    for (let index = 0; index < 3; index++) {
      await page.keyboard.press("Tab")
      const outlined = await page.evaluate(() => {
        const element = document.activeElement
        if (!(element instanceof HTMLElement) || element === document.body) return false
        const style = getComputedStyle(element)
        return (style.outlineStyle !== "none" && style.outlineWidth !== "0px") || style.boxShadow !== "none"
      })
      expect(outlined, `focus indicator after Tab #${index + 1}`).toBe(true)
    }
  })
})
