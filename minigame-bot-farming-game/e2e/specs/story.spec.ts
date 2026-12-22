import { expect, test } from "@playwright/test"
import {
  active,
  clearToasts,
  gotoFresh,
  importSave,
  mailRow,
  openInbox,
  readSave,
  switchTab,
  tabCount,
  view,
  visible,
  waitForBeat,
} from "../support/app.ts"
import { editableSave } from "../support/save.ts"
import { earnOneAd } from "../support/play.ts"

/**
 * The whole scripted story through the real browser chrome and all six sites, ending with a
 * deployed bot earning on the dashboard. It is deliberately one long test: every later beat
 * depends on money, emails and tabs produced by the earlier ones.
 */
test.describe("the story through the browser", () => {
  test.setTimeout(360_000)

  test("sign up, get paid, cash out, find the extension, then let a bot do it", async ({ page }) => {
    const mobile = test.info().project.name.startsWith("mobile")
    await gotoFresh(page)

    // Beat 0-1: the New Tab bookmark leads to ZooMail, and signing up creates the inbox.
    await expect(visible(page, "newtab-bookmarks")).toContainText("ZooMail")
    await page.getByTestId("bookmark-zoomail").click()
    await expect(visible(page, "zm-signup")).toBeVisible()
    await page.getByTestId("zm-username").fill("story.player")
    await page.getByTestId("zm-password").fill("correct horse battery")
    await page.getByTestId("zm-terms").check()
    await expect(page.getByTestId("zm-create")).toBeEnabled()
    await page.getByTestId("zm-create").click()
    await expect(visible(page, "zm-mail")).toBeVisible()

    await expect(page.locator('[data-testid="zm-message-row"]:visible')).toHaveCount(1)
    await mailRow(page, "Welcome to ZooMail").click()
    await expect(visible(page, "zm-message-subject")).toHaveText("Welcome to ZooMail")

    // Beat 2: eight seconds of game time later the PlayCash spam arrives in the inbox.
    await openInbox(page)
    await expect(page.locator('[data-testid="zm-message-row"]:visible').filter({ hasText: "SELECTED" })).toBeVisible({
      timeout: 30_000,
    })
    await mailRow(page, "SELECTED").click()
    await expect(visible(page, "zm-spam-banner")).toContainText(/looks like spam/i)
    await expect(visible(page, "zm-message-subject")).toContainText("Earn REAL MONEY")

    // Beat 3: claiming the bonus opens PlayCash in a new tab; joining creates the account.
    const beforeClaim = await tabCount(page)
    await visible(page, "zm-link").filter({ hasText: "CLAIM" }).click()
    await expect.poll(() => tabCount(page)).toBe(beforeClaim + 1)
    await expect(active(page).locator(".site-playcash")).toBeVisible()
    await page.getByTestId("pc-join-cta").click()
    await page.getByTestId("pc-join-age").check()
    await expect(page.getByTestId("pc-join-submit")).toBeEnabled()
    await page.getByTestId("pc-join-submit").click()
    await expect(visible(page, "pc-lobby-balance")).toBeVisible()
    await waitForBeat(page, 3)

    // Beat 4: play a real round and close the ad; the PlayCash balance starts moving.
    await page.getByTestId("pc-hero-play").click()
    await expect(visible(page, "play-canvas")).toBeVisible()
    await earnOneAd(page)
    const afterAd = await view(page)
    expect(afterAd.stats.adsCompleted).toBeGreaterThan(0)
    expect(afterAd.siteBalance).toBeGreaterThan(0)
    await expect(visible(page, "pc-balance")).toContainText(/\$\d/)

    // A short first ad leaves under $2, so top the PlayCash balance up through the shell's
    // import path rather than grinding several more rounds.
    const toppedUp = editableSave(await readSave(page))
    toppedUp.siteBalance = Math.max(toppedUp.siteBalance, 2.5)
    await importSave(page, toppedUp)
    await waitForBeat(page, 5)

    // Beat 5: the cash-out email opens the cash-out page, which asks for a bank.
    await switchTab(page, /ZooMail/)
    await openInbox(page)
    await mailRow(page, "CASH OUT").click()
    await visible(page, "zm-link").filter({ hasText: "Cash out" }).click()
    await expect(visible(page, "pc-cashout-balance")).toContainText("$2.50")
    await page.getByTestId("pc-link-bank").click()
    await expect(visible(page, "pc-no-bank")).toContainText(/No account found/i)

    // Beat 6: BankBridge sends the player to neighborly.bank, which opens in its own tab.
    const beforeBank = await tabCount(page)
    await visible(page, "pc-no-bank")
      .getByRole("button", { name: /OPEN NEIGHBORLY/i })
      .click()
    await expect.poll(() => tabCount(page)).toBe(beforeBank + 1)
    await expect(active(page).locator("[data-testid=site-bank]")).toBeVisible()
    await expect(visible(page, "bank-open-form")).toBeVisible()
    await page.getByTestId("bank-name").fill("Casey Carter")
    await page.getByTestId("bank-maiden-name").fill("Smith")
    await page.getByTestId("bank-seal-anchor").check()
    await page.getByTestId("bank-open-submit").click()
    await expect(visible(page, "bank-home")).toBeVisible()
    await expect(visible(page, "bank-balance")).toHaveText("$0.00")
    await waitForBeat(page, 6)

    // Beat 7-8: link the account, cash out, and let the 3-second transfer land.
    await switchTab(page, /Cash Out — PlayCash/)
    await expect(visible(page, "pc-cashout-balance")).toBeVisible()
    await page.getByTestId("pc-link-bank").click()
    await expect(visible(page, "pc-bank-found")).toBeVisible()
    await page.getByTestId("pc-bank-connect").click()
    await expect(visible(page, "pc-bank-linked")).toBeVisible()
    await page.getByTestId("pc-cashout-amount").fill("2")
    await expect(page.getByTestId("pc-cashout-submit")).toBeEnabled()
    await page.getByTestId("pc-cashout-submit").click()
    await expect(visible(page, "pc-pending-transfers")).toContainText("$2.00")
    await expect.poll(() => view(page).then((data) => data.cash), { timeout: 20_000 }).toBeCloseTo(1.9, 2)
    await expect(visible(page, "pc-pending-transfers")).toHaveCount(0)

    await switchTab(page, /Neighborly Bank/)
    await expect(visible(page, "bank-balance")).toHaveText("$1.90")

    // Beat 9: twenty seconds after the transfer, the growthhacks email links to the onion.
    await switchTab(page, /ZooMail/)
    await openInbox(page)
    const growthhacks = mailRow(page, "tired of tapping")
    await expect(growthhacks).toBeVisible({ timeout: 40_000 })
    await growthhacks.click()
    await expect(visible(page, "zm-message-subject")).toContainText("tired of tapping")
    const beforeShop = await tabCount(page)
    await visible(page, "zm-link").filter({ hasText: "autotap.onion" }).click()
    await expect.poll(() => tabCount(page)).toBe(beforeShop + 1)
    await expect(active(page).locator("[data-testid=site-autotap-shop]")).toBeVisible()

    // Beat 10: install the free trial, accept the permissions, and open the dashboard.
    await expect(visible(page, "shop-install")).toBeVisible()
    await page.getByTestId("shop-install").click()
    await expect(visible(page, "shop-permission-dialog")).toBeVisible()
    await expect(visible(page, "shop-permission-dialog")).toContainText("Read and change all your data on all websites")
    await expect(visible(page, "shop-permission-dialog")).toContainText("Pretend to be you")
    await page.getByTestId("shop-permission-add").click()
    await expect.poll(() => view(page).then((data) => data.account.extension)).toBe(true)

    if (mobile) {
      // The mobile chrome has no extension button (reported as a fixme in shell.spec); the
      // installed shop page is the only route to the dashboard on a phone.
      await expect(page.getByTestId("toolbar-ext")).toHaveCount(0)
      await expect(visible(page, "shop-open-dashboard")).toBeVisible()
      await page.getByTestId("shop-open-dashboard").click()
    } else {
      await expect(visible(page, "toolbar-ext")).toBeVisible()
      await clearToasts(page)
      await page.getByTestId("toolbar-ext").click()
      await expect(visible(page, "autotap-popup")).toBeVisible()
      await expect(visible(page, "autotap-popup")).toContainText(/instances/i)
      await page.getByTestId("autotap-popup-open").click()
    }
    await expect(active(page).locator("[data-testid=site-autotap]")).toBeVisible()
    await expect(active(page).getByRole("heading", { level: 1 })).toHaveText("Good morning, operator.")
    await waitForBeat(page, 10)

    // Automation: with bank money, buy Screen Peek and a Background Tab from the shop, then
    // point the preloaded starter at the new instance through the dashboard UI.
    const withCash = editableSave(await readSave(page))
    withCash.cash = 1000
    await importSave(page, withCash)
    await clearToasts(page)
    await page.getByRole("button", { name: "Open the AutoTap shop" }).click()
    await expect(active(page).locator("[data-testid=site-autotap-shop]")).toBeVisible()
    const buyPeek = visible(page, "shop-buy-cam.clip")
    await expect(buyPeek).toBeEnabled()
    await buyPeek.click()
    await expect.poll(() => view(page).then((data) => data.ownedUpgrades.includes("cam.clip"))).toBe(true)
    const buyTab = visible(page, "shop-buy-burner")
    await expect(buyTab).toBeEnabled()
    await buyTab.click()
    await expect
      .poll(() => view(page).then((data) => data.devices.filter((device) => device.id !== "personal").length))
      .toBe(1)

    await switchTab(page, /AutoTap Pro — Overview/)
    await page.getByTestId("autotap-nav-instances").click()
    await expect(visible(page, "autotap-instance-grid")).toBeVisible()
    const instance = (await view(page)).devices.find((device) => device.id !== "personal")
    expect(instance, "the shop purchase created an instance").toBeDefined()
    await visible(page, `autotap-instance-${instance!.id}`).click()
    await expect(visible(page, "autotap-detail")).toBeVisible()

    await page.getByTestId("autotap-game-select").click()
    await page.getByRole("option", { name: "Hoppy Gap", exact: true }).click()
    await expect
      .poll(() => view(page).then((data) => data.devices.find((device) => device.id === instance!.id)?.game))
      .toBe("hop")
    await page.getByTestId("autotap-script-select").click()
    await page.getByRole("option", { name: "Hoppy Gap starter", exact: true }).click()
    await expect
      .poll(() => view(page).then((data) => data.devices.find((device) => device.id === instance!.id)?.bot?.state))
      .toMatch(/running|lagging|starting/)

    const playcashBefore = await visible(page, "autotap-playcash").innerText()
    const siteBefore = (await view(page)).siteBalance
    await expect(visible(page, "autotap-detail")).toContainText(/running|lagging/i, { timeout: 30_000 })
    // The first ad can belong to the unattended round (invalid traffic); a real paid
    // impression follows within a couple of rounds.
    await expect
      .poll(
        () => view(page).then((data) => data.devices.find((device) => device.id === instance!.id)?.adsCompleted ?? 0),
        { timeout: 150_000 },
      )
      .toBeGreaterThan(0)
    await expect.poll(() => visible(page, "autotap-playcash").innerText(), { timeout: 60_000 }).not.toBe(playcashBefore)
    expect((await view(page)).siteBalance).toBeGreaterThan(siteBefore)
  })
})
