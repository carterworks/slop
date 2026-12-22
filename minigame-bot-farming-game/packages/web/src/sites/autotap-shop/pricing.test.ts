import { describe, expect, it } from "vitest"
import { burnerCost, purchaseGate } from "./pricing.ts"

const base = { owned: false, missingRequirement: null, blocked: null, price: 10, balance: 100 }

describe("purchaseGate", () => {
  it("lets you buy when nothing stands in the way", () => {
    expect(purchaseGate(base)).toEqual({ enabled: true, label: "buy" })
  })

  it("owns what you own", () => {
    expect(purchaseGate({ ...base, owned: true })).toEqual({ enabled: false, label: "OWNED" })
  })

  it("explains a missing prerequisite before mentioning money", () => {
    expect(purchaseGate({ ...base, missingRequirement: "AutoTap Plus", balance: 0 })).toEqual({
      enabled: false,
      label: "requires AutoTap Plus",
    })
  })

  it("reports a shortfall to the cent", () => {
    expect(purchaseGate({ ...base, price: 30, balance: 12.5 })).toEqual({
      enabled: false,
      label: "need $17.50 more",
    })
  })

  it("lets a structural block win over price and ownership", () => {
    expect(purchaseGate({ ...base, owned: true, blocked: "install autotap first" })).toEqual({
      enabled: false,
      label: "install autotap first",
    })
  })
})

describe("burnerCost", () => {
  it("is ten percent of the instance, never under two dollars", () => {
    expect(burnerCost(8)).toBe(2)
    expect(burnerCost(30)).toBe(3)
    expect(burnerCost(800)).toBe(80)
  })
})
