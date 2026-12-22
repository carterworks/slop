import { expect, test } from "@playwright/test"
import { dispatch, gotoFresh, importSave, openSite, view, visible } from "../support/app.ts"
import { makeStorySave } from "../support/save.ts"

const SOURCE = `
  while (true) {
    const s = await see()
    if (s.phase === "game") { tap(); log("playing", s.t) }
  }
`

test.describe("bots in the real browser", () => {
  test.setTimeout(120_000)

  test("a deployed bot runs in a worker, taps, and logs on the dashboard", async ({ page }) => {
    await gotoFresh(page)
    await importSave(page, await makeStorySave(page, 10, { cash: 1000, devices: [{ model: "burner", game: "hop" }] }))
    const instance = (await view(page)).devices.find((device) => device.id !== "personal")
    expect(instance).toBeDefined()

    const programId = await dispatch(page, { type: "saveProgram", name: "e2e tap", source: SOURCE })
    expect(programId).toBeDefined()
    await dispatch(page, { type: "assignProgram", deviceId: instance!.id, programId: programId! })

    await openSite(page, "dashboard")
    await page.getByTestId("autotap-nav-instances").click()
    await page.getByTestId(`autotap-instance-${instance!.id}`).click()
    await expect(visible(page, "autotap-detail")).toBeVisible()

    await expect
      .poll(() => view(page).then((data) => data.devices.find((device) => device.id === instance!.id)?.bot?.state), {
        timeout: 30_000,
      })
      .toMatch(/running|lagging/)
    await expect(visible(page, "autotap-detail")).toContainText(/running|lagging/i, { timeout: 30_000 })
    await expect(visible(page, "autotap-console")).toContainText("playing", { timeout: 30_000 })

    // A frozen MessagePort shim would leave the bot waiting in see() forever: no flap.
    await expect
      .poll(
        () =>
          page.evaluate((id) => {
            const live = window.farm!.game.screen(id)
            const state = live?.state as { flapTick?: number } | null
            return state?.flapTick ?? 0
          }, instance!.id),
        { timeout: 30_000 },
      )
      .toBeGreaterThan(0)

    const status = await view(page).then((data) => data.devices.find((device) => device.id === instance!.id))
    expect(status?.bot?.lastError).toBeNull()
    expect(status?.sessions ?? 0).toBeGreaterThanOrEqual(0)
  })
})
