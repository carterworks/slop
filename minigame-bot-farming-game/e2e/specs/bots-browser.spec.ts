import { expect, test } from "@playwright/test"
import { writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

interface E2eDevice {
  readonly id: string
  readonly sessions: number
  readonly best: number
  readonly bot: { readonly state: string; readonly logs: readonly string[] } | null
}

interface E2eGame {
  dispatch(command: Record<string, unknown>): { readonly ok: boolean; readonly id?: string; readonly error?: string }
  view(): { readonly cash: number; readonly devices: readonly E2eDevice[] }
  save(): Promise<unknown>
  screen(deviceId: string): { readonly state: unknown } | null
}

interface E2eFarm {
  readonly game: E2eGame
  readonly ready: Promise<void>
}

const SOURCE = `
  while (true) {
    const s = await see()
    if (s.phase === "game") { tap(); log("playing", s.t) }
  }
`

test("a deployed bot runs and presses buttons in the real browser", async ({ page }) => {
  await page.goto("/")
  await page.evaluate(async () => {
    const farm = (window as unknown as { farm: E2eFarm }).farm
    await farm.ready
  })

  // Give the fresh farm cash for a burner through the save import path the app itself uses.
  const text = await page.evaluate(async () => {
    const farm = (window as unknown as { farm: E2eFarm }).farm
    return JSON.stringify(await farm.game.save())
  })
  const save = JSON.parse(text) as { cash?: number }
  save.cash = 1000
  const file = join(tmpdir(), `clickfarm-bot-${Date.now()}.json`)
  await writeFile(file, JSON.stringify(save), "utf8")
  await page.locator('input[type="file"]').setInputFiles(file)
  await page.waitForFunction(() => {
    const farm = (window as unknown as { farm: E2eFarm }).farm
    return farm.game.view().cash >= 1000
  })

  const ids = await page.evaluate((source) => {
    const farm = (window as unknown as { farm: E2eFarm }).farm
    const game = farm.game
    const bought = game.dispatch({ type: "buyDevice", model: "burner" })
    if (!bought.ok || bought.id === undefined) throw new Error(`buyDevice: ${bought.error ?? "no id"}`)
    const deviceId = bought.id
    const program = game.dispatch({ type: "saveProgram", name: "e2e tap", source })
    if (!program.ok || program.id === undefined) throw new Error(`saveProgram: ${program.error ?? "no id"}`)
    const gameSet = game.dispatch({ type: "setDeviceGame", deviceId, game: "hop" })
    if (!gameSet.ok) throw new Error(`setDeviceGame: ${gameSet.error}`)
    const assigned = game.dispatch({ type: "assignProgram", deviceId, programId: program.id })
    if (!assigned.ok) throw new Error(`assignProgram: ${assigned.error}`)
    return { deviceId }
  }, SOURCE)

  await page.waitForFunction(
    (deviceId) => {
      const farm = (window as unknown as { farm: E2eFarm }).farm
      const device = farm.game.view().devices.find((entry) => entry.id === deviceId)
      return device?.bot?.state === "running" || device?.bot?.state === "lagging"
    },
    ids.deviceId,
    { timeout: 20_000 },
  )

  // A frozen MessagePort shim would leave the bot waiting in see() forever: no flap, no logs.
  await page.waitForFunction(
    (deviceId) => {
      const farm = (window as unknown as { farm: E2eFarm }).farm
      const screen = farm.game.screen(deviceId)
      const state = screen?.state as { flapTick?: number } | undefined
      return (state?.flapTick ?? 0) > 0
    },
    ids.deviceId,
    { timeout: 20_000 },
  )

  const result = await page.evaluate((deviceId) => {
    const farm = (window as unknown as { farm: E2eFarm }).farm
    const device = farm.game.view().devices.find((entry) => entry.id === deviceId)
    return { state: device?.bot?.state, logs: device?.bot?.logs.length ?? 0, sessions: device?.sessions ?? 0 }
  }, ids.deviceId)

  expect(result.state === "running" || result.state === "lagging").toBe(true)
  expect(result.logs).toBeGreaterThan(0)
  expect(result.sessions).toBeGreaterThanOrEqual(0)
})
