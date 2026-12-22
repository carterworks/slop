import { describe, expect, it } from "vitest"
import { formatBankDate, maskAccount, statementText } from "./statement.ts"

describe("bank clock", () => {
  it("opens at 09:00 on Day 1 and runs a bank minute per game minute", () => {
    expect(formatBankDate(0)).toBe("Day 1, 09:00")
    expect(formatBankDate(60 * 10)).toBe("Day 1, 09:10")
    expect(formatBankDate(60 * 60)).toBe("Day 1, 10:00")
  })

  it("rolls over to the next day instead of printing 24:00", () => {
    expect(formatBankDate(60 * 60 * 15)).toBe("Day 2, 00:00")
    expect(formatBankDate(60 * 60 * 39)).toBe("Day 3, 00:00")
  })
})

describe("maskAccount", () => {
  it("keeps only the last four digits", () => {
    expect(maskAccount("1234567890")).toBe("••••7890")
    expect(maskAccount("1234")).toBe("••••1234")
  })

  it("never reveals a short or empty account number", () => {
    expect(maskAccount("")).toBe("••••")
    expect(maskAccount("12")).toBe("••••")
  })
})

describe("statementText", () => {
  const text = statementText({
    accountNumber: "1234567890",
    fromTick: 0,
    toTick: 60 * 12,
    openingBalance: 0,
    closingBalance: 9.5,
    entries: [
      { tick: 60 * 2, label: "Cash out from PlayCash", amount: 9.5 },
      { tick: 60 * 8, label: "AutoTap · Screen Peek", amount: -10 },
      { tick: 60 * 9, label: "Cash out from PlayCash", amount: 10 },
    ],
  })

  it("is a plain-text statement a bank would mail", () => {
    expect(text).toContain("NEIGHBORLY BANK & TRUST")
    expect(text).toContain("Account: ••••7890")
    expect(text).toContain("Period: Day 1, 09:00 – Day 1, 09:12")
    expect(text).toContain("Opening balance: $0.00")
    expect(text).toContain("Closing balance: $9.50")
  })

  it("lists every movement in tick order with signed amounts", () => {
    const lines = text.split("\n")
    const first = lines.findIndex((line) => line.includes("Cash out from PlayCash"))
    const debit = lines.findIndex((line) => line.includes("AutoTap · Screen Peek"))
    expect(first).toBeGreaterThan(-1)
    expect(debit).toBeGreaterThan(first)
    expect(lines[debit]).toContain("-$10.00")
    expect(lines[first]).toContain("+$9.50")
  })

  it("ends with the parody insurance notice", () => {
    expect(text).toContain("Neighborly Pinky Promise")
  })
})
