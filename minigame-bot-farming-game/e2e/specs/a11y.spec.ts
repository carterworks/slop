import { expect, test, type Page } from "@playwright/test"
import { active, gotoFresh, importSave, openSite, visible } from "../support/app.ts"
import { makeStorySave } from "../support/save.ts"

async function richFarm(page: Page): Promise<void> {
  await gotoFresh(page)
  await importSave(page, await makeStorySave(page, 10, { cash: 100, devices: [{ model: "burner", game: "hop" }] }))
}

/** Sites whose landing page uses a visual sub-heading; the document title is its accessible name. */
const TITLE_ONLY: readonly { readonly site: string; readonly title: RegExp }[] = [
  { site: "newtab", title: /New Tab — Click Farm/ },
  { site: "zoomail", title: /ZooMail · Inbox — Click Farm/ },
  { site: "playcash", title: /PlayCash — Get PAID to Play!/ },
]

test.describe("accessibility smoke", () => {
  test.setTimeout(90_000)

  test("every site exposes exactly one h1, or a documented title equivalent", async ({ page }) => {
    await richFarm(page)
    for (const entry of TITLE_ONLY) {
      await openSite(page, entry.site)
      const headings = active(page).getByRole("heading", { level: 1 })
      await expect(headings).toHaveCount(0)
      await expect(page).toHaveTitle(entry.title)
    }
    for (const site of ["bank", "shop", "dashboard"] as const) {
      await openSite(page, site)
      await expect(active(page).getByRole("heading", { level: 1 })).toHaveCount(1)
    }
  })

  test("interactive site controls have accessible names", async ({ page }) => {
    await richFarm(page)
    for (const site of ["newtab", "playcash", "shop", "dashboard"] as const) {
      await openSite(page, site)
      const unnamed = await page.evaluate(() => {
        const root = document.querySelector(".browser-page:not([hidden])")
        if (root === null) return ["no active page"]
        const selector =
          "button, a[href], input:not([type=hidden]), select, textarea, [role=switch], [role=tab], [role=button], [role=menuitem], [role=checkbox], [role=radio], [role=option]"
        return [...root.querySelectorAll<HTMLElement>(selector)]
          .filter((element) => {
            if (element.closest('[aria-hidden="true"]') !== null) return false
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
      expect(unnamed, `unnamed controls on ${site}`).toEqual([])
    }
  })

  test("keyboard focus is visible on Tab", async ({ page }) => {
    test.skip(test.info().project.name.startsWith("mobile"), "tab focus is checked on keyboard projects")
    await richFarm(page)
    await openSite(page, "bank")
    await expect(visible(page, "bank-home")).toBeVisible()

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
