import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { ECONOMY } from "../economy.ts"
import { gameById } from "../games/registry.ts"
import { bux, dollars } from "../lib/money.ts"
import { buildScenario } from "../debug/scenarios.ts"
import { createWorldStore, memoryPersistence, step, type WorldStore } from "./store.ts"

function setup() {
  let t = 1_000_000
  const persistence = memoryPersistence()
  const store = createWorldStore({ persistence, now: () => t, saveDelayMs: 0 })
  const advance = (ms: number) => {
    t += ms
    store.dispatch({ type: "tick" })
  }
  return { store, advance, persistence }
}

const signUp = (store: WorldStore) =>
  store.dispatch({ type: "signUp", username: "Gamer_99", displayName: "Pat", password: "hunter22" })

const profile = (store: WorldStore) => {
  const p = store.getState().profile
  if (!p) throw new Error("no profile")
  return p
}

const err = (r: Result.Result<unknown, { _tag: string }>) =>
  Result.isFailure(r) ? r.failure._tag : "ok"

describe("signup", () => {
  it("creates account, bank and welcome mail", () => {
    const { store } = setup()
    expect(err(signUp(store))).toBe("ok")
    const p = profile(store)
    expect(p.user.username).toBe("gamer_99")
    expect(p.bank.balance).toBe(ECONOMY.bankWelcome)
    expect(p.mail.map((m) => m.template)).toEqual(["welcome_omnivore", "welcome_bank"])
  })

  it("validates input and refuses a second account", () => {
    const { store } = setup()
    expect(
      err(
        store.dispatch({ type: "signUp", username: "x", displayName: "P", password: "longenough" }),
      ),
    ).toBe("InvalidSignup")
    expect(
      err(
        store.dispatch({ type: "signUp", username: "okname", displayName: "P", password: "123" }),
      ),
    ).toBe("InvalidSignup")
    signUp(store)
    expect(err(signUp(store))).toBe("AlreadyRegistered")
  })

  it("requires sign-in for profile commands", () => {
    const { store } = setup()
    expect(err(store.dispatch({ type: "joinBux" }))).toBe("NotSignedIn")
    signUp(store)
    store.dispatch({ type: "signOut" })
    expect(err(store.dispatch({ type: "joinBux" }))).toBe("NotSignedIn")
    expect(err(store.dispatch({ type: "signIn", username: "gamer_99", password: "nope" }))).toBe(
      "BadCredentials",
    )
    expect(
      err(store.dispatch({ type: "signIn", username: "GAMER_99", password: "hunter22" })),
    ).toBe("ok")
  })
})

describe("story", () => {
  it("delivers the BuxBonanza spam a few seconds after signup", () => {
    const { store, advance } = setup()
    signUp(store)
    advance(5_000)
    expect(profile(store).mail.some((m) => m.template === "spam_bux")).toBe(false)
    advance(10_000)
    expect(profile(store).mail[0]?.template).toBe("spam_bux")
  })

  it("announces mail the story sends right away, not just scheduled mail", () => {
    const { store } = setup()
    signUp(store)
    store.dispatch({ type: "joinBux" })
    store.dispatch({ type: "linkBank" })
    store.dispatch({
      type: "recordGame",
      game: "bonk",
      score: gameById("bonk").parScore * 2,
      by: "human",
    })
    const r = step(store.getState(), { type: "cashOut", amount: bux(100_000) }, store.now())
    if (Result.isFailure(r)) throw new Error(r.failure._tag)
    const arrived = r.success.events.flatMap((e) =>
      e.type === "mailArrived" ? [e.mail.template] : [],
    )
    expect(arrived).toContain("bank_deposit")
  })

  it("sends the b0tfarm spam after the first cashout", () => {
    const { store, advance } = setup()
    signUp(store)
    store.dispatch({ type: "joinBux" })
    store.dispatch({ type: "linkBank" })
    store.dispatch({
      type: "recordGame",
      game: "bonk",
      score: gameById("bonk").parScore * 2,
      by: "human",
    })
    expect(err(store.dispatch({ type: "cashOut", amount: bux(100_000) }))).toBe("ok")
    expect(profile(store).bux?.balance).toBe(0)
    advance(30_000)
    expect(profile(store).mail.some((m) => m.template === "spam_farm")).toBe(true)
  })

  it("reacts to bots with mid-game mail", () => {
    const { store, advance } = setup()
    signUp(store)
    store.dispatch({ type: "joinBux" })
    store.dispatch({ type: "linkBank" })
    for (let i = 0; i < 6; i++)
      store.dispatch({ type: "recordGame", game: "bonk", score: 2000, by: "human" })
    store.dispatch({ type: "cashOut", amount: bux(1_000_000) })
    store.dispatch({ type: "buyUpgrade", upgrade: "farmhand" })
    store.dispatch({ type: "recordGame", game: "bonk", score: 100, by: "bot" })
    advance(120_000)
    expect(profile(store).mail.some((m) => m.template === "brenda_suspects")).toBe(true)
  })
})

