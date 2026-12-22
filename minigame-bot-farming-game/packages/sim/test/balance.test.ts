import { describe, expect, it } from "vitest"
import { createFarm } from "../src/farm/index.ts"
import { minigames } from "../src/games/index.ts"
import { createFakeBots, type FakeProgram } from "./support/fake-bots.ts"
import { policies } from "./support/policies.ts"
import runReference from "./strategies/reference.ts"
import type { GameId } from "../src/api.ts"

declare const console: { readonly log: (...values: readonly unknown[]) => void }

const botPolicy =
  (id: GameId): FakeProgram =>
  (observation) => {
    if (observation.phase === "ad") {
      const ad = observation.ad as { readonly closable?: boolean } | undefined
      const closable = ad?.closable === true || (typeof observation.t === "number" && observation.t > 16)
      return closable ? { closeAd: true } : []
    }
    if (observation.phase !== "game") return []
    return policies[id](observation)
  }

const programs: Readonly<Record<string, FakeProgram>> = {
  "policy:hop": botPolicy("hop"),
  "policy:stack": botPolicy("stack"),
  "policy:lanes": botPolicy("lanes"),
  "policy:catch": botPolicy("catch"),
}

const freshGame = () => createFarm({ seed: 7, minigames, bots: createFakeBots(programs) })

describe("pacing", () => {
  it("cashes out for the first time within four minutes of human-like play", async () => {
    const game = await freshGame()
    const result = await runReference(game, { minutes: 5 })
    console.log(
      `first cash out at ${result.firstCashOutMinute?.toFixed(2)} min, bank $${result.cash.toFixed(2)}, PlayCash $${result.siteBalance.toFixed(2)}`,
    )
    expect(result.firstCashOutMinute).not.toBeNull()
    expect(result.firstCashOutMinute as number).toBeLessThanOrEqual(4)
  }, 60_000)

  it("installs the extension within five minutes", async () => {
    const game = await freshGame()
    const result = await runReference(game, { minutes: 6 })
    console.log(`extension installed at ${result.extensionMinute?.toFixed(2)} min`)
    expect(result.extensionMinute).not.toBeNull()
    expect(result.extensionMinute as number).toBeLessThanOrEqual(5)
  }, 60_000)

  it("reaches $1000 lifetime within 50 minutes", async () => {
    const game = await freshGame()
    const result = await runReference(game, { minutes: 50 })
    console.log(
      `50m: lifetime $${result.lifetime.toFixed(2)}, bank $${result.cash.toFixed(2)}, PlayCash $${result.siteBalance.toFixed(2)}, ${result.devices} instances, games ${result.ownedGames.join("/")}`,
    )
    expect(result.lifetime).toBeGreaterThanOrEqual(1000)
  }, 120_000)

  it("owns every game by 120 minutes and keeps growing", async () => {
    const game = await freshGame()
    const result = await runReference(game, { minutes: 120 })
    const rows = ["min  lifetime  bank    PlayCash  inst    $/min  games"]
    for (const sample of result.samples) {
      rows.push(
        `${String(sample.minute).padStart(3)}  ${sample.lifetime.toFixed(2).padStart(9)}  ${sample.cash.toFixed(2).padStart(8)}  ${sample.siteBalance.toFixed(2).padStart(8)}  ${String(sample.devices).padStart(4)}  ${sample.perMinute.toFixed(2).padStart(7)}  ${String(sample.games)}`,
      )
    }
    console.log(rows.join("\n"))
    expect(result.samples.length).toBeGreaterThanOrEqual(8)
    expect(result.ownedGames).toHaveLength(4)
    expect(result.ownedGames).toContain("catch")
    expect(result.lifetime).toBeGreaterThan(1000)
    expect(result.cash).toBeGreaterThanOrEqual(0)
    expect(result.siteBalance).toBeGreaterThanOrEqual(0)
    expect((result.samples.at(-1)?.lifetime ?? 0) > (result.samples[0]?.lifetime ?? 0)).toBe(true)
  }, 180_000)
})
