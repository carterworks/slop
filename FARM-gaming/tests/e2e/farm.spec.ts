import { buildSave, expect, FARMER, go, loadSave, RICH_MEMBER, sitePage, test } from "./fixtures.ts"

test("a rich member buys FARMhand, installs it, and a bot earns Bux", async ({ page }) => {
  await loadSave(page, buildSave(RICH_MEMBER))
  await page.goto("/?fast")
  await go(page, "b0tfarm.tk/shop")
  const site = sitePage(page)

  await site.getByRole("button", { name: "$12.99" }).click()
  await page.getByRole("button", { name: "Allow" }).click()
  await expect(site.getByText(/payment accepted/)).toBeVisible()

  await site.getByRole("button", { name: /DOWNLOAD FARMhand/ }).click()
  await page.getByRole("alert").getByRole("button", { name: "Allow" }).click()
  const install = page.getByRole("button", { name: "Install Now", exact: true })
  await expect(install).toBeEnabled({ timeout: 5_000 })
  await install.click()

  const panel = page.getByRole("complementary", { name: "FARMhand" })
  await expect(panel).toBeVisible()
  await panel.getByRole("button", { name: "START" }).click()
  await expect(panel.getByText("farming")).toBeVisible()
})

test("a bot with better rules finishes games and gets paid", async ({ page }) => {
  test.slow()
  await loadSave(page, buildSave(FARMER))
  await page.goto("/?fast")
  await page.getByRole("button", { name: "FARMhand" }).click()
  const panel = page.getByRole("complementary", { name: "FARMhand" })

  await panel.getByRole("tab", { name: "Rules" }).click()
  await panel.getByLabel("rules for").selectOption("bonk")
  // The starter bonks anything, the cat included; pick gophers instead, and stop dawdling.
  await panel.getByRole("combobox", { name: "Rule 1 kind" }).selectOption("gopher")
  await panel.getByRole("combobox", { name: "Rule 2 ms" }).selectOption("30")
  await panel.getByRole("button", { name: "SAVE" }).click()
  await panel.getByRole("button", { name: "test run" }).click()
  await expect(panel.getByText(/test game finished/)).toBeVisible({ timeout: 15_000 })

  await panel.getByRole("tab", { name: "Bots" }).click()
  await panel.getByRole("button", { name: "START" }).click()
  // A bonk game is 30s of game time at 1x; wait for one payout.
  await expect(panel.getByText(/games 1/)).toBeVisible({ timeout: 45_000 })
})

test("rules are edited with pickers and reordered, and drafts survive a tab switch", async ({
  page,
}) => {
  await loadSave(page, buildSave(FARMER))
  await page.goto("/?fast")
  await page.getByRole("button", { name: "FARMhand" }).click()
  const panel = page.getByRole("complementary", { name: "FARMhand" })
  await panel.getByRole("tab", { name: "Rules" }).click()
  await panel.getByLabel("rules for").selectOption("bonk")

  // Locked options name the Block Pack that unlocks them.
  await expect(
    panel.getByRole("option", { name: /leaving soonest \(Block Pack 1\)/ }),
  ).toBeDisabled()

  await panel.getByRole("button", { name: "+ add rule" }).click()
  await expect(panel.getByRole("button", { name: "+ add rule" })).toBeDisabled()
  const rules = panel.getByRole("list", { name: "Bonk-a-Gopher rules" }).getByRole("listitem")
  await expect(rules).toHaveCount(3)

  // Drag rule 3 to the top by its handle.
  const handle = panel.getByRole("button", { name: /Move rule 3/ })
  const top = await rules.first().boundingBox()
  const from = await handle.boundingBox()
  await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2)
  await page.mouse.down()
  await page.mouse.move(from!.x + from!.width / 2, top!.y + 4, { steps: 8 })
  await page.mouse.up()
  await expect(panel.getByRole("combobox", { name: "Rule 1 WHEN" })).toHaveValue("always")

  await panel.getByRole("tab", { name: "Bots" }).click()
  await panel.getByRole("tab", { name: "Rules" }).click()
  await expect(rules).toHaveCount(3)
  await expect(panel.getByRole("button", { name: "SAVE" })).toBeEnabled()
})
