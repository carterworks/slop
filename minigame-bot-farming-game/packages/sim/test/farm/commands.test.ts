import { describe, expect, it } from "vitest"
import type { Command } from "../../src/api.ts"
import { flush, makeHarness, errorOf, PERSONAL } from "./support/farm.ts"

describe("buyDevice", () => {
  it("rejects unknown and non-purchasable models", async () => {
    const h = await makeHarness({ cash: 100 })
    expect(errorOf(h.game.dispatch({ type: "buyDevice", model: "toaster" }))).toContain("Unknown device")
    expect(errorOf(h.game.dispatch({ type: "buyDevice", model: "personal" }))).toContain("Unknown device")
  })

  it("requires the extension", async () => {
    const h = await makeHarness({ ready: false })
    expect(errorOf(h.game.dispatch({ type: "buyDevice", model: "burner" }))).toContain("extension")
  })

  it("rejects a purchase the bank cannot afford, naming the bank balance", async () => {
    const h = await makeHarness({ cash: 1 })
    const error = errorOf(h.game.dispatch({ type: "buyDevice", model: "burner" }))
    expect(error).toContain("Not enough money in the bank")
    expect(error).toContain("$8.00")
  })

  it("buys an instance from the bank and returns its id", async () => {
    const h = await makeHarness({ cash: 100 })
    const result = h.game.dispatch({ type: "buyDevice", model: "burner" })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.id).toBeDefined()
    const view = h.game.view()
    expect(view.cash).toBe(92)
    expect(view.siteBalance).toBe(0)
    const device = view.devices.find((entry) => entry.id === result.id)
    expect(device?.model).toBe("burner")
    expect(device?.name).toBe("Background Tab 1")
    expect(device?.status).toBe("idle")
    expect(view.transactions.at(-1)).toMatchObject({ label: "AutoTap · Background Tab", amount: -8 })
  })

  it("caps instances at the plan size until a bigger plan", async () => {
    const h = await makeHarness({ cash: 1000, plan: "free" })
    h.device("burner")
    expect(h.game.view().rackSlots).toBe(1)
    expect(errorOf(h.game.dispatch({ type: "buyDevice", model: "burner" }))).toContain("plan is full")
    expect(h.game.dispatch({ type: "buyUpgrade", upgrade: "rack.2" }).ok).toBe(true)
    expect(h.game.view().rackSlots).toBe(3)
    expect(h.game.dispatch({ type: "buyDevice", model: "burner" }).ok).toBe(true)
  })
})

describe("sellDevice", () => {
  it("refuses the personal tab and unknown ids", async () => {
    const h = await makeHarness({ cash: 100 })
    expect(errorOf(h.game.dispatch({ type: "sellDevice", deviceId: PERSONAL }))).toContain("cannot sell")
    expect(errorOf(h.game.dispatch({ type: "sellDevice", deviceId: "nope" }))).toContain("No such device")
  })

  it("refunds half the price into the bank and removes the instance", async () => {
    const h = await makeHarness({ cash: 100 })
    const id = h.device("refurb")
    expect(h.game.view().cash).toBe(70)
    expect(h.game.dispatch({ type: "sellDevice", deviceId: id }).ok).toBe(true)
    expect(h.game.view().cash).toBe(85)
    expect(h.game.view().devices.some((device) => device.id === id)).toBe(false)
  })
})

describe("renameDevice", () => {
  it("validates and trims names", async () => {
    const h = await makeHarness({ cash: 100 })
    expect(errorOf(h.game.dispatch({ type: "renameDevice", deviceId: "nope", name: "x" }))).toContain("No such device")
    expect(errorOf(h.game.dispatch({ type: "renameDevice", deviceId: PERSONAL, name: "   " }))).toContain("empty")
    expect(h.game.dispatch({ type: "renameDevice", deviceId: PERSONAL, name: "  Pocket  " }).ok).toBe(true)
    expect(h.game.view().devices[0]?.name).toBe("Pocket")
    expect(h.game.dispatch({ type: "renameDevice", deviceId: PERSONAL, name: "x".repeat(80) }).ok).toBe(true)
    expect(h.game.view().devices[0]?.name).toHaveLength(40)
  })
})

