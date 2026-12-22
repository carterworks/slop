import { describe, expect, it } from "vitest"
import { simDate, simDateFormat } from "./simdate.ts"

describe("simDate", () => {
  it("keeps month, day and time but moves to 2006", () => {
    const d = simDate(new Date(2026, 10, 25, 22, 15))
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()]).toEqual([2006, 10, 25, 22])
    expect(simDateFormat("en-US", { year: "numeric" }).format(Date.now())).toBe("2006")
  })
})
