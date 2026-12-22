import { buildSave, expect, FARMER, loadSave, test } from "../e2e/fixtures.ts"

// Safari is the owner's main browser and its engine differs from Chrome's: the bot sandbox once
// failed to load there (a BigInt too big for JavaScriptCore) while every Chrome test passed.
test("a bot plays and scores in Safari's engine", async ({ page }) => {
  await loadSave(
    page,
    buildSave([...FARMER, { type: "setSlot", index: 0, game: "bonk", enabled: true }]),
  )
  await page.goto("/?fast")
  const panel = page.getByRole("complementary", { name: "FARMhand" })
  if (!(await panel.isVisible())) await page.getByRole("button", { name: "FARMhand" }).click()
  const slot = panel.locator("section", { has: page.getByRole("heading", { name: "BOT #1" }) })
  await expect(slot).toContainText(/score [1-9]/, { timeout: 15_000 })
})