describe("setDeviceGame", () => {
  it("requires owning the game", async () => {
    const h = await makeHarness({ cash: 100 })
    expect(errorOf(h.game.dispatch({ type: "setDeviceGame", deviceId: PERSONAL, game: "stack" }))).toContain(
      "do not own",
    )
    expect(errorOf(h.game.dispatch({ type: "setDeviceGame", deviceId: "nope", game: "hop" }))).toContain(
      "No such device",
    )
  })

  it("assigns and clears an instance's game", async () => {
    const h = await makeHarness({ cash: 100 })
    const id = h.device("burner")
    expect(h.game.dispatch({ type: "setDeviceGame", deviceId: id, game: "hop" }).ok).toBe(true)
    let device = h.game.view().devices.find((entry) => entry.id === id)
    expect(device?.game).toBe("hop")
    expect(device?.status).toBe("playing")
    expect(h.game.dispatch({ type: "setDeviceGame", deviceId: id, game: null }).ok).toBe(true)
    device = h.game.view().devices.find((entry) => entry.id === id)
    expect(device?.game).toBeNull()
    expect(device?.status).toBe("idle")
  })
})

describe("global AutoTap functions", () => {
  it("buys a function once, from the bank, and lists it as an owned upgrade", async () => {
    const h = await makeHarness({ cash: 100 })
    expect(h.game.dispatch({ type: "buyUpgrade", upgrade: "cam.clip" }).ok).toBe(true)
    expect(h.game.view().cash).toBe(90)
    expect(h.game.view().ownedUpgrades).toContain("cam.clip")
    expect(errorOf(h.game.dispatch({ type: "buyUpgrade", upgrade: "cam.clip" }))).toContain("already own")
    expect(errorOf(h.game.dispatch({ type: "buyUpgrade", upgrade: "nope" }))).toContain("Unknown upgrade")
  })

  it("keeps the module ids as global function ids", async () => {
    const h = await makeHarness({ cash: 1000 })
    for (const id of ["cam.clip", "cam.hd", "ocr", "imu", "humanizer", "overclock"]) {
      expect(h.game.dispatch({ type: "buyUpgrade", upgrade: id }).ok).toBe(true)
    }
    expect(h.game.view().ownedUpgrades).toEqual(
      expect.arrayContaining(["cam.clip", "cam.hd", "ocr", "imu", "humanizer", "overclock"]),
    )
  })
})

describe("games and upgrades", () => {
  it("buys games from PlayCash once", async () => {
    const h = await makeHarness({ siteBalance: 100 })
    expect(errorOf(h.game.dispatch({ type: "buyGame", game: "hop" }))).toContain("already own")
    expect(h.game.dispatch({ type: "buyGame", game: "stack" }).ok).toBe(true)
    expect(h.game.view().siteBalance).toBe(75)
    expect(h.game.view().cash).toBe(0)
    expect(h.game.view().ownedGames).toEqual(["hop", "stack"])
    const error = errorOf(h.game.dispatch({ type: "buyGame", game: "catch" }))
    expect(error).toContain("Not enough PlayCash")
    expect(h.game.view().transactions.at(-1)).toMatchObject({ label: "PlayCash · Stackwise", amount: -25 })
  })

  it("requires a PlayCash account for games", async () => {
    const h = await makeHarness({ ready: false })
    expect(errorOf(h.game.dispatch({ type: "buyGame", game: "stack" }))).toContain("Join PlayCash")
  })

  it("enforces upgrade requirements and applies effects", async () => {
    const h = await makeHarness({ cash: 5000, plan: "free" })
    expect(errorOf(h.game.dispatch({ type: "buyUpgrade", upgrade: "rack.3" }))).toContain("Requires")
    expect(h.game.dispatch({ type: "buyUpgrade", upgrade: "code.2" }).ok).toBe(true)
    expect(h.game.view().codeLimit).toBe(2000)
    expect(h.game.dispatch({ type: "buyUpgrade", upgrade: "sdk.timing" }).ok).toBe(true)
    expect(h.game.view().sdk).toEqual(["sdk.core", "sdk.timing"])
    expect(h.game.dispatch({ type: "buyUpgrade", upgrade: "proxy.1" }).ok).toBe(true)
    expect(h.game.view().ipCapacity).toBe(8)
    expect(errorOf(h.game.dispatch({ type: "buyUpgrade", upgrade: "code.2" }))).toContain("already own")
  })

  it("pays VIP tiers from PlayCash, not the bank", async () => {
    const h = await makeHarness({ cash: 1000, siteBalance: 300, plan: "free" })
    expect(h.game.dispatch({ type: "buyUpgrade", upgrade: "network.plus" }).ok).toBe(true)
    expect(h.game.view().siteBalance).toBe(50)
    expect(h.game.view().cash).toBe(1000)
    expect(errorOf(h.game.dispatch({ type: "buyUpgrade", upgrade: "network.prime" }))).toContain("Not enough PlayCash")

    const rich = await makeHarness({ siteBalance: 5000 })
    expect(errorOf(rich.game.dispatch({ type: "buyUpgrade", upgrade: "network.prime" }))).toContain("Requires")
    expect(errorOf(rich.game.dispatch({ type: "buyUpgrade", upgrade: "network.prime" }))).toContain("VIP Silver")
  })

  it("rejects VIP without a PlayCash account", async () => {
    const h = await makeHarness({ ready: false })
    expect(errorOf(h.game.dispatch({ type: "buyUpgrade", upgrade: "network.plus" }))).toContain("Join PlayCash")
  })
})

