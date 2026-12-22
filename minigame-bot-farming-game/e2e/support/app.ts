import { readFile } from "node:fs/promises"
import { expect, type Locator, type Page } from "@playwright/test"
import type { Command, GameView, SaveData, ScreenRef, SiteId } from "@farm/sim"

export const SAVE_KEY = "clickfarm.save.v1"
export const BACKUP_KEY = "clickfarm.save.v1.bak"

export interface SiteRoute {
  /** Bookmark site id; `newtab` has no bookmark but is still a valid route. */
  readonly id: SiteId | "newtab"
  /** What the address bar needs to resolve to this site. */
  readonly address: string
  readonly host: string
  readonly root: string
}

const SITES: Readonly<Record<string, SiteRoute>> = {
  newtab: { id: "newtab", address: "newtab", host: "newtab", root: ".site-newtab" },
  "zoomail.net": { id: "zoomail", address: "zoomail.net", host: "zoomail.net", root: ".site-zoomail" },
  zoomail: { id: "zoomail", address: "zoomail.net", host: "zoomail.net", root: ".site-zoomail" },
  "playcash.win": { id: "playcash", address: "playcash.win", host: "playcash.win", root: ".site-playcash" },
  playcash: { id: "playcash", address: "playcash.win", host: "playcash.win", root: ".site-playcash" },
  "neighborly.bank": {
    id: "bank",
    address: "neighborly.bank",
    host: "neighborly.bank",
    root: "[data-testid=site-bank]",
  },
  bank: { id: "bank", address: "neighborly.bank", host: "neighborly.bank", root: "[data-testid=site-bank]" },
  "autotap.onion": {
    id: "autotap-shop",
    address: "autotap.onion",
    host: "autotap.onion",
    root: "[data-testid=site-autotap-shop]",
  },
  "autotap-shop": {
    id: "autotap-shop",
    address: "autotap.onion",
    host: "autotap.onion",
    root: "[data-testid=site-autotap-shop]",
  },
  shop: {
    id: "autotap-shop",
    address: "autotap.onion",
    host: "autotap.onion",
    root: "[data-testid=site-autotap-shop]",
  },
  autotap: { id: "autotap", address: "autotap", host: "autotap://dashboard", root: "[data-testid=site-autotap]" },
  dashboard: { id: "autotap", address: "autotap", host: "autotap://dashboard", root: "[data-testid=site-autotap]" },
}

function routeFor(site: string): SiteRoute {
  const normal = site.toLowerCase().replace(/\/+$/, "")
  const route = SITES[normal]
  if (route === undefined) throw new Error(`Unknown test site "${site}"`)
  return route
}

/** Every tab keeps its site mounted and hides inactive ones; assertions must target the visible page. */
export function active(page: Page): Locator {
  return page.locator(".browser-page:not([hidden])")
}

export function visible(page: Page, testId: string): Locator {
  return page.locator(`[data-testid="${testId}"]:visible`)
}

/** Waits for the app to attach `window.farm` and finish restoring its save. */
export async function waitForFarm(page: Page): Promise<void> {
  await page.waitForFunction(() => window.farm !== undefined)
  await page.evaluate(() => window.farm!.ready)
}

export async function gotoFresh(page: Page): Promise<void> {
  await page.goto("/")
  await waitForFarm(page)
  await expect(page.getByTestId("browser")).toBeVisible()
}

export async function layout(page: Page): Promise<"desktop" | "mobile"> {
  return (await page.getByTestId("browser").getAttribute("data-layout")) === "mobile" ? "mobile" : "desktop"
}

export async function isMobile(page: Page): Promise<boolean> {
  return (await layout(page)) === "mobile"
}

export function view(page: Page): Promise<GameView> {
  return page.evaluate(() => window.farm!.game.view())
}

export function screen(page: Page, deviceId = "personal"): Promise<ScreenRef | null> {
  return page.evaluate((id) => window.farm!.game.screen(id), deviceId)
}

export function readSave(page: Page): Promise<SaveData> {
  return page.evaluate(() => window.farm!.game.save())
}

/** Dispatches a command and fails loudly instead of letting a spec assert on stale state. */
export async function dispatch(page: Page, command: Command): Promise<string | undefined> {
  return page.evaluate((next) => {
    const result = window.farm!.game.dispatch(next)
    if (!result.ok) throw new Error(`${next.type}: ${result.error}`)
    return result.id
  }, command)
}

/**
 * Toasts portal above the tab strip and swallow chrome clicks for ~6 s. Tests close them
 * directly on the DOM so a toast can never make an unrelated navigation flaky.
 */
export async function clearToasts(page: Page): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const remaining = await page.evaluate(() => {
      for (const close of document.querySelectorAll<HTMLElement>(".browser-toast-close")) close.click()
      return document.querySelectorAll(".browser-toast").length
    })
    if (remaining === 0) return
    await page.waitForTimeout(60)
  }
  await expect(page.locator(".browser-toast")).toHaveCount(0)
}

/** Closes any open menu, popover or dialog without navigating. */
export async function closePopup(page: Page): Promise<void> {
  await page.keyboard.press("Escape")
  await expect(page.locator("[data-slot=menu-content]:visible, [data-slot=popover-content]:visible")).toHaveCount(0, {
    timeout: 5_000,
  })
}

async function pickFile(page: Page, text: string): Promise<void> {
  await clearToasts(page)
  await page.getByTestId("toolbar-menu").click()
  const chooserPromise = page.waitForEvent("filechooser")
  await page.getByTestId("settings-import").click()
  const chooser = await chooserPromise
  await chooser.setFiles({ name: "clickfarm-save.json", mimeType: "application/json", buffer: Buffer.from(text) })
}

