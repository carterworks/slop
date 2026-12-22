/**
 * Screenshots sim URLs at desktop and phone sizes, for visual review.
 *
 *   node scripts/shoot.ts <outDir> [stage] [url ...]
 *
 * `stage` is a debug scenario id from src/debug/scenarios.ts (fresh, signed, member,
 * cashout, rich, farmer, farming, captcha, vip, won): the same states as the debug panel. SHOOT_ACTION=play clicks the game's play button and waits
 * through the countdown; SHOOT_ACTION=panel opens FARMhand. Needs a dev server on BASE_URL (default http://localhost:5173).
 */
import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { chromium, devices } from "playwright"
import { buildScenario, isScenarioId, SCENARIOS } from "../src/debug/scenarios.ts"
import { DEBUG_KEY } from "../src/debug/flag.ts"
import { SAVE_KEY } from "../src/world/store.ts"

const [outDir = "shots", stage = "member", ...urls] = process.argv.slice(2)
const base = process.env.BASE_URL ?? "http://localhost:5173"
const chrome = process.env.CHROME_PATH ?? "/run/current-system/sw/bin/google-chrome-stable"
if (!isScenarioId(stage)) {
  console.error(`unknown stage "${stage}"; use one of: ${SCENARIOS.map((x) => x.id).join(", ")}`)
  process.exit(2)
}
const save = stage === "fresh" ? null : JSON.stringify(buildScenario(stage, Date.now()))
const targets = urls.length > 0 ? urls : ["start.wayfarer"]

mkdirSync(outDir, { recursive: true })
const browser = await chromium.launch({ executablePath: chrome })
const errors: string[] = []
for (const [name, device] of [
  ["desktop", { viewport: { width: 1280, height: 860 } }],
  ["phone", devices["Pixel 7"]],
] as const) {
  const context = await browser.newContext({ ...device })
  await context.addInitScript(
    ([key, value, debugKey]) => {
      if (value) localStorage.setItem(key, value)
      else localStorage.removeItem(key)
      // The dev server turns the debug panel on by default; keep its button out of shots.
      localStorage.setItem(debugKey, "0")
    },
    [SAVE_KEY, save, DEBUG_KEY] as const,
  )
  const page = await context.newPage()
  page.on("pageerror", (e) => errors.push(`${name}: ${e.message}`))
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`${name} console: ${m.text()}`)
  })
  for (const url of targets) {
    await page.goto(`${base}/?fast`)
    const address = page.getByRole("textbox", { name: "Address" })
    await address.fill(url)
    await address.press("Enter")
    await page.waitForTimeout(900)
    if (process.env.SHOOT_ACTION === "play") {
      await page.locator("[data-game-stage]").getByRole("button", { name: /play/i }).first().click()
      await page.waitForTimeout(3400)
    } else if (process.env.SHOOT_ACTION === "panel") {
      await page.getByRole("button", { name: "FARMhand" }).click()
      await page.waitForTimeout(stage === "farming" ? 2500 : 600)
    }
    const file = join(outDir, `${name}-${url.replace(/[^a-z0-9]+/gi, "_")}.png`)
    await page.screenshot({ path: file, fullPage: false })
    console.info(file)
  }
  await context.close()
}
await browser.close()
if (errors.length > 0) {
  console.error(errors.join("\n"))
  process.exitCode = 1
}
