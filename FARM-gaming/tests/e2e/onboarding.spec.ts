import type { Locator } from "@playwright/test"
import { buildSave, expect, go, loadSave, MEMBER, sitePage, test } from "./fixtures.ts"

async function signUpWizard(site: Locator, name: string, username: string) {
  await site.getByLabel(/name/i).first().fill(name)
  await site.getByLabel(/username/i).fill(username)
  await site.getByRole("button", { name: /next|continue/i }).click()
  await site.getByLabel(/^password/i).fill("hunter22")
  await site.getByLabel(/confirm|again/i).fill("hunter22")
  await site.getByRole("button", { name: /next|continue/i }).click()
  // The CAPTCHA answer is exposed for tests via a data attribute; see signup step 3.
  const answer = await site.locator("[data-captcha-answer]").getAttribute("data-captcha-answer")
  await site.getByLabel(/letters|characters|word/i).fill(answer ?? "")
  await site.getByRole("button", { name: /create|sign up|finish/i }).click()
}

test("a new player signs up for Omnivore from the start page", async ({ fresh: page }) => {
  await page.goto("/?fast")
  const site = sitePage(page)
  await site
    .getByRole("link", { name: /Omnivore Account/ })
    .first()
    .click()
  await expect(page.getByRole("textbox", { name: "Address" })).toHaveValue(/omnivore\.com\/signup/)

  await signUpWizard(site, "Pat", "pat_2006")
  await expect(site.getByText(/OmniMail/).first()).toBeVisible()
  await go(page, "mail.omnivore.com")
  await expect(site.getByText("Welcome to Omnivore, Pat!")).toBeVisible()
})

test("a member plays a game and cashes out", async ({ page }) => {
  await loadSave(page, buildSave(MEMBER))
  await page.goto("/?fast")
  await go(page, "buxbonanza.biz/play/math")
  const site = sitePage(page)
  // Scoped to the stage: ads on the page have their own "play" buttons.
  await site.locator("[data-game-stage]").getByRole("button", { name: /play/i }).click()

  const question = site.locator("[data-question]")
  await expect(question).toBeVisible({ timeout: 6_000 })
  // Twenty right answers, then five wrong ones to end the round instead of waiting out the clock.
  let previous = ""
  for (let i = 0; i < 25; i++) {
    // Identical back-to-back questions are possible but rare; don't fail on them.
    await expect(question)
      .not.toHaveAttribute("data-question", previous, { timeout: 1_500 })
      .catch(() => {})
    // Answers are ignored while the next question loads (the answer pad is dimmed).
    await expect(site.locator("[data-loading]")).toHaveCount(0)
    previous = (await question.getAttribute("data-question")) ?? ""
    const [a, op, b] = previous.split(" ")
    const x = Number(a)
    const y = Number(b)
    const answer = String(op === "+" ? x + y : op === "-" ? x - y : x * y)
    const texts = await site
      .locator("button[data-slot][aria-label]")
      .evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? ""))
    const pick = i < 20 ? answer : (texts.find((t) => t.trim() !== answer) ?? answer)
    await site.getByRole("button", { name: pick, exact: true }).first().click()
  }
  await expect(site.getByText(/You scored .* and earned/)).toBeVisible({ timeout: 10_000 })

  await go(page, "buxbonanza.biz/cashout")
  await site.getByRole("button", { name: "CASH OUT NOW" }).click()
  await expect(site.getByText(/CHA-CHING/)).toBeVisible()

  await go(page, "bank.omnivore.com")
  await expect(site.getByText(/BUXBONANZA PAYOUTS/).first()).toBeVisible()
})

test("each Omnivore account is its own save, and the player can switch between them", async ({
  page,
}) => {
  await loadSave(page, buildSave(MEMBER))
  await page.goto("/?fast")
  await go(page, "omnivore.com/login")
  const site = sitePage(page)

  await site.getByRole("button", { name: "Create a new account" }).click()
  await signUpWizard(site, "Sam", "second_sam")
  await expect(site.getByText(/OmniMail/).first()).toBeVisible()

  await go(page, "omnivore.com/account")
  const accounts = site.getByRole("region", { name: "Accounts on this computer" })
  await expect(accounts.getByText("second_sam@omnivore.com")).toBeVisible()
  await accounts.getByRole("button", { name: /Switch to Tess/ }).click()

  await expect(site.getByLabel("Username")).toHaveValue("tester")
  await site.getByLabel("Password").fill("hunter22")
  await site.getByRole("button", { name: "Sign in" }).click()
  await go(page, "omnivore.com/account")
  await expect(site.getByText("tester@omnivore.com").first()).toBeVisible()

  await site.getByRole("button", { name: "Sign out", exact: true }).click()
  await expect(site.getByRole("link", { name: "Sign in" }).first()).toBeVisible()
})