describe("programs", () => {
  it("creates, updates and lists programs", async () => {
    const h = await makeHarness()
    const created = h.game.dispatch({ type: "saveProgram", name: "  Mine  ", source: "policy:hop" })
    expect(created.ok).toBe(true)
    if (!created.ok || created.id === undefined) return
    expect(h.game.view().programs.find((program) => program.id === created.id)?.name).toBe("Mine")
    const updated = h.game.dispatch({
      type: "saveProgram",
      programId: created.id,
      name: "Mine 2",
      source: "policy:hop",
    })
    expect(updated.ok).toBe(true)
    expect(h.game.view().programs.find((program) => program.id === created.id)?.name).toBe("Mine 2")
    expect(errorOf(h.game.dispatch({ type: "saveProgram", programId: "prog_404", name: "x", source: "" }))).toContain(
      "No such program",
    )
    expect(errorOf(h.game.dispatch({ type: "saveProgram", name: "  ", source: "" }))).toContain("empty")
  })

  it("checks the size limit synchronously", async () => {
    const h = await makeHarness()
    const result = h.game.dispatch({ type: "saveProgram", name: "big", source: "x".repeat(601) })
    expect(errorOf(result)).toContain("limit is 600")
  })

  it("deletes programs and unassigns their instances", async () => {
    const h = await makeHarness({ cash: 100 })
    const id = h.botDevice()
    const programId = h.game.view().devices.find((device) => device.id === id)?.programId
    expect(programId).not.toBeNull()
    expect(h.game.dispatch({ type: "deleteProgram", programId: programId as string }).ok).toBe(true)
    expect(h.game.view().programs.some((program) => program.id === programId)).toBe(false)
    expect(h.game.view().devices.find((device) => device.id === id)?.programId).toBeNull()
    expect(errorOf(h.game.dispatch({ type: "deleteProgram", programId: "prog_404" }))).toContain("No such program")
  })
})

