import { describe, expect, it } from "vitest"
import { createRng } from "../../src/rng.ts"
import { minigames } from "../../src/games/index.ts"
import type { GameId } from "../../src/api.ts"

const ids: readonly GameId[] = ["hop", "stack", "lanes", "catch"]

describe("minigame hot path", () => {
  it("runs a million ticks across all games in well under a second", () => {
    const perGame = 250_000
    const rng = createRng(99)
    const started = Date.now()
    for (const id of ids) {
      const game = minigames[id]
      let state = game.create(rng)
      for (let tick = 0; tick < perGame; tick++) {
        if (game.step(state, { held: 0, pressed: 0 }, rng)) state = game.create(rng)
      }
    }
    const elapsed = Date.now() - started
    expect(elapsed).toBeLessThan(1000)
  })
})
