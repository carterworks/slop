import { describe, expect, it } from "vitest"
import { createBotRuntime } from "../../src/bots/index.ts"
import { createFarm } from "../../src/farm/index.ts"
import { minigames } from "../../src/games/index.ts"
import { decodeSave } from "../../src/schema.ts"
import { sleep } from "./support/farm.ts"

/**
 * Wires the farm to the real psychoscript host and the real minigame rules: the seam
 * tests use fakes, this one proves the two halves actually fit.
 */
describe("real bot runtime", () => {
  it("runs the starter program on an instance and earns PlayCash", async () => {
    const seed = 11
    const base = await createFarm({ seed, minigames, bots: createBotRuntime() })
    const raw = JSON.parse(JSON.stringify(await base.save())) as {
      cash: number
      account: {
        email: string | null
        site: boolean
        bank: { accountNumber: string } | null
        bankLinked: boolean
        extension: boolean
      }
      story: { beat: number }
    }
    raw.cash = 100
    raw.account = {
      email: "player.one@zoomail.net",
      site: true,
      bank: { accountNumber: "1234567890" },
      bankLinked: true,
      extension: false,
    }
    raw.story.beat = 9
    const decoded = decodeSave(raw)
    expect(decoded.ok).toBe(true)
    if (!decoded.ok) return

    const game = await createFarm({ seed, minigames, bots: createBotRuntime(), save: decoded.save })
    try {
      const installed = game.dispatch({ type: "installExtension" })
      expect(installed.ok).toBe(true)
      if (!installed.ok || installed.id === undefined) return
      const programId = installed.id

      const bought = game.dispatch({ type: "buyDevice", model: "burner" })
      expect(bought.ok).toBe(true)
      if (!bought.ok || bought.id === undefined) return
      const deviceId = bought.id
      expect(game.dispatch({ type: "setDeviceGame", deviceId, game: "hop" }).ok).toBe(true)
      expect(game.dispatch({ type: "buyUpgrade", upgrade: "cam.clip" }).ok).toBe(true)
      await sleep(200) // psychoscript lazy-loads on the first check
      expect(game.dispatch({ type: "assignProgram", deviceId, programId }).ok).toBe(true)

      for (let index = 0; index < 60; index++) {
        await game.advance(60)
        const bot = game.view().devices.find((device) => device.id === deviceId)?.bot
        if (bot?.state === "running" && bot.logs.length > 0) break
      }
      await game.advance(60 * 120)
      const device = game.view().devices.find((entry) => entry.id === deviceId)
      const bot = device?.bot
      expect(bot?.state === "running" || bot?.state === "lagging").toBe(true)
      expect(device?.sessions).toBeGreaterThan(0)
      expect(device?.adsCompleted).toBeGreaterThan(0)
      expect(game.view().siteBalance).toBeGreaterThan(0)
    } finally {
      await game.dispose()
    }
  }, 60_000)
})
