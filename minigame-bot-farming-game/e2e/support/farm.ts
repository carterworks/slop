import { expect, type Page } from "@playwright/test"
import type { FarmScreen, FarmView } from "./farm-types.ts"
import type { SaveData } from "./save-types.ts"

export type PageName = "overview" | "play" | "devices" | "programs" | "store"

export const PAGE_TITLE: Record<PageName, string> = {
  overview: "Good morning, operator.",
  play: "Your Phone",
  devices: "Audience devices",
  programs: "Programs",
  store: "Store",
}

export interface HopState {
  readonly birdY: number
  readonly birdVy: number
  readonly gates?: readonly { readonly x: number; readonly y: number }[]
}

export function nav(page: Page, name: PageName) {
  return page.locator(`[data-testid="nav-${name}"]:visible, [data-testid="tab-${name}"]:visible`)
}

/** Waits for the app to attach `window.farm` and finish restoring its save. */
export async function waitForFarm(page: Page): Promise<void> {
  await page.waitForFunction(() => window.farm !== undefined)
  await page.evaluate(() => window.farm!.ready)
}

/** Load the app with a clean profile (each Playwright test already gets a fresh context). */
export async function gotoFresh(page: Page): Promise<void> {
  await page.goto("/")
  await waitForFarm(page)
  await expect(page.getByTestId("cash-display")).toBeVisible()
}

export async function gotoPage(page: Page, name: PageName): Promise<void> {
  await nav(page, name).click()
  await expect(page.getByTestId("page")).toBeVisible()
  // Lazy page chunks can take a moment under load (and Firefox is slow to parse them).
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(PAGE_TITLE[name], { timeout: 20_000 })
}

export function view(page: Page): Promise<FarmView> {
  return page.evaluate(() => window.farm!.game.view())
}

export function screen(page: Page, deviceId = "personal"): Promise<FarmScreen | null> {
  return page.evaluate((id) => window.farm!.game.screen(id), deviceId)
}

export function readSave(page: Page): Promise<SaveData> {
  return page.evaluate(() => window.farm!.game.save())
}

async function pickFile(page: Page, text: string): Promise<void> {
  await page.getByTestId("settings-button").first().click()
  const chooserPromise = page.waitForEvent("filechooser")
  await page.getByTestId("settings-import").click()
  const chooser = await chooserPromise
  await chooser.setFiles({ name: "clickfarm-save.json", mimeType: "application/json", buffer: Buffer.from(text) })
}

/** Imports through Settings -> Import save, the only path that survives the visibility autosave. */
export async function importSave(page: Page, save: SaveData | unknown): Promise<void> {
  await page.evaluate(() => {
    window.farmBeforeImport = window.farm?.game
  })
  await pickFile(page, JSON.stringify(save))
  await expect
    .poll(() => page.evaluate(() => window.farm !== undefined && window.farm.game !== window.farmBeforeImport), {
      timeout: 15_000,
    })
    .toBe(true)
  await expect(page.getByText("Farm imported", { exact: true }).first()).toBeVisible()
}

export async function importText(page: Page, text: string): Promise<void> {
  await pickFile(page, text)
  await expect(page.getByText("Import failed", { exact: true }).first()).toBeVisible()
}

export interface DeviceSpec {
  readonly model: string
  /** Sim game id, e.g. "hop". Omit for a device with no game. */
  readonly game?: string | null
  readonly module?: string
}

export interface RichSaveOptions {
  readonly cash?: number
  readonly upgrades?: readonly string[]
  readonly games?: readonly string[]
  readonly devices?: readonly DeviceSpec[]
}

/**
 * Grants cash by editing a real save, re-imports it, then builds the requested farm through
 * ordinary commands. The returned save is a snapshot of the live game; callers that need a
 * cold start can import it again.
 */