describe("assignProgram", () => {
  it("refuses the personal tab and unknown programs", async () => {
    const h = await makeHarness({ cash: 100 })
    expect(errorOf(h.game.dispatch({ type: "assignProgram", deviceId: PERSONAL, programId: null }))).toContain(
      "no bots",
    )
    const id = h.device("burner")
    expect(errorOf(h.game.dispatch({ type: "assignProgram", deviceId: id, programId: "prog_404" }))).toContain(
      "No such program",
    )
    expect(errorOf(h.game.dispatch({ type: "assignProgram", deviceId: "nope", programId: null }))).toContain(
      "No such device",
    )
  })

  it("requires the extension", async () => {
    const h = await makeHarness({
      ready: true,
      patch: (save) => {
        save.account.extension = false
        const extra = JSON.parse(JSON.stringify(save.devices[0])) as Record<string, unknown>
        extra.id = "dev_1"
        extra.model = "burner"
        extra.name = "Background Tab 1"
        extra.purchaseIndex = 0
        extra.game = "hop"
        save.devices.push(extra as { game: "hop" })
      },
    })
    const programId = h.program("p", "policy:hop")
    expect(errorOf(h.game.dispatch({ type: "assignProgram", deviceId: "dev_1", programId }))).toContain("extension")
  })

  it("assigns, starts and unassigns", async () => {
    const h = await makeHarness({ cash: 100 })
    const id = h.device("burner", "hop")
    const programId = h.program("bot", "policy:hop")
    expect(h.game.dispatch({ type: "assignProgram", deviceId: id, programId }).ok).toBe(true)
    await flush()
    await h.game.advance(2)
    expect(h.bots.live()).toContain(id)
    expect(h.game.dispatch({ type: "assignProgram", deviceId: id, programId: null }).ok).toBe(true)
    await h.game.advance(1)
    const device = h.game.view().devices.find((entry) => entry.id === id)
    expect(device?.programId).toBeNull()
    expect(device?.bot?.state).toBe("stopped")
  })
})

describe("story commands", () => {
  it("validates ZooMail usernames and creates exactly one inbox", async () => {
    const h = await makeHarness({ ready: false })
    expect(errorOf(h.game.dispatch({ type: "createEmail", username: "ab" }))).toContain("3-20")
    expect(errorOf(h.game.dispatch({ type: "createEmail", username: "Not Allowed" }))).toContain("3-20")
    expect(errorOf(h.game.dispatch({ type: "createEmail", username: "UPPER" }))).toContain("3-20")
    expect(h.game.dispatch({ type: "createEmail", username: "player.one" }).ok).toBe(true)
    const view = h.game.view()
    expect(view.account.email).toBe("player.one@zoomail.net")
    expect(view.inbox).toHaveLength(1)
    expect(view.inbox[0]?.subject).toBe("Welcome to ZooMail")
    expect(view.inbox[0]?.fromAddress).toBe("welcome@zoomail.net")
    expect(view.unread).toBe(1)
    expect(view.story.beat).toBe(1)
    expect(errorOf(h.game.dispatch({ type: "createEmail", username: "another" }))).toContain("already have")
  })

  it("reads emails and rejects unknown ids", async () => {
    const h = await makeHarness({ ready: false })
    h.game.dispatch({ type: "createEmail", username: "player.one" })
    const id = h.game.view().inbox[0]?.id as string
    expect(h.game.dispatch({ type: "readEmail", emailId: id }).ok).toBe(true)
    expect(h.game.view().unread).toBe(0)
    expect(h.game.view().inbox[0]?.read).toBe(true)
    expect(errorOf(h.game.dispatch({ type: "readEmail", emailId: "email_404" }))).toContain("No such email")
  })

  it("joins PlayCash only after an email exists", async () => {
    const h = await makeHarness({ ready: false })
    expect(errorOf(h.game.dispatch({ type: "joinSite" }))).toContain("ZooMail")
    h.game.dispatch({ type: "createEmail", username: "player.one" })
    expect(h.game.dispatch({ type: "joinSite" }).ok).toBe(true)
    const view = h.game.view()
    expect(view.account.site).toBe(true)
    expect(view.bookmarks).toContain("playcash")
    expect(view.story.beat).toBe(3)
    expect(view.devices[0]?.game).toBe("hop")
    expect(errorOf(h.game.dispatch({ type: "joinSite" }))).toContain("already")
  })

  it("opens a bank with a generated account number and links it", async () => {
    const h = await makeHarness({ ready: false })
    expect(errorOf(h.game.dispatch({ type: "openBank" }))).toContain("ZooMail")
    h.game.dispatch({ type: "createEmail", username: "player.one" })
    h.game.dispatch({ type: "joinSite" })
    expect(errorOf(h.game.dispatch({ type: "linkBank" }))).toContain("Neighborly Bank account")
    expect(h.game.dispatch({ type: "openBank" }).ok).toBe(true)
    const account = h.game.view().account
    expect(account.bank?.accountNumber).toMatch(/^[1-9][0-9]{9}$/)
    expect(account.bankLinked).toBe(false)
    expect(errorOf(h.game.dispatch({ type: "openBank" }))).toContain("already have")
    expect(h.game.dispatch({ type: "linkBank" }).ok).toBe(true)
    expect(h.game.view().account.bankLinked).toBe(true)
    expect(h.game.view().story.beat).toBe(7)
    expect(errorOf(h.game.dispatch({ type: "linkBank" }))).toContain("already linked")
  })

  it("installs the extension only after the beat-9 email, then seeds the starter program", async () => {
    const h = await makeHarness({
      ready: false,
      patch: (save) => {
        save.account = {
          email: "player.one@zoomail.net",
          site: true,
          bank: { accountNumber: "1234567890" },
          bankLinked: true,
          extension: false,
        }
        save.story.beat = 8
      },
    })
    expect(errorOf(h.game.dispatch({ type: "installExtension" }))).toContain("inbox")
    h.game.dispatch({ type: "createEmail", username: "player.one" })
    h.game.dispatch({ type: "joinSite" })
    const extension = h.game.dispatch({ type: "installExtension" })
    expect(extension.ok).toBe(false)
    const view = h.game.view()
    expect(view.account.extension).toBe(false)
    expect(view.programs).toHaveLength(0)

    const ready = await makeHarness({
      ready: false,
      patch: (save) => {
        save.account = {
          email: "player.one@zoomail.net",
          site: true,
          bank: { accountNumber: "1234567890" },
          bankLinked: true,
          extension: false,
        }
        save.story.beat = 9
      },
    })
    const installed = ready.game.dispatch({ type: "installExtension" })
    expect(installed.ok).toBe(true)
    if (!installed.ok) return
    expect(installed.id).toBe("prog_1")
    const after = ready.game.view()
    expect(after.account.extension).toBe(true)
    expect(after.rackSlots).toBe(1)
    expect(after.programs).toHaveLength(1)
    expect(after.programs[0]?.name).toBe("Hoppy Gap starter")
    expect(after.bookmarks).toContain("autotap")
    expect(after.story.beat).toBe(10)
    expect(errorOf(ready.game.dispatch({ type: "installExtension" }))).toContain("already installed")
  })
})