describe("economy", () => {
  it("cashout needs a linked bank and the minimum", () => {
    const { store } = setup()
    signUp(store)
    store.dispatch({ type: "joinBux" })
    expect(err(store.dispatch({ type: "cashOut", amount: bux(250) }))).toBe("BankNotLinked")
    store.dispatch({ type: "linkBank" })
    expect(err(store.dispatch({ type: "cashOut", amount: bux(250) }))).toBe("BelowMinimum")
  })

  it("buying upgrades charges the bank and enforces funds and requirements", () => {
    const { store } = setup()
    signUp(store)
    expect(err(store.dispatch({ type: "buyUpgrade", upgrade: "reflex" }))).toBe(
      "UpgradeUnavailable",
    )
    expect(err(store.dispatch({ type: "buyUpgrade", upgrade: "farmhand" }))).toBe(
      "InsufficientFunds",
    )
  })

  it("bots trigger captchas that pause payouts until solved", () => {
    const { store } = setup()
    signUp(store)
    store.dispatch({ type: "joinBux" })
    // Give the player cash by hand: the reducer is the only writer, so grant via many human games.
    store.dispatch({ type: "linkBank" })
    for (let i = 0; i < 6; i++)
      store.dispatch({ type: "recordGame", game: "bonk", score: 2000, by: "human" })
    store.dispatch({ type: "cashOut", amount: bux(1_000_000) })
    expect(profile(store).bank.balance).toBeGreaterThan(dollars(9.99))
    expect(err(store.dispatch({ type: "buyUpgrade", upgrade: "farmhand" }))).toBe("ok")
    for (let i = 0; i < ECONOMY.captchaEvery; i++) {
      expect(err(store.dispatch({ type: "recordGame", game: "bonk", score: 100, by: "bot" }))).toBe(
        "ok",
      )
    }
    expect(profile(store).bux?.captcha.status).toBe("required")
    expect(err(store.dispatch({ type: "recordGame", game: "bonk", score: 100, by: "bot" }))).toBe(
      "CaptchaRequired",
    )
    store.dispatch({ type: "solveCaptcha" })
    expect(err(store.dispatch({ type: "recordGame", game: "bonk", score: 100, by: "bot" }))).toBe(
      "ok",
    )
  })

  it("bots can only play licensed games", () => {
    const { store } = setup()
    signUp(store)
    store.dispatch({ type: "joinBux" })
    expect(err(store.dispatch({ type: "recordGame", game: "math", score: 100, by: "bot" }))).toBe(
      "FarmNotOwned",
    )
  })
})

describe("validation", () => {
  it("rejects impossible scores and never stores NaN", () => {
    const { store } = setup()
    signUp(store)
    store.dispatch({ type: "joinBux" })
    for (const score of [Number.NaN, Infinity, -5, 1.5, 1e12]) {
      expect(err(store.dispatch({ type: "recordGame", game: "bonk", score, by: "human" }))).toBe(
        "NoSuchThing",
      )
    }
    expect(profile(store).bux?.balance).toBe(ECONOMY.signupBonusBux)
  })
})

describe("admin settings", () => {
  it("only the winner can change them", () => {
    const { store } = setup()
    signUp(store)
    expect(err(store.dispatch({ type: "setAdmin", setting: "comicSans", on: true }))).toBe(
      "NotAdmin",
    )
  })

  it("old saves without admin settings get defaults", () => {
    const { store, persistence } = setup()
    signUp(store)
    const raw = structuredClone(persistence.saved()) as { profile: Record<string, unknown> }
    delete raw.profile["admin"]
    const again = createWorldStore({ persistence: memoryPersistence(raw) })
    expect(again.getState().profile?.admin.comicSans).toBe(false)
  })
})

describe("persistence", () => {
  it("round-trips the world", () => {
    const { store, persistence } = setup()
    signUp(store)
    const again = createWorldStore({ persistence, saveDelayMs: 0 })
    expect(again.getState().profile?.user.username).toBe("gamer_99")
  })

  it("survives partial saves without crashing", () => {
    for (const raw of [
      { version: 1 },
      { version: 1, profile: null, browser: { tabs: [] } },
      { version: 1, browser: null },
    ]) {
      const store = createWorldStore({ persistence: memoryPersistence(raw) })
      expect(store.getState().browser.tabs.length).toBeGreaterThan(0)
    }
  })

  it("ignores saves from other versions", () => {
    const store = createWorldStore({ persistence: memoryPersistence({ version: 0, profile: {} }) })
    expect(store.getState().profile).toBeNull()
  })
})

describe("reset", () => {
  it("forgets skipped time", () => {
    const { store } = setup()
    const before = store.now()
    store.skipTime(3_600_000)
    store.reset()
    expect(store.now()).toBe(before)
  })
})

