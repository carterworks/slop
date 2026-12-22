import { EARNINGS_WINDOW_TICKS, REVENUE_BUCKET_TICKS, REVENUE_MAX_BUCKETS } from "./constants.ts"
import type { EarningPoint, RevenueState } from "./types.ts"

export function createRevenue(): RevenueState {
  const ring = Array.from({ length: REVENUE_MAX_BUCKETS }, () => 0)
  return { ring, lastBucket: 0 }
}

export function advanceRevenue(revenue: RevenueState, tick: number): void {
  const bucket = Math.floor(tick / REVENUE_BUCKET_TICKS)
  while (revenue.lastBucket < bucket) {
    revenue.lastBucket++
    revenue.ring[revenue.lastBucket % REVENUE_MAX_BUCKETS] = 0
  }
}

export function addRevenue(revenue: RevenueState, tick: number, amount: number): void {
  advanceRevenue(revenue, tick)
  const bucket = Math.floor(tick / REVENUE_BUCKET_TICKS)
  revenue.ring[bucket % REVENUE_MAX_BUCKETS] = (revenue.ring[bucket % REVENUE_MAX_BUCKETS] ?? 0) + amount
}

export function revenueHistory(revenue: RevenueState, tick: number): readonly number[] {
  const current = Math.floor(tick / REVENUE_BUCKET_TICKS)
  const start = Math.max(0, current - REVENUE_MAX_BUCKETS + 1)
  const out: number[] = []
  for (let bucket = start; bucket <= current; bucket++) {
    out.push(revenue.ring[bucket % REVENUE_MAX_BUCKETS] ?? 0)
  }
  return out
}

export function recordEarning(points: EarningPoint[], tick: number, amount: number): void {
  points.push({ tick, amount })
  const cutoff = tick - EARNINGS_WINDOW_TICKS
  let drop = 0
  while (drop < points.length && (points[drop]?.tick ?? tick) < cutoff) drop++
  if (drop > 0) points.splice(0, drop)
}

export function earningsPerMinute(points: readonly EarningPoint[], tick: number): number {
  let total = 0
  const cutoff = tick - EARNINGS_WINDOW_TICKS
  for (const point of points) {
    if (point.tick >= cutoff) total += point.amount
  }
  return total
}