describe("cash out", () => {
  it("needs a linked bank", async () => {
    const h = await makeHarness({ ready: false })
    h.game.dispatch({ type: "createEmail", username: "player.one" })
    h.game.dispatch({ type: "joinSite" })
    expect(errorOf(h.game.dispatch({ type: "cashOut", amount: 5 }))).toContain("Link a bank account")
  })

  it("enforces the $2 minimum and the PlayCash balance", async () => {
    const h = await makeHarness({ siteBalance: 3 })
    expect(errorOf(h.game.dispatch({ type: "cashOut", amount: 1.99 }))).toContain("smallest")
    expect(errorOf(h.game.dispatch({ type: "cashOut", amount: 3.01 }))).toContain("Not enough PlayCash")
    expect(errorOf(h.game.dispatch({ type: "cashOut", amount: Number.NaN }))).toContain("amount")
  })

  it("takes 5%, leaves it pending for 3 seconds, then lands in the bank", async () => {
    const h = await makeHarness({ siteBalance: 10 })
    expect(h.game.dispatch({ type: "cashOut", amount: 4 }).ok).toBe(true)
    let view = h.game.view()
    expect(view.siteBalance).toBe(6)
    expect(view.cash).toBe(0)
    expect(view.pendingCashOuts).toEqual([{ amount: 4, ticksLeft: 180 }])
    expect(view.story.beat).toBe(10)
    await h.game.advance(179)
    view = h.game.view()
    expect(view.cash).toBe(0)
    expect(view.pendingCashOuts).toEqual([{ amount: 4, ticksLeft: 1 }])
    await h.game.advance(1)
    view = h.game.view()
    expect(view.cash).toBe(3.8)
    expect(view.pendingCashOuts).toEqual([])
    expect(view.transactions.at(-1)).toMatchObject({ account: "bank", amount: 3.8 })
    expect(view.inbox.find((email) => email.from === "PlayCash")?.subject).toContain("Cash out complete")
    expect(
      view.inbox.some(
        (email) => email.from === "Neighborly Bank" && email.subject === "Deposit posted to your account",
      ),
    ).toBe(true)
  })
})