describe("accounts on this computer", () => {
  const signUpAs = (store: WorldStore, username: string, displayName: string) =>
    store.dispatch({ type: "signUp", username, displayName, password: "hunter22" })

  it("a new account shelves the current save and starts a fresh one", () => {
    const { store } = setup()
    signUp(store)
    store.dispatch({ type: "joinBux" })
    store.newAccount()
    expect(store.getState().profile).toBeNull()
    expect(store.accounts()).toEqual([
      { username: "gamer_99", displayName: "Pat", current: false, signedIn: false },
    ])
    expect(err(signUpAs(store, "second", "Sam"))).toBe("ok")
    expect(store.accounts().map((a) => [a.username, a.current])).toEqual([
      ["second", true],
      ["gamer_99", false],
    ])
  })

  it("switching loads the other save signed out, with its progress, and shelves this one", () => {
    const { store } = setup()
    signUp(store)
    store.dispatch({ type: "joinBux" })
    const balance = profile(store).bux?.balance
    store.newAccount()
    signUpAs(store, "second", "Sam")
    expect(err(store.switchAccount("gamer_99"))).toBe("ok")
    expect(profile(store).user.username).toBe("gamer_99")
    expect(profile(store).signedIn).toBe(false)
    expect(profile(store).bux?.balance).toBe(balance)
    expect(
      err(store.dispatch({ type: "signIn", username: "gamer_99", password: "hunter22" })),
    ).toBe("ok")
    expect(store.accounts().find((a) => a.username === "second")).toEqual({
      username: "second",
      displayName: "Sam",
      current: false,
      signedIn: false,
    })
  })

  it("keeps the browser's tabs when switching", () => {
    const { store } = setup()
    signUp(store)
    store.dispatch({ type: "browser", command: { type: "openTab", url: "http://fetch.com/" } })
    const tabs = store.getState().browser.tabs.length
    store.newAccount()
    expect(store.getState().browser.tabs.length).toBe(tabs)
  })

  it("refuses an Omnivore ID that another account on this computer already has", () => {
    const { store } = setup()
    signUp(store)
    store.newAccount()
    expect(err(signUpAs(store, "Gamer_99", "Imposter"))).toBe("InvalidSignup")
  })

  it("can't switch to an account that isn't here", () => {
    const { store } = setup()
    signUp(store)
    expect(err(store.switchAccount("nobody"))).toBe("UnknownAccount")
    expect(profile(store).user.username).toBe("gamer_99")
  })

  it("Clear Private Data forgets every account on this computer", () => {
    const { store } = setup()
    signUp(store)
    store.newAccount()
    store.reset()
    expect(store.accounts()).toEqual([])
  })

  it("remembers shelved accounts across reloads", () => {
    const { store, persistence } = setup()
    signUp(store)
    store.newAccount()
    signUpAs(store, "second", "Sam")
    const reloaded = createWorldStore({ persistence, now: () => 2_000_000, saveDelayMs: 0 })
    expect(reloaded.accounts().map((a) => a.username)).toEqual(["second", "gamer_99"])
    expect(err(reloaded.switchAccount("gamer_99"))).toBe("ok")
  })
})

describe("story mail", () => {
  const templates = (store: WorldStore) => profile(store).mail.map((m) => m.template)

  it("Omnivore introduces you to BuxBonanza after you join", () => {
    const { store, advance } = setup()
    signUp(store)
    store.dispatch({ type: "joinBux" })
    advance(30_000)
    expect(templates(store)).toContain("omnivore_friends")
  })

  it("the Duke follows up on your first cash-out, after his first letter, quoting your balance", () => {
    const { store, advance } = setup()
    signUp(store)
    store.dispatch({ type: "joinBux" })
    store.dispatch({ type: "linkBank" })
    store.dispatch({
      type: "recordGame",
      game: "bonk",
      score: gameById("bonk").parScore * 2,
      by: "human",
    })
    store.dispatch({ type: "cashOut", amount: bux(100_000) })
    for (let i = 0; i < 40; i++) advance(10_000)
    const mail = profile(store).mail
    const first = mail.find((m) => m.template === "spam_duke")
    const followUp = mail.find((m) => m.template === "spam_duke_2")
    expect(first && followUp && followUp.receivedAt > first.receivedAt).toBe(true)
    const balance = (profile(store).bank.balance / 100).toFixed(2)
    expect(JSON.stringify(followUp?.params)).toContain(balance)
  })

  it("Mom hears that you won", () => {
    const t = 5_000_000
    const store = createWorldStore({
      persistence: memoryPersistence(buildScenario("won", t)),
      now: () => t + 120_000,
      saveDelayMs: 0,
    })
    store.dispatch({ type: "tick" })
    expect(profile(store).mail.map((m) => m.template)).toContain("mom_won")
  })
})
