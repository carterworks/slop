import { describe, expect, it } from "vitest"
import { formatCompactMoney, formatMoney, formatNumber, formatPercent, formatRate, formatTime } from "./format.ts"

describe("formatMoney", () => {
  it("keeps cents and groups thousands", () => {
    expect(formatMoney(0)).toBe("$0.00")
    expect(formatMoney(4)).toBe("$4.00")
    expect(formatMoney(1234.5)).toBe("$1,234.50")
    expect(formatMoney(1234567.891)).toBe("$1,234,567.89")
  })

  it("puts the sign before the dollar mark and avoids negative zero", () => {
    expect(formatMoney(-1.5)).toBe("-$1.50")
    expect(formatMoney(-0.001)).toBe("$0.00")
  })

  it("renders non-finite values as a dash", () => {
    expect(formatMoney(Number.NaN)).toBe("—")
    expect(formatMoney(Number.POSITIVE_INFINITY)).toBe("—")
  })
})

describe("formatCompactMoney", () => {
  it("leaves small amounts exact", () => {
    expect(formatCompactMoney(0.3)).toBe("$0.30")
    expect(formatCompactMoney(999.99)).toBe("$999.99")
  })

  it("compacts thousands, millions and billions", () => {
    expect(formatCompactMoney(1000)).toBe("$1k")
    expect(formatCompactMoney(1540)).toBe("$1.5k")
    expect(formatCompactMoney(20_000)).toBe("$20k")
    expect(formatCompactMoney(3_400_000)).toBe("$3.4M")
    expect(formatCompactMoney(2_000_000_000)).toBe("$2B")
  })
})

describe("formatNumber / formatRate / formatPercent / formatTime", () => {
  it("groups and rounds numbers", () => {
    expect(formatNumber(1000)).toBe("1,000")
    expect(formatNumber(12.345, 1)).toBe("12.3")
    expect(formatNumber(-1200)).toBe("-1,200")
  })

  it("formats rates and ratios", () => {
    expect(formatRate(0.42)).toBe("$0.42/min")
    expect(formatPercent(0)).toBe("0%")
    expect(formatPercent(0.0123)).toBe("1.2%")
    expect(formatPercent(0.25)).toBe("25%")
  })

  it("formats clock time from seconds", () => {
    expect(formatTime(0)).toBe("0:00")
    expect(formatTime(7.9)).toBe("0:07")
    expect(formatTime(125)).toBe("2:05")
  })
})
