import { describe, expect, it } from "vitest"
import { gameDefs, minigames } from "../../src/games/index.ts"

describe("minigame registry", () => {
  it("lists the four games in catalog order", () => {
    expect(gameDefs.map((def) => def.id)).toEqual(["hop", "stack", "lanes", "catch"])
    expect(Object.keys(minigames).toSorted()).toEqual(["catch", "hop", "lanes", "stack"])
  })

  it("keeps every definition self-consistent", () => {
    for (const def of gameDefs) {
      expect(minigames[def.id].def).toBe(def)
      expect(def.name.length).toBeGreaterThan(0)
      expect(def.tagline.length).toBeGreaterThan(0)
      expect(def.controls.length).toBeGreaterThan(0)
      expect(def.buttons.length).toBeGreaterThan(0)
      expect(def.goodScore).toBeGreaterThan(0)
      expect(def.starterProgram.length).toBeLessThanOrEqual(600)
      expect(def.starterProgram).toContain('s.phase === "ad"')
    }
  })
})