describe("power, reset and input", () => {
  it("toggles power and status", async () => {
    const h = await makeHarness({ cash: 100 })
    const id = h.device("burner", "hop")
    expect(errorOf(h.game.dispatch({ type: "setPower", deviceId: "nope", on: false }))).toContain("No such device")
    expect(h.game.dispatch({ type: "setPower", deviceId: id, on: false }).ok).toBe(true)
    expect(h.game.view().devices.find((device) => device.id === id)?.status).toBe("off")
  })

  it("only buys burner identities for suspended instances, from the bank", async () => {
    const h = await makeHarness({ cash: 100 })
    const id = h.device("burner", "hop")
    expect(errorOf(h.game.dispatch({ type: "resetDevice", deviceId: id }))).toContain("not suspended")
    expect(errorOf(h.game.dispatch({ type: "resetDevice", deviceId: PERSONAL }))).toContain("never gets suspended")

    for (let index = 0; index < 500; index++) {
      if (h.game.screen(id)?.phase === "ad") break
      await h.game.advance(1)
    }
    expect(h.game.screen(id)?.phase).toBe("ad")
    for (let index = 0; index < 40; index++) {
      expect(h.game.screen(id)?.ad?.closable).toBe(false)
      h.game.dispatch({ type: "input", deviceId: id, button: "closeAd", down: true })
      await h.game.advance(1)
    }
    const flagged = h.game.view().devices.find((device) => device.id === id)
    expect(flagged?.suspicion).toBe(100)
    expect(flagged?.status).toBe("flagged")

    expect(h.game.dispatch({ type: "resetDevice", deviceId: id }).ok).toBe(true)
    expect(h.game.view().cash).toBe(90)
    expect(h.game.view().devices.find((device) => device.id === id)?.status).toBe("resetting")
    await h.game.advance(30 * 60)
    const reset = h.game.view().devices.find((device) => device.id === id)
    expect(reset?.suspicion).toBe(20)
    expect(reset?.status).toBe("playing")
  })

  it("applies manual input and validates button names", async () => {
    const h = await makeHarness({ cash: 100 })
    expect(errorOf(h.game.dispatch({ type: "input", deviceId: "nope", button: "tap", down: true }))).toContain(
      "No such device",
    )
    const idle = h.device("burner")
    expect(errorOf(h.game.dispatch({ type: "input", deviceId: idle, button: "tap", down: true }))).toContain("no game")
    expect(errorOf(h.game.dispatch({ type: "input", deviceId: PERSONAL, button: "warp", down: true }))).toContain(
      "Unknown button",
    )
    expect(h.game.dispatch({ type: "input", deviceId: PERSONAL, button: "tap", down: true }).ok).toBe(true)
    await h.game.advance(1)
    expect(h.game.view().devices.find((entry) => entry.id === PERSONAL)?.score).toBe(1)
  })

  it("never throws for a malformed command", async () => {
    const h = await makeHarness()
    expect(() => h.game.dispatch({ type: "explode" } as unknown as Command)).not.toThrow()
    expect(h.game.dispatch({ type: "explode" } as unknown as Command).ok).toBe(false)
  })

  it("rejects non-object commands instead of throwing", async () => {
    const h = await makeHarness()
    const malformed: unknown[] = [null, undefined, 42, "buyDevice", true, ["buyDevice"]]
    for (const bad of malformed) {
      const result = h.game.dispatch(bad as Command)
      expect(result.ok).toBe(false)
      expect(result.ok ? "" : result.error.length).toBeGreaterThan(0)
    }
  })
})
