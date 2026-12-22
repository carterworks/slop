import { readFile } from "node:fs/promises"
import { expect, test, type Page } from "@playwright/test"
import {
  gotoFresh,
  gotoPage,
  importSave,
  importText,
  makeRichSave,
  readSave,
  stopPersonal,
  view,
  waitForFarm,
} from "../support/farm.ts"
import type { SaveData } from "../support/save-types.ts"

const SAVE_KEY = "clickfarm.save.v1"

async function storedSave(page: Page): Promise<SaveData | null> {
  return page.evaluate((key) => {
    const raw = localStorage.getItem(key)
    return raw === null ? null : (JSON.parse(raw) as SaveData)
  }, SAVE_KEY)
}

test.describe("persistence", () => {
  test.setTimeout(90_000)

  test("autosave survives a reload", async ({ page }) => {
    await gotoFresh(page)
    await makeRichSave(page, { cash: 77 })
    await stopPersonal(page)

    // Saving is scheduled by the app's own dispatch wrapper, so commit through the drawer.
    await gotoPage(page, "devices")
    await page.getByTestId("device-card-personal").click()
    const name = page.getByTestId("rename-device")
    await name.fill("Reload check")
    await name.press("Enter")

    await expect.poll(() => storedSave(page).then((save) => save !== null), { timeout: 10_000 }).toBe(true)
    const saved = await storedSave(page)
    expect(saved).not.toBeNull()
    expect(saved!.version).toBe(1)

    await page.reload()
    await waitForFarm(page)

    await expect.poll(() => view(page).then((data) => data.cash)).toBeCloseTo(saved!.cash, 5)
    const devices = (await view(page)).devices
    expect(devices).toHaveLength(1)
    expect(devices[0]?.name).toBe("Reload check")
  })

  test("export is a valid save and import restores it", async ({ page }) => {
    await gotoFresh(page)
    await makeRichSave(page, { cash: 321 })
    await stopPersonal(page)

    await page.getByTestId("settings-button").first().click()
    const downloadPromise = page.waitForEvent("download")
    await page.getByTestId("settings-export").click()
    const download = await downloadPromise
    const file = await download.path()
    expect(file).not.toBeNull()

    const save = JSON.parse(await readFile(file!, "utf8")) as SaveData
    expect(save.version).toBe(1)
    expect(typeof save.tick).toBe("number")
    expect(typeof save.cash).toBe("number")
    expect(Array.isArray(save.devices)).toBe(true)
    expect(save.devices[0]?.id).toBe("personal")
    expect(Array.isArray(save.programs)).toBe(true)

    const restoredDevices = [...save.devices]
    const personalIndex = restoredDevices.findIndex((device) => device.id === "personal")
    if (personalIndex >= 0) {
      restoredDevices[personalIndex] = {
        ...(restoredDevices[personalIndex] as SaveData["devices"][number]),
        game: null,
      }
    }
    const restored: SaveData = { ...save, cash: 4321, devices: restoredDevices }
    await importSave(page, restored)
    await expect.poll(() => view(page).then((data) => data.cash)).toBe(4321)
  })

  test("reset returns to a fresh farm after confirmation", async ({ page }) => {
    await gotoFresh(page)
    await makeRichSave(page, { cash: 4321, devices: [{ model: "burner" }] })
    expect((await view(page)).devices).toHaveLength(2)

    await page.getByTestId("settings-button").first().click()
    await page.getByTestId("settings-reset").click()
    await expect(page.getByTestId("reset-dialog")).toBeVisible()
    await page.getByTestId("settings-reset-confirm").click()
    await expect(page.getByText("Farm reset", { exact: true })).toBeVisible()

    await expect.poll(() => view(page).then((data) => data.cash)).toBe(0)
    const fresh = await view(page)
    expect(fresh.devices).toHaveLength(1)
    expect(fresh.devices[0]?.id).toBe("personal")
  })

  test("importing garbage shows an error and keeps the farm", async ({ page }) => {
    await gotoFresh(page)
    await makeRichSave(page, { cash: 654 })
    await stopPersonal(page)
    const before = await view(page)

    await importText(page, "{ definitely not a save")

    const after = await view(page)
    expect(after.cash).toBe(before.cash)
    expect(after.devices).toHaveLength(before.devices.length)
    expect(after.tick).toBeGreaterThanOrEqual(before.tick)
  })

  test("a save containing programs imports", async ({ page }) => {
    await gotoFresh(page)
    const base = await readSave(page)
    expect(base.programs.length).toBeGreaterThan(0)
    await importSave(page, { ...base, cash: 555 })
    await expect.poll(() => view(page).then((data) => data.cash)).toBe(555)
  })

  test("an import is persisted right away, so an immediate reload keeps it", async ({ page }) => {
    await gotoFresh(page)
    const base = await makeRichSave(page, { cash: 321 })
    await stopPersonal(page)

    await importSave(page, { ...base, cash: 2468 })
    // No autosave window may pass: storage must already hold the imported farm.
    await expect.poll(() => storedSave(page).then((save) => save?.cash)).toBe(2468)

    await page.reload()
    await waitForFarm(page)
    await expect.poll(() => view(page).then((data) => data.cash)).toBeCloseTo(2468, 5)
  })

  test("a reset is persisted right away, so an immediate reload stays fresh", async ({ page }) => {
    await gotoFresh(page)
    await makeRichSave(page, { cash: 4321, devices: [{ model: "burner" }] })

    await page.getByTestId("settings-button").first().click()
    await page.getByTestId("settings-reset").click()
    await page.getByTestId("settings-reset-confirm").click()
    await expect(page.getByText("Farm reset", { exact: true })).toBeVisible()
    await expect.poll(() => storedSave(page).then((save) => save?.devices.length)).toBe(1)

    await page.reload()
    await waitForFarm(page)
    const fresh = await view(page)
    expect(fresh.devices).toHaveLength(1)
    expect(fresh.devices[0]?.id).toBe("personal")
  })

  test("a corrupt save is backed up and the farm starts fresh with a backup notice", async ({ page }) => {
    const raw = "{ definitely not a click farm save"
    await page.addInitScript(
      ({ key, corrupt }) => {
        if (sessionStorage.getItem("e2e-planted-corrupt") !== "1") {
          localStorage.setItem(key, corrupt)
          sessionStorage.setItem("e2e-planted-corrupt", "1")
        }
      },
      { key: SAVE_KEY, corrupt: raw },
    )
    await page.goto("/")
    await waitForFarm(page)

    await expect(page.getByTestId("save-recovery")).toBeVisible()
    await expect(page.getByTestId("download-backup")).toBeVisible()
    await expect(page.getByText("The farm failed to start.")).toHaveCount(0)
    expect(await page.evaluate((key) => localStorage.getItem(key), "clickfarm.save.v1.bak")).toBe(raw)
    expect((await view(page)).cash).toBe(0)
  })
})
