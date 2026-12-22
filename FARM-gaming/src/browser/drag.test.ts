import { expect, it } from "vitest"
import { clampToViewport } from "./drag.ts"

const viewport = { width: 800, height: 600 }
const size = { width: 200, height: 100 }

it("keeps a position that already fits", () => {
  expect(clampToViewport({ x: 50, y: 60 }, size, viewport)).toEqual({ x: 50, y: 60 })
})

it("keeps the window fully on screen", () => {
  expect(clampToViewport({ x: -40, y: -10 }, size, viewport)).toEqual({ x: 0, y: 0 })
  expect(clampToViewport({ x: 900, y: 700 }, size, viewport)).toEqual({ x: 600, y: 500 })
})

it("pins a window larger than the viewport to the top left", () => {
  expect(clampToViewport({ x: 30, y: 30 }, { width: 900, height: 700 }, viewport)).toEqual({
    x: 0,
    y: 0,
  })
})
