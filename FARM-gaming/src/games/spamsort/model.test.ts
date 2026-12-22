import { describe, expect, it } from "vitest"
import { seedFrom } from "../../lib/rng.ts"
import { advance } from "../contract.ts"
import { CONTACTS, isContact, spamsort, TEMPLATES } from "./model.ts"

const seed = seedFrom(1234)

describe("spamsort", () => {
  it("never marks a contact's real address as spam", () => {
    expect(TEMPLATES.filter((t) => isContact(t) && t.spam)).toEqual([])
  })

  it("has impostors using a contact's name on another address", () => {
    const impostors = TEMPLATES.filter(
      (t) => t.spam && CONTACTS.some((c) => c.name === t.name && c.address !== t.from),
    )
    expect(impostors.length).toBeGreaterThan(2)
  })

  it("scores the front mail and breaks the streak on a wrong sort", () => {
    const s = advance(spamsort, spamsort.init(seed), 500)
    const front = s.belt[0]
    expect(front).toBeDefined()
    const right = spamsort.act(s, { sort: front?.spam ? "spam" : "inbox" })
    expect(right.score).toBe(11)
    expect(right.streak).toBe(1)
    const wrong = spamsort.act(s, { sort: front?.spam ? "inbox" : "spam" })
    expect(wrong.score).toBe(0)
    expect(wrong.wrong).toBe(1)
  })

  it("costs points when mail falls off the belt", () => {
    const s = advance(spamsort, spamsort.init(seed), 12_000)
    expect(s.missed).toBeGreaterThan(0)
    expect(s.streak).toBe(0)
  })

  it("ignores sorts on an empty belt", () => {
    const s = spamsort.init(seed)
    expect(spamsort.act(s, { sort: "spam" })).toBe(s)
  })
})