/** Imports through the shell's ⋮ menu, the only path that survives the visibility autosave. */
export async function importSave(page: Page, save: SaveData): Promise<void> {
  await page.evaluate(() => {
    window.farmBeforeImport = window.farm?.game
  })
  await pickFile(page, JSON.stringify(save))
  await expect
    .poll(() => page.evaluate(() => window.farm !== undefined && window.farm.game !== window.farmBeforeImport), {
      timeout: 20_000,
    })
    .toBe(true)
  await expect(page.getByText("Farm imported", { exact: true }).first()).toBeVisible({ timeout: 20_000 })
  await clearToasts(page)
}

/** Imports text that must be rejected; returns the failure detail shown in the toast. */
export async function importInvalid(page: Page, text: string): Promise<string> {
  await pickFile(page, text)
  const toast = page.locator(".browser-toast").filter({ hasText: "Import failed" }).first()
  await expect(toast).toBeVisible({ timeout: 10_000 })
  const message = await toast.innerText()
  await clearToasts(page)
  return message
}

export async function exportSave(page: Page): Promise<SaveData> {
  await clearToasts(page)
  await page.getByTestId("toolbar-menu").click()
  const downloadPromise = page.waitForEvent("download")
  await page.getByTestId("settings-export").click()
  const download = await downloadPromise
  const path = await download.path()
  expect(path, "export download path").not.toBeNull()
  const raw = await readFile(path as string, "utf8")
  await clearToasts(page)
  return JSON.parse(raw) as SaveData
}

export async function resetFarmViaMenu(page: Page): Promise<void> {
  await clearToasts(page)
  await page.getByTestId("toolbar-menu").click()
  await page.getByTestId("settings-reset").click()
  await expect(page.getByTestId("reset-dialog")).toBeVisible()
  await page.getByTestId("settings-reset-confirm").click()
  await expect(page.getByText("Farm reset", { exact: true }).first()).toBeVisible({ timeout: 15_000 })
  await clearToasts(page)
}

export async function newTab(page: Page): Promise<void> {
  await clearToasts(page)
  if (await isMobile(page)) {
    await page.getByTestId("tab-count").click()
    await expect(page.getByTestId("tab-switcher")).toBeVisible()
    await page.getByTestId("tab-switcher-new").click()
  } else {
    await page.getByTestId("new-tab").click()
  }
  await expect(visible(page, "newtab-clock")).toBeVisible({ timeout: 10_000 })
}

/** Opens a site in the current tab: the address bar on desktop, a New Tab bookmark on mobile. */
export async function openSite(page: Page, site: string, path = ""): Promise<SiteRoute> {
  const route = routeFor(site)
  if (await isMobile(page)) {
    if (path !== "") {
      throw new Error("openSite(path) needs an editable address bar; navigate inside the site on mobile")
    }
    const root = active(page).locator(route.root)
    if ((await root.count()) > 0) return route
    let bookmark = visible(page, `bookmark-${route.id}`)
    if ((await bookmark.count()) === 0) {
      await newTab(page)
      bookmark = visible(page, `bookmark-${route.id}`)
    }
    await expect(bookmark, `${route.host} bookmark is reachable`).toHaveCount(1, { timeout: 10_000 })
    await bookmark.click()
  } else {
    await clearToasts(page)
    const address = path === "" ? route.address : `${route.address}/${path}`
    const input = page.getByTestId("address-bar")
    await input.fill(address)
    await input.press("Enter")
  }
  await expect(active(page).locator(route.root)).toHaveCount(1, { timeout: 20_000 })
  return route
}

/** Switches to the tab whose title matches, on either chrome. */
export async function switchTab(page: Page, title: string | RegExp): Promise<void> {
  await clearToasts(page)
  if (await isMobile(page)) {
    await page.getByTestId("tab-count").click()
    await expect(page.getByTestId("tab-switcher")).toBeVisible()
    await page.getByTestId("tab-card").filter({ hasText: title }).first().click()
    await expect(page.getByTestId("tab-switcher")).toHaveCount(0)
  } else {
    await page.getByTestId("tab").filter({ hasText: title }).first().click()
  }
}

export async function tabCount(page: Page): Promise<number> {
  if (await isMobile(page)) return Number((await page.getByTestId("tab-count").innerText()).trim())
  return page.getByTestId("tab").count()
}

/** ZooMail shows one pane on phones: leave a message before looking for the next row. */
export async function openInbox(page: Page): Promise<void> {
  const back = visible(page, "zm-back")
  if ((await back.count()) > 0) {
    await back.first().click()
    return
  }
  const folder = visible(page, "zm-folder-inbox")
  if ((await folder.count()) > 0) await folder.first().click()
}

export function mailRow(page: Page, subject: string | RegExp): Locator {
  return page.locator('[data-testid="zm-message-row"]:visible').filter({ hasText: subject }).first()
}

export async function waitForBeat(page: Page, beat: number, timeout = 30_000): Promise<void> {
  await expect.poll(() => view(page).then((data) => data.story.beat), { timeout }).toBeGreaterThanOrEqual(beat)
}

export async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const pages = [...document.querySelectorAll<HTMLElement>(".browser-page")]
    const activePage = pages.find((element) => !element.hidden)
    return {
      document: document.documentElement.scrollWidth - window.innerWidth,
      body: document.body.scrollWidth - window.innerWidth,
      page: activePage === undefined ? 0 : activePage.scrollWidth - activePage.clientWidth,
    }
  })
  expect(overflow.document, "document scrollWidth exceeds the viewport").toBeLessThanOrEqual(1)
  expect(overflow.body, "body scrollWidth exceeds the viewport").toBeLessThanOrEqual(1)
  expect(overflow.page, "the active page scrolls horizontally").toBeLessThanOrEqual(1)
}
