import { test as base, expect, type Page } from "@playwright/test"
import { Result } from "effect"
import { gameById } from "../../src/games/registry.ts"
import { bux } from "../../src/lib/money.ts"
import type { Command } from "../../src/world/commands.ts"
import { createWorldStore, memoryPersistence, SAVE_KEY } from "../../src/world/store.ts"
import type { World } from "../../src/world/types.ts"

/**
 * Saves are built by the real reducer, not hand-written JSON, so fixtures
 * can't drift from the domain. Each stage is a list of commands.
 */
export function buildSave(commands: readonly Command[]): World {
  const persistence = memoryPersistence()
  let t = Date.now() - 60 * 60_000
  const store = createWorldStore({ persistence, now: () => t, saveDelayMs: 0 })
  for (const cmd of commands) {
    t += 1000
    const r = store.dispatch(cmd)
    if (Result.isFailure(r))
      throw new Error(`fixture command ${cmd.type} failed: ${r.failure._tag}`)
  }
  return store.getState()
}

export const SIGNED_UP: readonly Command[] = [
  { type: "signUp", username: "tester", displayName: "Tess", password: "hunter22" },
]

export const MEMBER: readonly Command[] = [...SIGNED_UP, { type: "joinBux" }, { type: "linkBank" }]

const bigGames = (n: number): Command[] =>
  Array.from({ length: n }, () => ({
    type: "recordGame" as const,
    game: "math" as const,
    score: gameById("math").parScore * 3,
    by: "human" as const,
  }))

export const RICH_MEMBER: readonly Command[] = [
  ...MEMBER,
  ...bigGames(12),
  { type: "cashOut", amount: bux(1_000_000) },
]

export const FARMER: readonly Command[] = [
  ...RICH_MEMBER,
  { type: "buyUpgrade", upgrade: "farmhand" },
  { type: "installFarm" },
]

export async function loadSave(page: Page, world: World | null) {
  await page.addInitScript(
    ([key, save]) => {
      if (sessionStorage.getItem("fixture-loaded")) return
      sessionStorage.setItem("fixture-loaded", "1")
      if (save) localStorage.setItem(key, save)
      else localStorage.removeItem(key)
    },
    [SAVE_KEY, world ? JSON.stringify(world) : null] as const,
  )
}

export const test = base.extend<{ fresh: Page }>({
  fresh: async ({ page }, use) => {
    await loadSave(page, null)
    await use(page)
  },
})

export { expect }

/** The page area of the active tab, i.e. what the current website rendered. */
export const sitePage = (page: Page) => page.locator("main [data-host]:visible").first()

export async function go(page: Page, url: string) {
  const address = page.getByRole("textbox", { name: "Address" })
  await address.fill(url)
  await address.press("Enter")
}
