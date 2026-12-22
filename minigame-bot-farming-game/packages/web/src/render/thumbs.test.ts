import { describe, expect, it, vi } from "vitest"
import { drawThumbnailFrame, registerThumb, setThumbVisible } from "./thumbs.ts"

vi.mock("../state/game.ts", () => ({ currentGame: () => null, onFrame: () => () => {} }))
vi.mock("../state/prefs.ts", () => ({ isDark: () => false }))

const fakeCanvas = (): HTMLCanvasElement =>
  ({
    // Zero-size skips the actual paint (no 2d context in node) but still exercises scheduling.
    clientWidth: 0,
    clientHeight: 0,
    width: 0,
    height: 0,
    isConnected: true,
    dataset: {},
    getContext: () => null,
  }) as unknown as HTMLCanvasElement

const drive = (from: number, to: number): void => {
  for (let time = from; time <= to; time += 1000 / 60) drawThumbnailFrame(time)
}

describe("thumbnail scheduling", () => {
  it("redraws every visible thumbnail about 10x per second, not one tile per 83 ms", () => {
    const canvases = Array.from({ length: 24 }, fakeCanvas)
    const unregister = canvases.map((canvas, index) => registerThumb(canvas, `device-${index}`))
    drive(0, 1000)

    for (const [index, canvas] of canvases.entries()) {
      const draws = Number(canvas.dataset.thumbDraws ?? 0)
      expect(draws, `thumbnail ${index} redraws in one second`).toBeGreaterThanOrEqual(8)
      expect(draws, `thumbnail ${index} does not waste frames`).toBeLessThanOrEqual(12)
    }
    for (const stop of unregister) stop()
  })

  it("leaves invisible thumbnails undrawn and draws them once they scroll in", () => {
    const canvas = fakeCanvas()
    const stop = registerThumb(canvas, "device")
    setThumbVisible(canvas, false)
    drive(0, 500)
    expect(canvas.dataset.thumbDraws).toBeUndefined()

    setThumbVisible(canvas, true)
    drive(500, 1000)
    expect(Number(canvas.dataset.thumbDraws ?? 0)).toBeGreaterThanOrEqual(4)
    stop()
  })
})
