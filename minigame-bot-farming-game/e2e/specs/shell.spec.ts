import { expect, test, type Page } from "@playwright/test"
import {
  active,
  clearToasts,
  expectNoHorizontalScroll,
  gotoFresh,
  importSave,
  isMobile,
  newTab,
  openSite,
  switchTab,
  tabCount,
  view,
  visible,
  waitForFarm,
} from "../support/app.ts"
import { makeStorySave } from "../support/save.ts"

async function storyPage(page: Page, beat = 5): Promise<void> {
  await gotoFresh(page)
  await importSave(page, await makeStorySave(page, beat, { cash: 50, siteBalance: 5 }))
}

async function addressText(page: Page): Promise<string> {
  if (await isMobile(page)) return page.getByTestId("address-bar").innerText()
  return page.getByTestId("address-bar").inputValue()
}

test.describe("browser shell", () => {
  test.setTimeout(90_000)

  test("tabs open, switch, and close", async ({ page }) => {
    const mobile = test.info().project.name.startsWith("mobile")
    await storyPage(page)

    await openSite(page, "zoomail")
    await newTab(page)
    await openSite(page, "playcash")
    expect(await tabCount(page)).toBe(3)

    await switchTab(page, /ZooMail/)
    await expect(active(page).locator(".site-zoomail")).toBeVisible()

    if (mobile) {
      await clearToasts(page)
      await page.getByTestId("tab-count").click()
      await expect(page.getByTestId("tab-switcher")).toBeVisible()
      await expect(page.getByTestId("tab-card")).toHaveCount(3)
      await page.getByTestId("tab-card-close").first().click()
      await expect(page.getByTestId("tab-card")).toHaveCount(2)
      await page.getByTestId("tab-card").first().click()
      await expect(page.getByTestId("tab-switcher")).toHaveCount(0)
      expect(await tabCount(page)).toBe(2)
    } else {
      await clearToasts(page)
      await page
        .locator(".tab-chip")
        .filter({ hasText: /ZooMail/ })
        .getByTestId("tab-close")
        .click()
      expect(await tabCount(page)).toBe(2)
      await expect(page.locator(".tab-chip").filter({ hasText: /ZooMail/ })).toHaveCount(0)
    }
  })

  test("back, forward and reload keep the site", async ({ page }) => {
    const mobile = test.info().project.name.startsWith("mobile")
    await storyPage(page)

    if (mobile) {
      await page.getByTestId("bookmark-zoomail").click()
      await expect(active(page).locator(".site-zoomail")).toBeVisible()
      await page.getByTestId("back").click()
      await expect(visible(page, "newtab-clock")).toBeVisible()
      await page.getByTestId("forward").click()
      await expect(active(page).locator(".site-zoomail")).toBeVisible()
    } else {
      await openSite(page, "zoomail.net")
      await openSite(page, "playcash.win")
      await page.getByTestId("back").click()
      await expect(active(page).locator(".site-zoomail")).toBeVisible()
      await page.getByTestId("forward").click()
      await expect(active(page).locator(".site-playcash")).toBeVisible()
    }

    const tabsBefore = await page.evaluate(() => localStorage.getItem("clickfarm.tabs.v1"))
    if (mobile) {
      await page.getByTestId("address-bar").click()
    } else {
      await clearToasts(page)
      await page.getByTestId("reload").click()
    }
    await expect.poll(() => page.evaluate(() => localStorage.getItem("clickfarm.tabs.v1"))).not.toBe(tabsBefore)
    await expect(active(page).locator(mobile ? ".site-zoomail" : ".site-playcash")).toBeVisible()
  })

  test("the address bar names the host and the connection", async ({ page }) => {
    await storyPage(page)

    await openSite(page, "zoomail")
    await expect.poll(() => addressText(page)).toContain("zoomail.net")
    await expect(visible(page, "address-lock")).toBeVisible()
    await expect(visible(page, "address-insecure")).toHaveCount(0)

    await openSite(page, "playcash")
    await expect.poll(() => addressText(page)).toContain("playcash.win")
    await expect(visible(page, "address-insecure")).toHaveText("Not secure")
    await expect(visible(page, "address-lock")).toHaveCount(0)

    await openSite(page, "shop")
    await expect.poll(() => addressText(page)).toContain("autotap.onion")
    await expect(visible(page, "address-insecure")).toBeVisible()

    await openSite(page, "bank")
    await expect.poll(() => addressText(page)).toContain("neighborly.bank")
    await expect(visible(page, "address-lock")).toBeVisible()
  })

  test("an unknown host lands on the New Tab no-results page", async ({ page }) => {
    test.skip(test.info().project.name.startsWith("mobile"), "the phone address bar is not editable")
    await storyPage(page)
    await clearToasts(page)
    const input = page.getByTestId("address-bar")
    await input.fill("definitely-not-a-site.invalid")
    await input.press("Enter")
    await expect(visible(page, "newtab-results")).toBeVisible()
    await expect(visible(page, "newtab-results")).toContainText(/No results for/i)
    await page.getByTestId("newtab-home").click()
    await expect(visible(page, "newtab-clock")).toBeVisible()
  })

  test("an unknown host shows the browser's DNS error page", async ({ page }) => {
    test.fixme(true, "the router turns unknown hosts into a New Tab search, never the DNS error page")
    await gotoFresh(page)
    await page.getByTestId("address-bar").fill("definitely-not-a-site.invalid")
    await page.getByTestId("address-bar").press("Enter")
    await expect(visible(page, "dns-error")).toBeVisible()
  })

  test("a known site that is not reachable yet shows the DNS error page", async ({ page }) => {
    test.skip(test.info().project.name.startsWith("mobile"), "the phone address bar is not editable")
    await gotoFresh(page)
    await clearToasts(page)
    const input = page.getByTestId("address-bar")
    await input.fill("playcash.win")
    await input.press("Enter")
    await expect(visible(page, "dns-error")).toBeVisible()
    await expect(visible(page, "dns-error")).toContainText(/this site can.t be reached/i)
    await expect(visible(page, "dns-error")).toContainText("playcash.win")
    await page.getByTestId("dns-newtab").click()
    await expect(visible(page, "newtab-clock")).toBeVisible()
  })

  test("tabs and progress survive a reload", async ({ page }) => {
    await storyPage(page)
    await openSite(page, "zoomail")
    await newTab(page)
    await openSite(page, "playcash")
    const cash = (await view(page)).cash
    expect(await tabCount(page)).toBe(3)

    await page.reload()
    await waitForFarm(page)
    await expect(page.getByTestId("browser")).toBeVisible()
    await expect.poll(() => tabCount(page)).toBe(3)
    await expect.poll(() => view(page).then((data) => data.cash)).toBeCloseTo(cash, 2)
    await expect(active(page).locator(".site-playcash")).toBeVisible()
    await switchTab(page, /ZooMail/)
    await expect(active(page).locator(".site-zoomail")).toBeVisible()
  })

  test("the settings menu toggles sound", async ({ page }) => {
    await storyPage(page)
    await clearToasts(page)
    await page.getByTestId("toolbar-menu").click()
    const sound = page.getByTestId("settings-mute")
    await expect(sound).toBeVisible()
    const before = await sound.getAttribute("aria-checked")
    await sound.click()
    await expect
      .poll(() => page.evaluate(() => localStorage.getItem("clickfarm.muted")))
      .toBe(before === "true" ? "1" : "0")
    await expect(sound).toHaveAttribute("aria-checked", before === "true" ? "false" : "true")
    await page.keyboard.press("Escape")
  })

  test("the mobile tab switcher creates, selects and closes tabs", async ({ page }) => {
    test.skip(!test.info().project.name.startsWith("mobile"), "the phone has a tab switcher instead of a strip")
    await storyPage(page)
    expect(await tabCount(page)).toBe(1)
    await page.getByTestId("tab-count").click()
    await expect(page.getByTestId("tab-switcher")).toBeVisible()
    await page.getByTestId("tab-switcher-new").click()
    await expect(visible(page, "newtab-clock")).toBeVisible()
    expect(await tabCount(page)).toBe(2)

    await page.getByTestId("tab-count").click()
    await expect(page.getByTestId("tab-card")).toHaveCount(2)
    await page.getByTestId("tab-card").first().click()
    await expect(page.getByTestId("tab-switcher")).toHaveCount(0)
    await expect(visible(page, "newtab-clock")).toBeVisible()
  })

  test("every site fits 360px without horizontal scrolling", async ({ page }) => {
    test.skip(!test.info().project.name.startsWith("mobile"), "narrow-phone layout")
    await page.setViewportSize({ width: 360, height: 740 })
    await storyPage(page, 10)
    for (const site of ["zoomail", "playcash", "bank", "shop", "dashboard"] as const) {
      await openSite(page, site)
      await expectNoHorizontalScroll(page)
    }
    await openSite(page, "newtab")
    await expectNoHorizontalScroll(page)
  })

  test("shell controls are at least 40px on touch", async ({ page }) => {
    test.skip(!test.info().project.name.startsWith("mobile"), "touch-target check")
    await storyPage(page)
    await newTab(page)
    await page.getByTestId("tab-count").click()
    await expect(page.getByTestId("tab-switcher")).toBeVisible()
    const sizes = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>(".mobile-bar button, .tab-switcher button")].map((element) => {
        const rect = element.getBoundingClientRect()
        return {
          label: element.getAttribute("aria-label") ?? element.textContent?.trim().slice(0, 24) ?? "",
          width: rect.width,
          height: rect.height,
        }
      }),
    )
    expect(sizes.length).toBeGreaterThan(4)
    for (const size of sizes) {
      expect(size.width, `${size.label} width`).toBeGreaterThanOrEqual(40)
      expect(size.height, `${size.label} height`).toBeGreaterThanOrEqual(40)
    }
  })

  test.fixme("focusing the address bar selects the address without throwing", async ({ page }) => {
    test.fixme(true, "AddressBar.onFocus queues event.currentTarget.select(); currentTarget is null by then")
    const errors: string[] = []
    page.on("pageerror", (error) => errors.push(error.message))
    await gotoFresh(page)
    await page.getByTestId("address-bar").click()
    await page.waitForTimeout(100)
    expect(errors).toEqual([])
    const selection = await page.evaluate(() => {
      const element = document.activeElement
      if (!(element instanceof HTMLInputElement)) return null
      return { start: element.selectionStart, end: element.selectionEnd, length: element.value.length }
    })
    expect(selection).not.toBeNull()
    expect(selection!.start).toBe(0)
    expect(selection!.end).toBe(selection!.length)
  })
})
