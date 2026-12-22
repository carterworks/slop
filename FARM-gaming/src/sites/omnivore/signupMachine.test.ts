import { describe, expect, it } from "vitest"
import { createActor, fromPromise, waitFor } from "xstate"
import { AlreadyRegistered, InvalidSignup } from "../../world/errors.ts"
import { captchaWord, signupMachine, type SignupDetails } from "./signupMachine.ts"

function start(submit: (details: SignupDetails) => Promise<unknown> = async () => undefined) {
  const submitted: SignupDetails[] = []
  const machine = signupMachine.provide({
    actors: {
      submit: fromPromise<unknown, SignupDetails>(({ input }) => {
        submitted.push(input)
        return submit(input)
      }),
    },
  })
  const actor = createActor(machine, { input: { seed: 42 } })
  actor.start()
  const set = (
    field: "displayName" | "username" | "password" | "confirm" | "captcha",
    value: string,
  ) => actor.send({ type: "UPDATE", field, value })
  const step = () => actor.getSnapshot().value
  const errors = () => actor.getSnapshot().context.errors
  return { actor, set, step, errors, submitted }
}

function fillToCaptcha(t: ReturnType<typeof start>) {
  t.set("displayName", "Pat Gamer")
  t.set("username", "Gamer_99")
  t.actor.send({ type: "NEXT" })
  t.set("password", "hunter22")
  t.set("confirm", "hunter22")
  t.actor.send({ type: "NEXT" })
}

describe("signup machine", () => {
  it("starts on the name step", () => {
    expect(start().step()).toBe("name")
  })

  it("requires a display name", () => {
    const t = start()
    t.set("username", "pat")
    t.actor.send({ type: "NEXT" })
    expect(t.step()).toBe("name")
    expect(t.errors().displayName).toBeTruthy()
  })

  it("checks the username against the domain's rules after lowercasing", () => {
    const t = start()
    t.set("displayName", "Pat")
    t.set("username", "no spaces!")
    t.actor.send({ type: "NEXT" })
    expect(t.step()).toBe("name")
    expect(t.errors().username).toBeTruthy()

    t.set("username", "Gamer_99")
    expect(t.errors().username).toBeUndefined()
    t.actor.send({ type: "NEXT" })
    expect(t.step()).toBe("password")
  })

  it("needs a 6 character password that matches its confirmation", () => {
    const t = start()
    t.set("displayName", "Pat")
    t.set("username", "pat")
    t.actor.send({ type: "NEXT" })

    t.set("password", "abc")
    t.set("confirm", "abc")
    t.actor.send({ type: "NEXT" })
    expect(t.step()).toBe("password")
    expect(t.errors().password).toBeTruthy()

    t.set("password", "abcdef")
    t.set("confirm", "abcdeg")
    t.actor.send({ type: "NEXT" })
    expect(t.step()).toBe("password")
    expect(t.errors().confirm).toBeTruthy()

    t.set("confirm", "abcdef")
    t.actor.send({ type: "NEXT" })
    expect(t.step()).toBe("captcha")
  })

  it("goes back without losing what was typed", () => {
    const t = start()
    fillToCaptcha(t)
    t.actor.send({ type: "BACK" })
    expect(t.step()).toBe("password")
    t.actor.send({ type: "BACK" })
    expect(t.step()).toBe("name")
    expect(t.actor.getSnapshot().context.username).toBe("Gamer_99")
  })

  it("draws the captcha word from the seed", () => {
    const t = start()
    expect(t.actor.getSnapshot().context.captchaWord).toBe(captchaWord(42))
    expect(captchaWord(42)).toBe(captchaWord(42))
    const words = new Set(Array.from({ length: 30 }, (_, i) => captchaWord(i)))
    expect(words.size).toBeGreaterThan(3)
  })

  it("rejects a wrong captcha and gives a new word", () => {
    const t = start()
    fillToCaptcha(t)
    const before = t.actor.getSnapshot().context.captchaWord
    t.set("captcha", "definitely not it")
    t.actor.send({ type: "NEXT" })
    expect(t.step()).toBe("captcha")
    expect(t.errors().captcha).toBeTruthy()
    expect(t.actor.getSnapshot().context.captchaWord).not.toBe(before)
    expect(t.actor.getSnapshot().context.captcha).toBe("")
  })

  it("can refresh the captcha", () => {
    const t = start()
    fillToCaptcha(t)
    const before = t.actor.getSnapshot().context.captchaWord
    t.actor.send({ type: "NEW_CAPTCHA" })
    expect(t.actor.getSnapshot().context.captchaWord).not.toBe(before)
  })

  it("accepts the captcha case-insensitively and submits", async () => {
    const t = start()
    fillToCaptcha(t)
    t.set("captcha", ` ${t.actor.getSnapshot().context.captchaWord.toUpperCase()} `)
    t.actor.send({ type: "NEXT" })
    expect(t.step()).toBe("submitting")
    await waitFor(t.actor, (s) => s.matches("done"))
    expect(t.submitted).toEqual([
      { displayName: "Pat Gamer", username: "Gamer_99", password: "hunter22" },
    ])
  })

  it("returns to the step a domain InvalidSignup error names", async () => {
    const t = start(() =>
      Promise.reject(new InvalidSignup({ field: "username", message: "Taken, sorry." })),
    )
    fillToCaptcha(t)
    t.set("captcha", t.actor.getSnapshot().context.captchaWord)
    t.actor.send({ type: "NEXT" })
    await waitFor(t.actor, (s) => !s.matches("submitting"))
    expect(t.step()).toBe("name")
    expect(t.errors().username).toBe("Taken, sorry.")
  })

  it("puts a password error on the password step", async () => {
    const t = start(() =>
      Promise.reject(new InvalidSignup({ field: "password", message: "Too weak." })),
    )
    fillToCaptcha(t)
    t.set("captcha", t.actor.getSnapshot().context.captchaWord)
    t.actor.send({ type: "NEXT" })
    await waitFor(t.actor, (s) => !s.matches("submitting"))
    expect(t.step()).toBe("password")
    expect(t.errors().password).toBe("Too weak.")
  })

  it("shows other domain errors on the captcha step", async () => {
    const t = start(() => Promise.reject(new AlreadyRegistered()))
    fillToCaptcha(t)
    t.set("captcha", t.actor.getSnapshot().context.captchaWord)
    t.actor.send({ type: "NEXT" })
    await waitFor(t.actor, (s) => !s.matches("submitting"))
    expect(t.step()).toBe("captcha")
    expect(t.actor.getSnapshot().context.failure?._tag).toBe("AlreadyRegistered")
  })
})
