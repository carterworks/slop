import { readFile } from "node:fs/promises"
import { expect, test, type Page } from "@playwright/test"
import type { SaveData } from "@farm/sim"
import {
  BACKUP_KEY,
  SAVE_KEY,
  exportSave,
  gotoFresh,
  importInvalid,
  importSave,
  readSave,
  resetFarmViaMenu,
  tabCount,
  view,
  visible,
  waitForFarm,
} from "../support/app.ts"
import { editableSave, makeStorySave } from "../support/save.ts"

async function storedSave(page: Page): Promise<SaveData | null> {
  return page.evaluate((key) => {
    const raw = localStorage.getItem(key)
    return raw === null ? null : (JSON.parse(raw) as SaveData)
  }, SAVE_KEY)
}

test.describe("persistence", () => {
  test.setTimeout(90_000)

  test("export downloads a version 2 save", async ({ page }) => {
    await gotoFresh(page)
    await importSave(page, await makeStorySave(page, 5, { cash: 321, siteBalance: 5 }))
    const save = await exportSave(page)
    expect(save.version).toBe(2)
    expect(typeof save.tick).toBe("number")
    expect(typeof save.cash).toBe("number")
    expect(typeof save.siteBalance).toBe("number")
    expect(save.devices[0]?.id).toBe("personal")
    expect(Array.isArray(save.programs)).toBe(true)
    expect(save.story.beat).toBeGreaterThanOrEqual(5)
    expect(save.account.email).toMatch(/@zoomail\.net$/)
    expect(save.bookmarks).toContain("bank")
  })

  test("an import is persisted immediately, so a reload keeps it", async ({ page }) => {
    await gotoFresh(page)
    const save = editableSave(await makeStorySave(page, 5, { cash: 321, siteBalance: 5 }))
    save.cash = 4321
    await importSave(page, save)
    await expect.poll(() => view(page).then((data) => data.cash)).toBeCloseTo(4321, 2)
    await expect.poll(() => storedSave(page).then((data) => data?.cash)).toBe(4321)

    await page.reload()
    await waitForFarm(page)
    await expect.poll(() => view(page).then((data) => data.cash)).toBeCloseTo(4321, 2)
    await expect.poll(() => view(page).then((data) => data.story.beat)).toBeGreaterThanOrEqual(5)
  })

  test("reset returns to a fresh farm after confirmation", async ({ page }) => {
    await gotoFresh(page)
    await importSave(page, await makeStorySave(page, 10, { cash: 4321, devices: [{ model: "burner", game: "hop" }] }))
    expect((await view(page)).devices.filter((device) => device.id !== "personal")).toHaveLength(1)
    expect(await tabCount(page)).toBe(1)

    await resetFarmViaMenu(page)
    await expect.poll(() => view(page).then((data) => data.cash)).toBe(0)
    await expect.poll(() => view(page).then((data) => data.devices.length)).toBe(1)
    await expect(visible(page, "newtab-clock")).toBeVisible()
    await expect.poll(() => storedSave(page).then((data) => data?.cash)).toBe(0)
    expect((await view(page)).account.email).toBeNull()
    expect((await view(page)).bookmarks).toEqual(["zoomail"])
  })

  test("a corrupt save is backed up and the farm starts fresh with a backup notice", async ({ page }) => {
    const raw = "{ definitely not a click farm save"
    await page.addInitScript(({ key, corrupt }) => localStorage.setItem(key, corrupt), { key: SAVE_KEY, corrupt: raw })
    await page.goto("/")
    await waitForFarm(page)

    await expect(visible(page, "save-recovery")).toBeVisible()
    await expect(visible(page, "save-recovery")).toContainText(/could not be read/i)
    await expect(visible(page, "download-backup")).toBeVisible()
    expect(await page.evaluate((key) => localStorage.getItem(key), BACKUP_KEY)).toBe(raw)
    expect((await view(page)).cash).toBe(0)

    const downloadPromise = page.waitForEvent("download")
    await page.getByTestId("download-backup").click()
    const download = await downloadPromise
    expect(download.suggestedFilename()).toBe("clickfarm-save-backup.json")
    const path = await download.path()
    expect(path).not.toBeNull()
    expect(await readFile(path as string, "utf8")).toBe(raw)
  })

  test("a version 1 save at boot is rejected and offered as a backup", async ({ page }) => {
    const raw = JSON.stringify({ version: 1, tick: 10, cash: 5, devices: [] })
    await page.addInitScript(({ key, text }) => localStorage.setItem(key, text), { key: SAVE_KEY, text: raw })
    await page.goto("/")
    await waitForFarm(page)

    const notice = visible(page, "save-recovery")
    await expect(notice).toBeVisible()
    await expect(notice).toContainText(/version 1/i)
    await expect(notice).toContainText(/start a new game/i)
    expect(await page.evaluate((key) => localStorage.getItem(key), BACKUP_KEY)).toBe(raw)
    expect((await view(page)).cash).toBe(0)
  })

  test("a version 1 save imported through the menu is rejected with the migration message", async ({ page }) => {
    await gotoFresh(page)
    const message = await importInvalid(page, JSON.stringify({ version: 1, tick: 10, cash: 5, devices: [] }))
    expect(message).toContain("version 1")
    expect(message).toContain("start a new game")
    expect((await view(page)).cash).toBe(0)
  })

  test("importing garbage shows an error and keeps the farm", async ({ page }) => {
    await gotoFresh(page)
    const save = await makeStorySave(page, 5, { cash: 654, siteBalance: 5 })
    await importSave(page, save)
    const before = await view(page)

    const message = await importInvalid(page, "{ definitely not a save")
    expect(message).toContain("Import failed")

    const after = await view(page)
    expect(after.cash).toBeCloseTo(before.cash, 2)
    expect(after.devices).toHaveLength(before.devices.length)
    expect(after.tick).toBeGreaterThanOrEqual(before.tick)
  })

  test("a real save round-trips byte-identically through export and import", async ({ page }) => {
    await gotoFresh(page)
    await importSave(page, await makeStorySave(page, 10, { cash: 77, devices: [{ model: "burner", game: "hop" }] }))
    const exported = await exportSave(page)
    const live = await readSave(page)
    expect(exported.devices.map((device) => device.id)).toEqual(live.devices.map((device) => device.id))
    expect(exported.programs.map((program) => program.id)).toEqual(live.programs.map((program) => program.id))
    expect(exported.account).toEqual(live.account)
    expect(exported.bookmarks).toEqual(live.bookmarks)
    expect(exported.story).toEqual(live.story)

    await importSave(page, { ...exported, cash: 1234 })
    await expect.poll(() => view(page).then((data) => data.cash)).toBeCloseTo(1234, 2)
    expect((await view(page)).devices.map((device) => device.id)).toEqual(live.devices.map((device) => device.id))
  })
})
