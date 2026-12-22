import { expect, type Page } from "@playwright/test"
import type { HopState } from "@farm/sim"
import { isMobile, screen, view, visible } from "./app.ts"

/** Leaves a paid ad that is already closable, so the next round can start cleanly. */
export async function leaveAdIfNeeded(page: Page): Promise<void> {
  await page.evaluate(() => {
    const game = window.farm!.game
    const live = game.screen("personal")
    if (live?.phase === "ad" && live.ad?.closable) {
      game.dispatch({ type: "input", deviceId: "personal", button: "closeAd", down: true })
    }
  })
}

interface PlayStatus {
  readonly phase: string
  readonly tick: number
  readonly flap: boolean
}

/**
 * Plays Hoppy Gap with real keyboard/touch input until the round ends, steering long enough
 * that the session clears the two-second invalid-traffic floor. Rounds can still die early.
 */
export async function playHopToAd(page: Page, sustainTicks = 420): Promise<void> {
  await leaveAdIfNeeded(page)
  const canvas = visible(page, "play-canvas")
  await expect(canvas).toBeVisible({ timeout: 20_000 })
  const mobile = await isMobile(page)
  const startTick = (await view(page)).tick

  for (let guard = 0; guard < 1200; guard++) {
    const status = await page.evaluate<PlayStatus>(() => {
      const game = window.farm!.game
      const live = game.screen("personal")
      if (live === null || live.phase !== "game") {
        return { phase: live?.phase ?? "none", tick: game.view().tick, flap: false }
      }
      const state = live.state as HopState | null
      const gate = state?.gates?.[0]
      const target = gate === undefined ? 80 : gate.y + 8
      return {
        phase: live.phase,
        tick: game.view().tick,
        flap: state !== null && state.birdY > target && state.birdVy > -0.4,
      }
    })
    if (status.phase !== "game") break
    if (status.tick - startTick >= sustainTicks) break
    if (status.flap) {
      if (mobile) await canvas.tap()
      else await page.keyboard.press("Space")
    }
    await page.waitForTimeout(40)
  }

  await expect.poll(() => screen(page).then((live) => live?.phase), { timeout: 25_000 }).not.toBe("game")
}

/** Clicks the ad × once it is closable and reports whether the impression paid. */
export async function closeAd(page: Page): Promise<"paid" | "rejected"> {
  const before = await page.evaluate(() => {
    const stats = window.farm!.game.view().stats
    return { paid: stats.adsCompleted, rejected: stats.adsRejected }
  })
  await expect(visible(page, "close-ad")).toBeVisible({ timeout: 30_000 })
  await visible(page, "close-ad").click()
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const stats = window.farm!.game.view().stats
          return stats.adsCompleted + stats.adsRejected
        }),
      { timeout: 15_000 },
    )
    .toBeGreaterThan(before.paid + before.rejected)
  const after = await page.evaluate(() => window.farm!.game.view().stats)
  return after.adsCompleted > before.paid ? "paid" : "rejected"
}

/** Plays rounds until an ad pays; an early gate can end a session under two seconds (unpaid). */
export async function earnOneAd(page: Page, attempts = 4): Promise<void> {
  for (let attempt = 0; attempt < attempts; attempt++) {
    await playHopToAd(page)
    if ((await closeAd(page)) === "paid") return
  }
  throw new Error(`no paid ad after ${attempts} rounds`)
}
