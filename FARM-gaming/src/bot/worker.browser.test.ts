import { describe, expect, it } from "vitest"
import { gameById } from "../games/registry.ts"
import { testRun } from "./testRun.ts"

// Runs the real worker bundle in real Chrome: catches anything that only breaks once bundled
// for a browser worker, which unit tests under Node can't see.
describe("bot worker in a browser", () => {
  it("plays a full game with a game's solution rules", async () => {
    const run = await testRun({
      game: "math",
      program: gameById("math").bot.solution,
      spec: { actLagMs: 35, speed: 1 },
      seed: 1,
    })
    expect(run.result).toMatchObject({ kind: "finished" })
    expect(run.result.score).toBeGreaterThan(500)
  })
})
