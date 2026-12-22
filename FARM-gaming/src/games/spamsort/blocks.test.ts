import { describe, expect, it } from "vitest"
import { decide, type Program } from "../blocks.ts"
import { blocks, solutionRules } from "./blocks.ts"
import { CONTACTS, TEMPLATES } from "./model.ts"

const viewOf = (mail?: { name: string; from: string; subject: string }) => ({
  msLeft: 30_000,
  lag: 35,
  mails: mail ? [{ id: 1, y: 0.5, msLeft: 2000, ...mail }] : [],
  contacts: CONTACTS,
})

const matches = (test: string, mail: { name: string; from: string; subject: string }) =>
  blocks.conditions["mail"]?.test(viewOf(mail), { test }, undefined) !== null

describe("spamsort blocks", () => {
  it("spots FREE in the subject", () => {
    expect(matches("free", { name: "x", from: "a@b.com", subject: "FREE R0LEX" })).toBe(true)
    expect(matches("free", { name: "x", from: "a@b.com", subject: "hot singles" })).toBe(false)
  })

  it("calls shouting, money and digits for letters spammy", () => {
    for (const subject of ["$$$ cash", "WIN big", "wow!!!", "ur l0an"])
      expect(matches("spammy", { name: "x", from: "a@b.com", subject })).toBe(true)
    expect(matches("spammy", { name: "x", from: "a@b.com", subject: "invoice attached" })).toBe(
      false,
    )
  })

  it("trusts only a contact's exact address", () => {
    expect(
      matches("contact", { name: "Mom", from: "lindasue1957@omnivore.com", subject: "" }),
    ).toBe(true)
    expect(matches("contact", { name: "Mom", from: "lindasue1957@omnivore.ws", subject: "" })).toBe(
      false,
    )
  })

  it("catches a contact's name on another address", () => {
    expect(
      matches("impostor", { name: "Kevin", from: "kev.the.dude@0mnivore.com", subject: "" }),
    ).toBe(true)
    expect(
      matches("impostor", { name: "Kevin", from: "kev.the.dude@omnivore.com", subject: "" }),
    ).toBe(false)
    expect(
      matches("impostor", { name: "Sarah M.", from: "sarah.m@omnivore.com", subject: "" }),
    ).toBe(false)
  })

  it("flags shady domains", () => {
    expect(matches("shady", { name: "x", from: "duke@royal-gravlax.gov.zz", subject: "" })).toBe(
      true,
    )
    expect(matches("shady", { name: "x", from: "orders@pixelparts.com", subject: "" })).toBe(false)
  })

  it("does nothing on an empty belt", () => {
    const sort: Program = [
      { when: { block: "always", params: {} }, do: { block: "sort", params: { folder: "spam" } } },
    ]
    expect(decide(blocks, sort, viewOf(), undefined).rule).toBeNull()
    expect(decide(blocks, sort, viewOf(TEMPLATES[0]), undefined).step).toEqual({
      act: ["sort", "spam"],
    })
  })

  it("sorts every template right with the solution", () => {
    for (const t of TEMPLATES) {
      const { step } = decide(blocks, solutionRules, viewOf(t), undefined)
      expect(step, `${t.from}: ${t.subject}`).toEqual({ act: ["sort", t.spam ? "spam" : "inbox"] })
    }
  })
})
