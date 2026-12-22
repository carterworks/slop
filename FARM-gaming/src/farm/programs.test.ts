import { expect, it } from "vitest"
import { gameById } from "../games/registry.ts"
import { changedAnyProgram, programFor } from "./programs.ts"

const starter = gameById("bonk").bot.starter

it("uses the game's starter until the player saves rules", () => {
  expect(programFor({ programs: {} }, "bonk")).toBe(starter)
})

it("rules only count as changed if they differ from the starter", () => {
  expect(changedAnyProgram({ programs: {} })).toBe(false)
  expect(changedAnyProgram({ programs: { bonk: structuredClone(starter) } })).toBe(false)
  expect(changedAnyProgram({ programs: { bonk: starter.slice(1) } })).toBe(true)
})
