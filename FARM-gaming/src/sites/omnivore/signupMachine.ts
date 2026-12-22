import { assign, fromPromise, setup } from "xstate"
import type { DomainError } from "../../world/errors.ts"

export type SignupDetails = {
  readonly displayName: string
  readonly username: string
  readonly password: string
}

export type SignupField = "displayName" | "username" | "password" | "confirm" | "captcha"

export type SignupContext = {
  readonly displayName: string
  readonly username: string
  readonly password: string
  readonly confirm: string
  readonly captcha: string
  readonly seed: number
  readonly captchaWord: string
  readonly errors: Partial<Record<SignupField, string>>
  /** A domain error that doesn't belong to one field, like AlreadyRegistered. */
  readonly failure: DomainError | null
}

export type SignupEvent =
  | { readonly type: "UPDATE"; readonly field: SignupField; readonly value: string }
  | { readonly type: "NEXT" }
  | { readonly type: "BACK" }
  | { readonly type: "NEW_CAPTCHA" }

const WORDS = [
  "modem",
  "dialup",
  "blog",
  "ajax",
  "podcast",
  "wiki",
  "myspace",
  "ringtone",
  "napster",
  "tamagotchi",
  "geocity",
  "flash",
  "webring",
  "hotspot",
  "megabyte",
  "screensaver",
  "zune",
  "razr",
] as const

/** Same seed, same word: the test and the SVG both depend on it. */
export function captchaWord(seed: number): string {
  let x = (Math.abs(Math.floor(seed)) * 2654435761 + 1013904223) >>> 0
  x ^= x >>> 15
  x = Math.imul(x, 2246822519) >>> 0
  return WORDS[x % WORDS.length] ?? "modem"
}

function nextCaptcha(seed: number) {
  const before = captchaWord(seed)
  let next = seed + 1
  while (captchaWord(next) === before) next++
  return { seed: next, captchaWord: captchaWord(next), captcha: "" }
}

const USERNAME = /^[a-z0-9._]{3,20}$/

export const addressFor = (username: string) =>
  `${username.trim().toLowerCase() || "yourname"}@omnivore.com`

function nameErrors(c: SignupContext): SignupContext["errors"] {
  const errors: Partial<Record<SignupField, string>> = {}
  if (!c.displayName.trim()) errors.displayName = "Please tell us your name."
  if (!USERNAME.test(c.username.trim().toLowerCase())) {
    errors.username =
      "Usernames are 3 to 20 characters: lowercase letters, numbers, periods and underscores."
  }
  return errors
}

function passwordErrors(c: SignupContext): SignupContext["errors"] {
  const errors: Partial<Record<SignupField, string>> = {}
  if (c.password.length < 6) errors.password = "Passwords need at least 6 characters."
  else if (c.password !== c.confirm) errors.confirm = "The two passwords you typed don't match."
  return errors
}

const captchaOk = (c: SignupContext) =>
  c.captcha.trim().toLowerCase() === c.captchaWord.toLowerCase()

const isEmpty = (o: object) => Object.keys(o).length === 0

const fieldOf = (e: unknown): "displayName" | "username" | "password" | null =>
  typeof e === "object" && e !== null && "_tag" in e && e._tag === "InvalidSignup" && "field" in e
    ? (e.field as "displayName" | "username" | "password")
    : null

const messageOf = (e: unknown) =>
  typeof e === "object" && e !== null && "message" in e
    ? String(e.message)
    : "We're making Omnivore even better. Please try again in a moment."

export const signupMachine = setup({
  types: {
    context: {} as SignupContext,
    events: {} as SignupEvent,
    input: {} as { seed: number },
  },
  actors: {
    // The site provides the real one, which dispatches `signUp` through the network.
    submit: fromPromise<unknown, SignupDetails>(async () => undefined),
  },
  guards: {
    nameValid: ({ context }) => isEmpty(nameErrors(context)),
    passwordValid: ({ context }) => isEmpty(passwordErrors(context)),
    captchaValid: ({ context }) => captchaOk(context),
    failedOnName: ({ event }) => {
      const f = fieldOf((event as { error?: unknown }).error)
      return f === "displayName" || f === "username"
    },
    failedOnPassword: ({ event }) => fieldOf((event as { error?: unknown }).error) === "password",
  },
}).createMachine({
  id: "signup",
  initial: "name",
  context: ({ input }) => ({
    displayName: "",
    username: "",
    password: "",
    confirm: "",
    captcha: "",
    seed: input.seed,
    captchaWord: captchaWord(input.seed),
    errors: {},
    failure: null,
  }),
  on: {
    UPDATE: {
      actions: assign(({ context, event }) => {
        const { [event.field]: _cleared, ...errors } = context.errors
        return { [event.field]: event.value, errors, failure: null }
      }),
    },
  },
  states: {
    name: {
      on: {
        NEXT: [
          { guard: "nameValid", target: "password", actions: assign({ errors: {} }) },
          { actions: assign({ errors: ({ context }) => nameErrors(context) }) },
        ],
      },
    },
    password: {
      on: {
        BACK: "name",
        NEXT: [
          { guard: "passwordValid", target: "captcha", actions: assign({ errors: {} }) },
          { actions: assign({ errors: ({ context }) => passwordErrors(context) }) },
        ],
      },
    },
    captcha: {
      on: {
        BACK: "password",
        NEW_CAPTCHA: { actions: assign(({ context }) => nextCaptcha(context.seed)) },
        NEXT: [
          { guard: "captchaValid", target: "submitting", actions: assign({ errors: {} }) },
          {
            actions: assign(({ context }) => ({
              ...nextCaptcha(context.seed),
              errors: {
                captcha: "Those weren't the letters we were thinking of. Here's a fresh set.",
              },
            })),
          },
        ],
      },
    },
    submitting: {
      invoke: {
        src: "submit",
        input: ({ context }) => ({
          displayName: context.displayName,
          username: context.username,
          password: context.password,
        }),
        onDone: "done",
        onError: [
          {
            guard: "failedOnName",
            target: "name",
            actions: assign(({ event }) => ({
              errors: { [fieldOf(event.error) ?? "username"]: messageOf(event.error) },
            })),
          },
          {
            guard: "failedOnPassword",
            target: "password",
            actions: assign(({ event }) => ({ errors: { password: messageOf(event.error) } })),
          },
          {
            target: "captcha",
            actions: assign(({ context, event }) => ({
              ...nextCaptcha(context.seed),
              failure: event.error as DomainError,
            })),
          },
        ],
      },
    },
    done: { type: "final" },
  },
})
