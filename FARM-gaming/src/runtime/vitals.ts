import { onCLS, onINP, onLCP, onTTFB, type Metric } from "web-vitals"
import type { TraceLog } from "./trace.ts"

export type VitalsSnapshot = Partial<Record<Metric["name"], number>>

const vitals: VitalsSnapshot = {}

export const getVitals = (): VitalsSnapshot => ({ ...vitals })

/**
 * Web vitals land in the same trace log as Effect spans, so about:perf and the
 * perf e2e test read one source. `window.__vitals` is for Playwright.
 */
export function startVitals(log: TraceLog) {
  const record = (m: Metric) => {
    vitals[m.name] = m.value
    log.push({
      id: m.id,
      name: `vital ${m.name}`,
      startMs: performance.now(),
      durationMs: m.value,
      ok: m.rating !== "poor",
      attributes: { rating: m.rating },
    })
  }
  onCLS(record, { reportAllChanges: true })
  onINP(record, { reportAllChanges: true })
  onLCP(record, { reportAllChanges: true })
  onTTFB(record)
  Object.assign(globalThis, { __vitals: getVitals })

  if ("PerformanceObserver" in globalThis) {
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
          log.push({
            id: `lt-${e.startTime}`,
            name: "longtask",
            startMs: e.startTime,
            durationMs: e.duration,
            ok: e.duration < 100,
            attributes: {},
          })
        }
      }).observe({ type: "longtask", buffered: true })
    } catch {
      // longtask isn't supported everywhere (Safari); vitals still work.
    }
  }
}
