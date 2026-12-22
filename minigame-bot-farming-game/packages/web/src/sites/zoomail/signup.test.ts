import { describe, expect, it } from "vitest"
import { addressFor, checkUsername, passwordStrength } from "./signup.ts"

describe("ZooMail usernames", () => {
  it("accepts exactly what createEmail accepts", () => {
    for (const value of ["abc", "a.b_c", "player_99", "a".repeat(20)]) {
      expect(checkUsername(value).ok).toBe(true)
    }
  })

  it("explains each rejection in the player's language", () => {
    expect(checkUsername("").ok).toBe(false)
    expect(checkUsername("ab").message).toContain("3 characters")
    expect(checkUsername("a".repeat(21)).message).toContain("20")
    expect(checkUsername("NotAllowed").message).toContain("Lowercase")
    expect(checkUsername("space here").message).toContain("Lowercase")
  })

  it("trims the username before validating and building the address", () => {
    expect(checkUsername("  carter  ").ok).toBe(true)
    expect(addressFor("  carter  ")).toBe("carter@zoomail.net")
  })
})

describe("the decorative password meter", () => {
  it("never rises above four segments and always has a label", () => {
    for (const value of ["", "a", "abc", "abcd", "Abcdefg1!", "correct horse battery staple"]) {
      const result = passwordStrength(value)
      expect(result.level).toBeGreaterThanOrEqual(0)
      expect(result.level).toBeLessThanOrEqual(4)
      expect(result.label.length).toBeGreaterThan(0)
    }
  })

  it("calls a long mixed password suspicious", () => {
    expect(passwordStrength("Abcdefgh1!xyz").label).toContain("Suspicious")
    expect(passwordStrength("").label).toBe("Absurdly weak")
  })
})
