import { describe, expect, it } from "vitest"
import { minigames } from "../../src/games/index.ts"
import { createFakeBots, type FakeProgram } from "../support/fake-bots.ts"
import { flush, makeHarness } from "./support/farm.ts"
import { policies } from "../support/policies.ts"

const policy: FakeProgram = (observation) => {
  if (observation.phase === "ad") {
    const ad = observation.ad as { readonly closable?: boolean } | undefined
    return ad?.closable === true ? { closeAd: true } : []
  }
  if (observation.phase !== "game") return []
  return policies.hop(observation)
}

/** Same seed, same command schedule, same view after a run through the story. */
async function run(seed: number): Promise<string> {
  const h = await makeHarness({
    seed,
    ready: false,
    bots: createFakeBots({ policy }),
    minigames,
    patch: (save) => {
      save.siteBalance = 200
    },
  })
  h.game.dispatch({ type: "createEmail", username: "det.player" })
  h.game.dispatch({ type: "joinSite" })
  h.game.dispatch({ type: "openBank" })
  h.game.dispatch({ type: "linkBank" })
  h.game.dispatch({ type: "cashOut", amount: 20 })
  await h.game.advance(2000)
  h.game.dispatch({ type: "installExtension" })
  const device = h.game.dispatch({ type: "buyDevice", model: "burner" })
  if (!device.ok || device.id === undefined) throw new Error("buyDevice failed")
  h.game.dispatch({ type: "setDeviceGame", deviceId: device.id, game: "hop" })
  h.game.dispatch({ type: "buyUpgrade", upgrade: "cam.clip" })
  const program = h.game.dispatch({ type: "saveProgram", name: "policy", source: "policy" })
  if (!program.ok || program.id === undefined) throw new Error("saveProgram failed")
  h.game.dispatch({ type: "assignProgram", deviceId: device.id, programId: program.id })
  await flush()
  for (let chunk = 0; chunk < 100; chunk++) {
    if (chunk % 5 === 0) h.game.dispatch({ type: "input", deviceId: "personal", button: "tap", down: true })
    if (chunk % 5 === 3) h.game.dispatch({ type: "input", deviceId: "personal", button: "tap", down: false })
    await h.game.advance(100)
  }
  return JSON.stringify(h.game.view())
}

describe("determinism", () => {
  it("produces an identical view for an identical seed and command schedule", async () => {
    const first = await run(42)
    const second = await run(42)
    expect(second).toBe(first)
  }, 60_000)

  it("diverges when the seed changes", async () => {
    const a = await run(42)
    const b = await run(43)
    expect(b).not.toBe(a)
  }, 60_000)
})
