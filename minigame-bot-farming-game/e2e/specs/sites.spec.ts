import { expect, test, type Page } from "@playwright/test"
import { active, dispatch, gotoFresh, importSave, openSite, view, visible } from "../support/app.ts"
import { editableSave, makeStorySave } from "../support/save.ts"

async function richFarm(page: Page): Promise<void> {
  await gotoFresh(page)
  const save = editableSave(await makeStorySave(page, 9, { cash: 1000, siteBalance: 30 }))
  save.bookmarks = ["zoomail", "playcash", "bank", "autotap-shop"]
  await importSave(page, save)
  await dispatch(page, { type: "installExtension" })
  const deviceId = await dispatch(page, { type: "buyDevice", model: "burner" })
  if (deviceId !== undefined) await dispatch(page, { type: "setDeviceGame", deviceId, game: "hop" })
}

test.describe("sites", () => {
  test.setTimeout(120_000)

  test("New Tab searches and keeps every unlocked bookmark", async ({ page }) => {
    await richFarm(page)
    await openSite(page, "newtab")
    await expect(visible(page, "newtab-clock")).toBeVisible()
    await expect(visible(page, "newtab-bookmarks")).toContainText("ZooMail")
    await expect(page.locator('[data-testid^="bookmark-"]:visible')).toHaveCount(5)

    await page.getByTestId("newtab-search").fill("cats")
    await page.getByTestId("newtab-search").press("Enter")
    await expect(visible(page, "newtab-results")).toBeVisible()
    await expect(visible(page, "newtab-results")).toContainText(/No results for "cats"/i)
    await page.getByTestId("newtab-home").click()
    await expect(visible(page, "newtab-clock")).toBeVisible()
  })

  test("ZooMail shows the mailbox, a message and the premium compose dialog", async ({ page }) => {
    await richFarm(page)
    await openSite(page, "zoomail")
    await expect(active(page).locator(".site-zoomail")).toBeVisible()
    await expect(visible(page, "zm-folders")).toContainText("Inbox")
    await expect(page.locator('[data-testid="zm-message-row"]:visible').first()).toBeVisible()
    await page.locator('[data-testid="zm-message-row"]:visible').first().click()
    await expect(visible(page, "zm-message-subject")).not.toBeEmpty()

    await page.getByTestId("zm-compose").click()
    await expect(visible(page, "zm-compose-dialog")).toContainText("$4.99")
    await visible(page, "zm-compose-dialog").getByRole("button", { name: "Never mind" }).click()
    await expect(visible(page, "zm-compose-dialog")).toHaveCount(0)
  })

  test("PlayCash loads the lobby, player, cash-out, VIP and account routes", async ({ page }) => {
    await richFarm(page)
    await openSite(page, "playcash")
    await expect(active(page).locator(".site-playcash")).toBeVisible()
    await expect(visible(page, "pc-lobby-balance")).toHaveText("$30.00")
    await expect(page.locator('[aria-label="Advertisement"]:visible').first()).toBeVisible()

    await page.getByTestId("pc-game-hop").click()
    await expect(visible(page, "pc-screen")).toBeVisible()
    await expect(visible(page, "play-canvas")).toBeVisible()
    await expect(active(page).getByRole("heading", { level: 1 })).toHaveText("Hoppy Gap")

    await page.getByTestId("pc-cashout-link").click()
    await expect(visible(page, "pc-cashout-balance")).toContainText("$30.00")
    await expect(visible(page, "pc-link-bank")).toBeVisible()

    await page.getByTestId("pc-vip-link").click()
    await expect(visible(page, "pc-vip-tier")).toContainText("Free")
    await expect(page.getByTestId("pc-tier-network.plus")).toBeVisible()

    await page.getByTestId("pc-account-link").click()
    await expect(visible(page, "pc-standing")).toContainText("Good standing")
    await expect(active(page).getByRole("heading", { level: 1 })).toContainText("Hi, e2e.player")
  })

  test("a locked PlayCash game shows its price and unlocks with PlayCash credits", async ({ page }) => {
    await richFarm(page)
    await openSite(page, "playcash")
    await page.getByTestId("pc-game-stack").click()
    await expect(visible(page, "pc-locked-game")).toBeVisible()
    await expect(visible(page, "pc-locked-game")).toContainText("$25.00")
    await expect(visible(page, "pc-unlock-game")).toBeEnabled()
    await page.getByTestId("pc-unlock-game").click()
    await expect(visible(page, "pc-locked-game")).toHaveCount(0)
    await expect(visible(page, "play-canvas")).toBeVisible()
    await expect.poll(() => view(page).then((data) => data.ownedGames.includes("stack"))).toBe(true)
    await expect.poll(() => view(page).then((data) => data.siteBalance)).toBeCloseTo(5, 2)
  })

  test("Neighborly Bank loads the summary and its statement and security pages", async ({ page }) => {
    await richFarm(page)
    await openSite(page, "bank")
    await expect(active(page).locator("[data-testid=site-bank]")).toBeVisible()
    await expect(visible(page, "bank-balance")).toHaveText("$0.00")
    await expect(visible(page, "bank-account-number")).toContainText("••••")

    await page.getByTestId("bank-nav-statements").click()
    await expect(visible(page, "bank-statements")).toBeVisible()
    await page.getByTestId("bank-nav-security").click()
    await expect(visible(page, "bank-security")).toBeVisible()
    await expect(active(page).getByRole("heading", { level: 1 })).toContainText("security")
    await page.getByTestId("bank-nav-home").click()
    await expect(visible(page, "bank-home")).toBeVisible()
  })

  test("the onion shop loads every market section and its fake banners", async ({ page }) => {
    await richFarm(page)
    await openSite(page, "shop")
    await expect(active(page).locator("[data-testid=site-autotap-shop]")).toBeVisible()
    await expect(visible(page, "shop-home")).toBeVisible()
    await expect(active(page).getByRole("heading", { level: 1 })).toContainText("AutoTap Pro v6.6.6")
    await expect(page.locator('[aria-label="Advertisement"]:visible').first()).toBeVisible()

    await page.getByTestId("shop-nav-market").click()
    for (const section of ["hardware", "functions", "plans", "scripts", "proxies"]) {
      await expect(page.getByTestId(`shop-section-${section}`)).toBeVisible()
    }
    await page.getByTestId("shop-nav-functions").click()
    await expect(page.getByTestId("shop-item-cam.clip")).toBeVisible()
    await page.getByTestId("shop-nav-hardware").click()
    await expect(page.getByTestId("shop-item-burner")).toBeVisible()
  })

  test("the AutoTap dashboard loads overview, instances and scripts", async ({ page }) => {
    await richFarm(page)
    await openSite(page, "dashboard")
    await expect(active(page).locator("[data-testid=site-autotap]")).toBeVisible()
    await expect(visible(page, "autotap-overview")).toBeVisible()
    await expect(active(page).getByRole("heading", { level: 1 })).toHaveText("Good morning, operator.")

    await page.getByTestId("autotap-nav-instances").click()
    await expect(visible(page, "autotap-instance-grid")).toBeVisible()
    const device = (await view(page)).devices.find((entry) => entry.id !== "personal")
    expect(device).toBeDefined()
    await page.getByTestId(`autotap-instance-${device!.id}`).click()
    await expect(visible(page, "autotap-detail")).toContainText(device!.name)
    await expect(visible(page, "autotap-console")).toBeVisible()

    await page.getByTestId("autotap-nav-scripts").click()
    await expect(visible(page, "autotap-scripts")).toBeVisible()
    await expect(visible(page, "editor-textarea")).toBeVisible()
    await expect(visible(page, "char-count")).toContainText("/")
    if (test.info().project.name.startsWith("mobile")) {
      await page.getByTestId("open-program-list").click()
      await expect(visible(page, "program-drawer")).toContainText("Hoppy Gap starter")
    } else {
      await expect(active(page).locator(".at-program-list")).toContainText("Hoppy Gap starter")
    }
  })

  test("a broke account sees why each shop purchase is disabled", async ({ page }) => {
    await gotoFresh(page)
    await importSave(page, await makeStorySave(page, 10, { cash: 0 }))
    await openSite(page, "shop")
    await page.getByTestId("shop-nav-functions").click()
    const peek = visible(page, "shop-buy-cam.clip")
    await expect(peek).toBeDisabled()
    await expect(peek).toHaveText("need $10.00 more")

    await page.getByTestId("shop-nav-hardware").click()
    const burner = visible(page, "shop-buy-burner")
    await expect(burner).toBeDisabled()
    await expect(burner).toHaveText("need $8.00 more")
  })
})
