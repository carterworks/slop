import { describe, expect, it } from "vitest"
import type { ScreenRef } from "@farm/sim"
import { drawScreen } from "./screen.ts"
import type { RenderOptions, RenderTheme } from "./types.ts"

const theme: RenderTheme = {
  dark: false,
  bg: "#000",
  fg: "#fff",
  muted: "#888",
  accent: "#f80",
  good: "#0f0",
  bad: "#f00",
}

const screen: ScreenRef = {
  game: "hop",
  phase: "game",
  state: {},
  ad: null,
  score: 0,
  phaseTicks: 0,
}

const options: RenderOptions = { width: 90, height: 160, quality: "thumb", time: 0, theme }

const recordingContext = (throwOn?: string): { ctx: CanvasRenderingContext2D; calls: string[] } => {
  const calls: string[] = []
  const ctx = new Proxy(
    {},
    {
      get: (_target, property) => {
        if (typeof property !== "string") return undefined
        if (property === "createLinearGradient" || property === "createRadialGradient") {
          return () => ({ addColorStop: () => {} })
        }
        if (property === "measureText") return () => ({ width: 0 })
        return () => {
          calls.push(property)
          if (property === throwOn) throw new Error(`${property} failed`)
        }
      },
      set: () => true,
    },
  ) as unknown as CanvasRenderingContext2D
  return { ctx, calls }
}

describe("drawScreen", () => {
  it("restores the canvas transform when a renderer throws", () => {
    const { ctx, calls } = recordingContext("clip")
    expect(() => drawScreen(ctx, screen, options)).toThrow("clip failed")
    expect(calls.filter((call) => call === "save")).toHaveLength(1)
    expect(calls.filter((call) => call === "restore")).toHaveLength(1)
  })

  it("balances save/restore on a normal frame", () => {
    const { ctx, calls } = recordingContext()
    drawScreen(ctx, screen, options)
    const saves = calls.filter((call) => call === "save").length
    const restores = calls.filter((call) => call === "restore").length
    expect(saves).toBeGreaterThan(0)
    expect(restores).toBe(saves)
  })
})
