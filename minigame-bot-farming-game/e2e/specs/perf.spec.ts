import { expect, test } from "@playwright/test"
import { gotoFresh, gotoPage, makeRichSave, view } from "../support/farm.ts"

interface FrameSample {
  readonly intervals: readonly number[]
  readonly longTasks: readonly { readonly start: number; readonly duration: number }[]
}

// Playwright tracing stalls frames in headless Chromium; a perf run must not record one.
test.use({ trace: "off" })

test.describe("device wall performance", () => {
  test.setTimeout(120_000)

  test("24 devices stay inside the frame budget", async ({ page }) => {
    test.skip(test.info().project.name !== "desktop", "frame budget is measured on desktop Chromium")
    await gotoFresh(page)
    await makeRichSave(page, {
      cash: 100_000,
      upgrades: ["rack.2", "rack.3", "rack.4"],
      devices: Array.from({ length: 24 }, () => ({ model: "burner", game: "hop" })),
    })
    const farm = await view(page)
    expect(farm.rackSlots).toBe(24)
    expect(farm.devices.filter((device) => device.id !== "personal")).toHaveLength(24)
    expect(farm.devices.filter((device) => device.id !== "personal").every((device) => device.game === "hop")).toBe(
      true,
    )

    await gotoPage(page, "devices")
    await expect(page.getByTestId("device-grid")).toBeVisible()
    await expect.poll(() => page.locator(".device-card canvas").count()).toBe(25)
    // The budget is measured with the wall already loaded, so skip the mounting frames.
    await page.waitForTimeout(2000)

    const sample = await page.evaluate(
      () =>
        new Promise<FrameSample>((resolve) => {
          const longTasks: { start: number; duration: number }[] = []
          const observer = new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) longTasks.push({ start: entry.startTime, duration: entry.duration })
          })
          observer.observe({ type: "longtask" })

          const frames: number[] = []
          const started = performance.now()
          const step = (now: number) => {
            frames.push(now)
            if (now - started < 5000) {
              requestAnimationFrame(step)
              return
            }
            observer.disconnect()
            const intervals: number[] = []
            for (let index = 1; index < frames.length; index++) {
              intervals.push((frames[index] as number) - (frames[index - 1] as number))
            }
            resolve({ intervals, longTasks })
          }
          requestAnimationFrame(step)
        }),
    )

    const sorted = [...sample.intervals].toSorted((a, b) => a - b)
    const quantile = (ratio: number) => sorted[Math.floor(ratio * (sorted.length - 1))] ?? 0
    const p50 = quantile(0.5)
    const p90 = quantile(0.9)
    const p95 = quantile(0.95)
    const lateLongTasks = sample.longTasks.filter((task) => task.duration > 50 && task.start > 2000)
    const worstLongTask = sample.longTasks.reduce((worst, task) => Math.max(worst, task.duration), 0)

    console.log(
      `[perf] frames=${sample.intervals.length} p50=${p50.toFixed(2)}ms p90=${p90.toFixed(2)}ms p95=${p95.toFixed(2)}ms max=${(sorted.at(-1) ?? 0).toFixed(2)}ms worstLongTask=${worstLongTask.toFixed(1)}ms late(>50ms after 2s)=${lateLongTasks.length}`,
    )
    test.info().annotations.push({
      type: "perf",
      description: `p95 frame ${p95.toFixed(2)}ms; worst long task ${worstLongTask.toFixed(1)}ms`,
    })

    expect(sample.intervals.length).toBeGreaterThan(120)
    expect(p95, "p95 frame interval").toBeLessThanOrEqual(20)
    expect(lateLongTasks.map((task) => `>50ms at ${(task.start / 1000).toFixed(1)}s`)).toEqual([])

    const drawRates = await page.evaluate(async () => {
      const canvases = [...document.querySelectorAll<HTMLCanvasElement>(".device-card canvas")]
      const visible = canvases.filter((canvas) => {
        const rect = canvas.getBoundingClientRect()
        return rect.width > 0 && rect.bottom > -80 && rect.top < window.innerHeight + 80
      })
      const before = visible.map((canvas) => Number(canvas.dataset.thumbDraws ?? 0))
      await new Promise((resolve) => setTimeout(resolve, 1000))
      return visible.map((canvas, index) => Number(canvas.dataset.thumbDraws ?? 0) - (before[index] ?? 0))
    })
    console.log(`[perf] visible thumbnails=${drawRates.length} redraws/s=${drawRates.join(",")}`)
    expect(drawRates.length, "visible thumbnails sampled").toBeGreaterThan(4)
    for (const [index, rate] of drawRates.entries()) {
      expect(rate, `visible thumbnail ${index} redraws per second`).toBeGreaterThanOrEqual(5)
    }
  })
})