export async function makeRichSave(page: Page, options: RichSaveOptions = {}): Promise<SaveData> {
  const base = await readSave(page)
  base.cash = options.cash ?? 1000
  await importSave(page, base)

  await page.evaluate(
    ({ upgrades, games }) => {
      const game = window.farm!.game
      for (const upgrade of upgrades) {
        const result = game.dispatch({ type: "buyUpgrade", upgrade })
        if (!result.ok) throw new Error(`buyUpgrade ${upgrade}: ${result.error ?? "failed"}`)
      }
      for (const id of games) {
        const result = game.dispatch({ type: "buyGame", game: id })
        if (!result.ok) throw new Error(`buyGame ${id}: ${result.error ?? "failed"}`)
      }
    },
    { upgrades: options.upgrades ?? [], games: options.games ?? [] },
  )

  for (const spec of options.devices ?? []) {
    await page.evaluate(
      ({ model, gameId, module }) => {
        const game = window.farm!.game
        const bought = game.dispatch({ type: "buyDevice", model })
        if (!bought.ok) throw new Error(`buyDevice ${model}: ${bought.error ?? "failed"}`)
        const device = game.view().devices.at(-1)
        if (!device) throw new Error("device was not created")
        if (module !== null) {
          const installed = game.dispatch({ type: "installModule", deviceId: device.id, module })
          if (!installed.ok) throw new Error(`installModule ${module}: ${installed.error ?? "failed"}`)
        }
        if (gameId !== null) {
          const assigned = game.dispatch({ type: "setDeviceGame", deviceId: device.id, game: gameId })
          if (!assigned.ok) throw new Error(`setDeviceGame ${gameId}: ${assigned.error ?? "failed"}`)
        }
      },
      { model: spec.model, gameId: spec.game ?? null, module: spec.module ?? null },
    )
  }

  return readSave(page)
}

/** Clears the session so the phone starts from phase "game" even if an ad is running. */
export async function leaveAdIfNeeded(page: Page): Promise<void> {
  await page.evaluate(() => {
    const game = window.farm!.game
    const live = game.screen("personal")
    if (live?.phase === "ad" && live.ad?.closable) {
      game.dispatch({ type: "input", deviceId: "personal", button: "closeAd", down: true })
    }
  })
}

/**
 * Plays Hoppy Gap through real keyboard/touch input until the round has lasted long enough to
 * be paid (sessions under 2 s are invalid traffic), then stops steering and waits for the ad.
 */
export async function playHopToAd(page: Page, sustainTicks = 230): Promise<void> {
  await leaveAdIfNeeded(page)
  const coarse = await page.evaluate(() => matchMedia("(pointer: coarse)").matches)
  const canvas = page.getByTestId("play-canvas")
  const box = coarse ? await canvas.boundingBox() : null
  const startTick = (await view(page)).tick

  for (;;) {
    const status = await page.evaluate(() => {
      const game = window.farm!.game
      const live = game.screen("personal")
      if (!live || live.phase !== "game") return { phase: live?.phase ?? "none", tick: game.view().tick, flap: false }
      const state = live.state as HopState
      const gate = state.gates?.[0]
      const target = gate ? gate.y + 8 : 80
      return {
        phase: live.phase,
        tick: game.view().tick,
        flap: state.birdY > target && state.birdVy > -0.4,
      }
    })
    if (status.phase !== "game") break
    if (status.flap) {
      if (box) await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
      else await page.keyboard.press("Space")
    }
    if (status.tick - startTick >= sustainTicks) break
    await page.waitForTimeout(40)
  }

  await expect
    .poll(() => page.evaluate(() => window.farm!.game.screen("personal")?.phase), { timeout: 15_000 })
    .not.toBe("game")
}

/** Stops the personal phone so cash is stable while a test asserts on it. */
export async function stopPersonal(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.farm!.game.dispatch({ type: "setDeviceGame", deviceId: "personal", game: null })
  })
}

/** Waits for the ad's close button (only rendered once closable), clicks it, and reports the payout. */
export async function closeAd(page: Page): Promise<"paid" | "rejected"> {
  const before = await page.evaluate(() => {
    const stats = window.farm!.game.view().stats
    return { paid: stats.adsCompleted, rejected: stats.adsRejected }
  })
  await expect(page.getByTestId("close-ad")).toBeVisible({ timeout: 25_000 })
  await page.getByTestId("close-ad").click()
  await page.waitForFunction(
    ({ paid, rejected }) => {
      const stats = window.farm!.game.view().stats
      return stats.adsCompleted > paid || stats.adsRejected > rejected
    },
    before,
    { timeout: 10_000 },
  )
  const after = await page.evaluate(() => window.farm!.game.view().stats)
  return after.adsCompleted > before.paid ? "paid" : "rejected"
}

/** Plays rounds until one ad pays (an early gate can end a session under 2 s, which is unpaid). */
export async function earnOneAd(page: Page, attempts = 4): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt++) {
    await playHopToAd(page)
    if ((await closeAd(page)) === "paid") return
  }
  throw new Error(`no paid ad after ${attempts} rounds`)
}

/** Asserts no page scrolls horizontally at the current viewport. */
export async function expectNoHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => ({
    document: document.documentElement.scrollWidth - window.innerWidth,
    body: document.body.scrollWidth - window.innerWidth,
  }))
  expect(overflow.document, "document scrollWidth exceeds the viewport").toBeLessThanOrEqual(0)
  expect(overflow.body, "body scrollWidth exceeds the viewport").toBeLessThanOrEqual(0)
}
